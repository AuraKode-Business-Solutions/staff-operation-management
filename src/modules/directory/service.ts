/**
 * Employee directory, scoped access, deactivation, CSV import preview/commit, and export (Phase 2).
 */

import { randomUUID } from "node:crypto";
import type {
  AccountStatus,
  EmploymentType,
  PrismaClient,
} from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";
import { recordAuditEventTx } from "../audit/service";
import {
  assertPermission,
  canReadEmployeeRecord,
  hasPermission,
  type ActorScope,
} from "../auth/permissions";
import { escapeCsvCell, parseEmployeeCsv } from "./csv";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMPLOYMENT_TYPES = ["FULL_TIME", "PART_TIME", "CONTRACT", "FIELD"] as const;

export const createEmployeeSchema = z.object({
  employeeCode: z.string().trim().min(1).max(32),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().optional().or(z.literal("")),
  phone: z.string().trim().max(32).optional().or(z.literal("")),
  jobTitle: z.string().trim().max(80).optional().or(z.literal("")),
  employmentType: z.enum(EMPLOYMENT_TYPES).default("FULL_TIME"),
  primaryWorkplaceId: z.string().uuid(),
  departmentId: z.string().uuid().optional().nullable(),
  managerEmployeeId: z.string().uuid().optional().nullable(),
  joinDate: z.string().regex(ISO_DATE_RE, "Use YYYY-MM-DD format."),
  exitDate: z
    .string()
    .regex(ISO_DATE_RE, "Use YYYY-MM-DD format.")
    .optional()
    .nullable()
    .or(z.literal("")),
});

export const updateEmployeeSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().toLowerCase().email().optional().nullable().or(z.literal("")),
  phone: z.string().trim().max(32).optional().nullable().or(z.literal("")),
  jobTitle: z.string().trim().max(80).optional().nullable().or(z.literal("")),
  employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
  primaryWorkplaceId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional().nullable(),
  managerEmployeeId: z.string().uuid().optional().nullable(),
  joinDate: z.string().regex(ISO_DATE_RE).optional(),
  exitDate: z.string().regex(ISO_DATE_RE).optional().nullable().or(z.literal("")),
});

export const deactivateEmployeeSchema = z.object({
  reason: z.string().trim().min(2).max(240),
  exitDate: z.string().regex(ISO_DATE_RE).optional(),
});

function parseIsoDate(dateStr: string): Date {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dateStr) {
    throw new AppError("VALIDATION_ERROR", `Invalid calendar date: "${dateStr}".`);
  }
  return d;
}

const employeeInclude = {
  primaryWorkplace: { select: { id: true, code: true, name: true, type: true } },
  department: { select: { id: true, code: true, name: true } },
  manager: { select: { id: true, employeeCode: true, fullName: true } },
  user: { select: { id: true, email: true, displayName: true, status: true } },
} as const;

export async function listEmployeesForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  filters: {
    status?: AccountStatus;
    workplaceId?: string;
    search?: string;
  } = {},
) {
  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const canSeeAll = hasPermission(actor.role, "employee:read:all");
    const isBranchManager = hasPermission(actor.role, "employee:read:branch");

    let scopeFilter: Record<string, unknown> = {};
    if (canSeeAll) {
      scopeFilter = filters.workplaceId
        ? { primaryWorkplaceId: filters.workplaceId }
        : {};
    } else if (isBranchManager) {
      // Branch-scoped manager can ONLY see employees in their assigned branch (or themselves).
      // Attempting to filter by a different branch ID returns empty results (never leaks scope).
      if (
        filters.workplaceId &&
        actor.workplaceId &&
        filters.workplaceId !== actor.workplaceId
      ) {
        return [];
      }
      scopeFilter = actor.workplaceId
        ? {
            OR: [
              { primaryWorkplaceId: actor.workplaceId },
              { userId: actor.userId },
            ],
          }
        : { userId: actor.userId };
    } else {
      // Employee / Field Rep: self only!
      scopeFilter = { userId: actor.userId };
    }

    const search = filters.search?.trim();
    return tx.employee.findMany({
      where: {
        organizationId: actor.organizationId,
        ...(filters.status ? { status: filters.status } : {}),
        ...scopeFilter,
        ...(search
          ? {
              AND: [
                {
                  OR: [
                    { fullName: { contains: search, mode: "insensitive" } },
                    { employeeCode: { contains: search, mode: "insensitive" } },
                    { email: { contains: search, mode: "insensitive" } },
                  ],
                },
              ],
            }
          : {}),
      },
      include: employeeInclude,
      orderBy: [{ status: "asc" }, { employeeCode: "asc" }],
    });
  });
}

/**
 * Fetches a single employee record strictly within caller's scope.
 * Returns null (404 at API/UI boundary) if outside org, branch, or self scope.
 */
export async function getEmployeeByIdForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  employeeId: string,
) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      employeeId,
    )
  ) {
    return null;
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const employee = await tx.employee.findUnique({
      where: { id: employeeId },
      include: employeeInclude,
    });
    if (!employee) {
      return null;
    }
    if (!canReadEmployeeRecord(actor, employee)) {
      return null;
    }
    return employee;
  });
}

export async function createEmployee(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof createEmployeeSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "employee:write");
  const data = createEmployeeSchema.parse(input);
  const joinDate = parseIsoDate(data.joinDate);
  const exitDate = data.exitDate ? parseIsoDate(data.exitDate) : null;
  if (exitDate && exitDate < joinDate) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Exit date cannot be earlier than join date.",
    );
  }

  try {
    return await withTenantContext(prisma, actor.organizationId, async (tx) => {
      const workplace = await tx.workplace.findFirst({
        where: { id: data.primaryWorkplaceId, organizationId: actor.organizationId },
        select: { id: true },
      });
      if (!workplace) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Selected branch does not exist in this organization.",
        );
      }

      if (data.departmentId) {
        const dept = await tx.department.findFirst({
          where: { id: data.departmentId, organizationId: actor.organizationId },
          select: { id: true },
        });
        if (!dept) {
          throw new AppError(
            "VALIDATION_ERROR",
            "Selected department does not exist in this organization.",
          );
        }
      }

      if (data.managerEmployeeId) {
        const mgr = await tx.employee.findFirst({
          where: {
            id: data.managerEmployeeId,
            organizationId: actor.organizationId,
          },
          select: { id: true },
        });
        if (!mgr) {
          throw new AppError(
            "VALIDATION_ERROR",
            "Selected reporting manager does not exist in this organization.",
          );
        }
      }

      const normalizedEmail = data.email ? data.email.toLowerCase() : null;
      const created = await tx.employee.create({
        data: {
          id: randomUUID(),
          organizationId: actor.organizationId,
          employeeCode: data.employeeCode,
          fullName: data.fullName,
          email: normalizedEmail,
          phone: data.phone || null,
          jobTitle: data.jobTitle || null,
          employmentType: data.employmentType as EmploymentType,
          status: "ACTIVE",
          primaryWorkplaceId: data.primaryWorkplaceId,
          departmentId: data.departmentId ?? null,
          managerEmployeeId: data.managerEmployeeId ?? null,
          joinDate,
          exitDate,
        },
        include: employeeInclude,
      });

      await recordAuditEventTx(tx, {
        organizationId: actor.organizationId,
        actorType: "USER",
        actorId: actor.userId,
        action: "employee.created",
        entityType: "employee",
        entityId: created.id,
        metadata: {
          employeeCode: created.employeeCode,
          employmentType: created.employmentType,
          primaryWorkplaceId: created.primaryWorkplaceId,
          departmentId: created.departmentId,
        },
        correlationId,
      });

      return created;
    });
  } catch (err: unknown) {
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      throw new AppError(
        "CONFLICT",
        "An employee with this code or email already exists in the organization.",
      );
    }
    throw err;
  }
}

export async function updateEmployee(
  prisma: PrismaClient,
  actor: ActorScope,
  employeeId: string,
  input: z.infer<typeof updateEmployeeSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "employee:write");
  const data = updateEmployeeSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.employee.findUnique({ where: { id: employeeId } });
    if (!existing || existing.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Employee not found.");
    }

    const joinDate = data.joinDate ? parseIsoDate(data.joinDate) : existing.joinDate;
    const exitDate =
      data.exitDate === undefined
        ? existing.exitDate
        : data.exitDate
          ? parseIsoDate(data.exitDate)
          : null;
    if (exitDate && exitDate < joinDate) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Exit date cannot be earlier than join date.",
      );
    }

    if (data.managerEmployeeId && data.managerEmployeeId === employeeId) {
      throw new AppError(
        "VALIDATION_ERROR",
        "An employee cannot be their own manager.",
      );
    }

    const updated = await tx.employee.update({
      where: { id: employeeId },
      data: {
        ...(data.fullName !== undefined ? { fullName: data.fullName } : {}),
        ...(data.email !== undefined
          ? { email: data.email ? data.email.toLowerCase() : null }
          : {}),
        ...(data.phone !== undefined ? { phone: data.phone || null } : {}),
        ...(data.jobTitle !== undefined
          ? { jobTitle: data.jobTitle || null }
          : {}),
        ...(data.employmentType !== undefined
          ? { employmentType: data.employmentType as EmploymentType }
          : {}),
        ...(data.primaryWorkplaceId !== undefined
          ? { primaryWorkplaceId: data.primaryWorkplaceId }
          : {}),
        ...(data.departmentId !== undefined
          ? { departmentId: data.departmentId }
          : {}),
        ...(data.managerEmployeeId !== undefined
          ? { managerEmployeeId: data.managerEmployeeId }
          : {}),
        ...(data.joinDate !== undefined ? { joinDate } : {}),
        ...(data.exitDate !== undefined ? { exitDate } : {}),
      },
      include: employeeInclude,
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "employee.updated",
      entityType: "employee",
      entityId: updated.id,
      metadata: {
        employeeCode: updated.employeeCode,
        changedFields: Object.keys(data),
      },
      correlationId,
    });

    return updated;
  });
}

/**
 * Deactivates an employee while preserving historical records for authorized roles.
 * Immediately deactivates linked org membership and clears any session activeOrganizationId
 * pointing to this organization so access is revoked right away.
 */
export async function deactivateEmployee(
  prisma: PrismaClient,
  actor: ActorScope,
  employeeId: string,
  input: z.infer<typeof deactivateEmployeeSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "employee:deactivate");
  const data = deactivateEmployeeSchema.parse(input);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.employee.findUnique({ where: { id: employeeId } });
    if (!existing || existing.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Employee not found.");
    }

    if (existing.userId) {
      const membership = await tx.organizationMembership.findUnique({
        where: {
          organizationId_userId: {
            organizationId: actor.organizationId,
            userId: existing.userId,
          },
        },
      });
      if (membership?.role === "OWNER" && actor.role !== "OWNER") {
        throw new AppError(
          "FORBIDDEN",
          "Only an organization OWNER can deactivate another owner.",
        );
      }
      if (membership?.role === "OWNER" && membership.status === "ACTIVE") {
        const activeOwners = await tx.organizationMembership.count({
          where: {
            organizationId: actor.organizationId,
            role: "OWNER",
            status: "ACTIVE",
          },
        });
        if (activeOwners <= 1) {
          throw new AppError(
            "CONFLICT",
            "Cannot deactivate the last active owner of an organization.",
          );
        }
      }
      if (membership) {
        await tx.organizationMembership.update({
          where: { id: membership.id },
          data: { status: "INACTIVE" },
        });
      }

      // Immediately revoke active org context from any database sessions for this user.
      await tx.authSession.updateMany({
        where: {
          userId: existing.userId,
          activeOrganizationId: actor.organizationId,
        },
        data: { activeOrganizationId: null },
      });
    }

    const exitDate = data.exitDate ? parseIsoDate(data.exitDate) : existing.exitDate;
    if (exitDate && exitDate < existing.joinDate) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Exit date cannot be earlier than join date.",
      );
    }

    const updated = await tx.employee.update({
      where: { id: employeeId },
      data: {
        status: "INACTIVE",
        deactivatedAt: new Date(),
        deactivationReason: data.reason,
        exitDate,
      },
      include: employeeInclude,
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "employee.deactivated",
      entityType: "employee",
      entityId: updated.id,
      metadata: {
        employeeCode: updated.employeeCode,
        reason: data.reason,
        revokedMembership: Boolean(existing.userId),
      },
      correlationId,
    });

    return updated;
  });
}

export async function reactivateEmployee(
  prisma: PrismaClient,
  actor: ActorScope,
  employeeId: string,
  correlationId?: string,
) {
  assertPermission(actor.role, "employee:deactivate");

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.employee.findUnique({ where: { id: employeeId } });
    if (!existing || existing.organizationId !== actor.organizationId) {
      throw new AppError("NOT_FOUND", "Employee not found.");
    }

    if (existing.userId) {
      const membership = await tx.organizationMembership.findUnique({
        where: {
          organizationId_userId: {
            organizationId: actor.organizationId,
            userId: existing.userId,
          },
        },
      });
      if (membership) {
        await tx.organizationMembership.update({
          where: { id: membership.id },
          data: { status: "ACTIVE" },
        });
      }
    }

    const updated = await tx.employee.update({
      where: { id: employeeId },
      data: {
        status: "ACTIVE",
        deactivatedAt: null,
        deactivationReason: null,
      },
      include: employeeInclude,
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "employee.reactivated",
      entityType: "employee",
      entityId: updated.id,
      metadata: { employeeCode: updated.employeeCode },
      correlationId,
    });

    return updated;
  });
}

export async function exportEmployeesCsvForActor(
  prisma: PrismaClient,
  actor: ActorScope,
  filters: { status?: AccountStatus; workplaceId?: string } = {},
): Promise<string> {
  assertPermission(actor.role, "employee:export");
  const rows = await listEmployeesForActor(prisma, actor, filters);

  const header = [
    "employee_code",
    "full_name",
    "email",
    "job_title",
    "employment_type",
    "status",
    "workplace_code",
    "workplace_name",
    "department_code",
    "manager_employee_code",
    "join_date",
    "exit_date",
  ].join(",");

  const lines = rows.map((emp) =>
    [
      emp.employeeCode,
      emp.fullName,
      emp.email,
      emp.jobTitle,
      emp.employmentType,
      emp.status,
      emp.primaryWorkplace.code,
      emp.primaryWorkplace.name,
      emp.department?.code ?? "",
      emp.manager?.employeeCode ?? "",
      emp.joinDate.toISOString().slice(0, 10),
      emp.exitDate ? emp.exitDate.toISOString().slice(0, 10) : "",
    ]
      .map(escapeCsvCell)
      .join(","),
  );

  return [header, ...lines].join("\n");
}

export interface CsvPreviewRow {
  rowNumber: number;
  status: "VALID" | "ERROR";
  errors: string[];
  raw: Record<string, string>;
  normalized?: {
    employeeCode: string;
    fullName: string;
    email: string | null;
    phone: string | null;
    jobTitle: string | null;
    employmentType: EmploymentType;
    workplaceId: string;
    workplaceCode: string;
    departmentId: string | null;
    departmentCode: string | null;
    managerEmployeeCode: string | null;
    joinDate: string;
    exitDate: string | null;
  };
}

export interface CsvPreviewResult {
  missingHeaders: string[];
  summary: {
    totalRows: number;
    validRows: number;
    errorRows: number;
  };
  rows: CsvPreviewRow[];
}

export async function previewEmployeeCsvImport(
  prisma: PrismaClient,
  actor: ActorScope,
  rawCsv: string,
): Promise<CsvPreviewResult> {
  assertPermission(actor.role, "employee:import");
  let parsed;
  try {
    parsed = parseEmployeeCsv(rawCsv);
  } catch (err) {
    throw new AppError(
      "VALIDATION_ERROR",
      err instanceof Error ? err.message : "Invalid CSV syntax.",
    );
  }

  if (parsed.missingHeaders.length > 0) {
    return {
      missingHeaders: parsed.missingHeaders,
      summary: { totalRows: 0, validRows: 0, errorRows: 0 },
      rows: [],
    };
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [workplaces, departments, existingEmployees] = await Promise.all([
      tx.workplace.findMany({
        where: { organizationId: actor.organizationId },
        select: { id: true, code: true },
      }),
      tx.department.findMany({
        where: { organizationId: actor.organizationId },
        select: { id: true, code: true },
      }),
      tx.employee.findMany({
        where: { organizationId: actor.organizationId },
        select: { id: true, employeeCode: true, email: true },
      }),
    ]);

    const workplaceByCode = new Map(
      workplaces.map((w) => [w.code.toUpperCase(), w.id]),
    );
    const departmentByCode = new Map(
      departments.map((d) => [d.code.toUpperCase(), d.id]),
    );
    const existingCodes = new Set(
      existingEmployees.map((e) => e.employeeCode.toUpperCase()),
    );
    const existingEmails = new Set(
      existingEmployees
        .map((e) => e.email?.toLowerCase())
        .filter((e): e is string => Boolean(e)),
    );

    const seenCodes = new Set<string>();
    const seenEmails = new Set<string>();

    const previewRows: CsvPreviewRow[] = parsed.rows.map(({ rowNumber, values }) => {
      const errors: string[] = [];

      const employeeCode = (values.employee_code ?? "").trim();
      const fullName = (values.full_name ?? "").trim();
      const emailRaw = (values.email ?? "").trim().toLowerCase();
      const phone = (values.phone ?? "").trim() || null;
      const jobTitle = (values.job_title ?? "").trim() || null;
      const employmentTypeRaw = (values.employment_type ?? "")
        .trim()
        .toUpperCase();
      const workplaceCode = (values.workplace_code ?? "").trim().toUpperCase();
      const departmentCode =
        (values.department_code ?? "").trim().toUpperCase() || null;
      const managerEmployeeCode =
        (values.manager_employee_code ?? "").trim() || null;
      const joinDate = (values.join_date ?? "").trim();
      const exitDate = (values.exit_date ?? "").trim() || null;

      if (!employeeCode) {
        errors.push("employee_code is required.");
      } else if (existingCodes.has(employeeCode.toUpperCase())) {
        errors.push(`employee_code "${employeeCode}" already exists.`);
      } else if (seenCodes.has(employeeCode.toUpperCase())) {
        errors.push(`Duplicate employee_code "${employeeCode}" in CSV.`);
      } else {
        seenCodes.add(employeeCode.toUpperCase());
      }

      if (fullName.length < 2) {
        errors.push("full_name must be at least 2 characters.");
      }

      if (emailRaw) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) {
          errors.push(`Invalid email format: "${emailRaw}".`);
        } else if (existingEmails.has(emailRaw)) {
          errors.push(`email "${emailRaw}" already exists in this organization.`);
        } else if (seenEmails.has(emailRaw)) {
          errors.push(`Duplicate email "${emailRaw}" in CSV.`);
        } else {
          seenEmails.add(emailRaw);
        }
      }

      if (
        !EMPLOYMENT_TYPES.includes(
          employmentTypeRaw as (typeof EMPLOYMENT_TYPES)[number],
        )
      ) {
        errors.push(
          `employment_type must be one of: ${EMPLOYMENT_TYPES.join(", ")}.`,
        );
      }

      const workplaceId = workplaceByCode.get(workplaceCode);
      if (!workplaceCode) {
        errors.push("workplace_code is required.");
      } else if (!workplaceId) {
        errors.push(`Unknown workplace_code "${workplaceCode}".`);
      }

      let departmentId: string | null = null;
      if (departmentCode) {
        departmentId = departmentByCode.get(departmentCode) ?? null;
        if (!departmentId) {
          errors.push(`Unknown department_code "${departmentCode}".`);
        }
      }

      let validJoin = false;
      if (!ISO_DATE_RE.test(joinDate)) {
        errors.push("join_date must be YYYY-MM-DD.");
      } else {
        const d = new Date(`${joinDate}T00:00:00.000Z`);
        if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== joinDate) {
          errors.push(`Invalid join_date "${joinDate}".`);
        } else {
          validJoin = true;
        }
      }

      if (exitDate) {
        if (!ISO_DATE_RE.test(exitDate)) {
          errors.push("exit_date must be YYYY-MM-DD.");
        } else if (validJoin && exitDate < joinDate) {
          errors.push("exit_date cannot be earlier than join_date.");
        }
      }

      if (errors.length > 0 || !workplaceId) {
        return { rowNumber, status: "ERROR", errors, raw: values };
      }

      return {
        rowNumber,
        status: "VALID",
        errors: [],
        raw: values,
        normalized: {
          employeeCode,
          fullName,
          email: emailRaw || null,
          phone,
          jobTitle,
          employmentType: employmentTypeRaw as EmploymentType,
          workplaceId,
          workplaceCode,
          departmentId,
          departmentCode,
          managerEmployeeCode,
          joinDate,
          exitDate,
        },
      };
    });

    // Validate manager references exist either in DB or in valid CSV rows.
    const validCsvCodes = new Set(
      previewRows
        .filter((r) => r.status === "VALID" && r.normalized)
        .map((r) => r.normalized!.employeeCode.toUpperCase()),
    );

    for (const row of previewRows) {
      if (row.status === "VALID" && row.normalized?.managerEmployeeCode) {
        const codeUpper = row.normalized.managerEmployeeCode.toUpperCase();
        if (codeUpper === row.normalized.employeeCode.toUpperCase()) {
          row.status = "ERROR";
          row.errors.push("An employee cannot manage themselves.");
          delete row.normalized;
        } else if (!existingCodes.has(codeUpper) && !validCsvCodes.has(codeUpper)) {
          row.status = "ERROR";
          row.errors.push(
            `Unknown manager_employee_code "${row.normalized.managerEmployeeCode}".`,
          );
          delete row.normalized;
        }
      }
    }

    const validRows = previewRows.filter((r) => r.status === "VALID").length;
    const errorRows = previewRows.length - validRows;

    return {
      missingHeaders: [],
      summary: {
        totalRows: previewRows.length,
        validRows,
        errorRows,
      },
      rows: previewRows,
    };
  });
}

export async function commitEmployeeCsvImport(
  prisma: PrismaClient,
  actor: ActorScope,
  rawCsv: string,
  options: { skipErrors?: boolean } = {},
  correlationId?: string,
) {
  assertPermission(actor.role, "employee:import");
  const preview = await previewEmployeeCsvImport(prisma, actor, rawCsv);

  if (preview.missingHeaders.length > 0) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Missing required CSV headers: ${preview.missingHeaders.join(", ")}.`,
    );
  }

  if (preview.summary.errorRows > 0 && !options.skipErrors) {
    throw new AppError(
      "VALIDATION_ERROR",
      `CSV contains ${preview.summary.errorRows} invalid row(s). Fix errors or confirm skipping invalid rows.`,
      { summary: preview.summary },
    );
  }

  const validRows = preview.rows.filter((r) => r.status === "VALID" && r.normalized);
  if (validRows.length === 0) {
    throw new AppError("VALIDATION_ERROR", "No valid rows found to import.");
  }

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const existing = await tx.employee.findMany({
      where: { organizationId: actor.organizationId },
      select: { id: true, employeeCode: true },
    });
    const codeToId = new Map(
      existing.map((e) => [e.employeeCode.toUpperCase(), e.id]),
    );

    const createdIds: string[] = [];
    // Pass 1: create employees without manager links (so managers defined later in file resolve).
    for (const row of validRows) {
      const n = row.normalized!;
      const id = randomUUID();
      await tx.employee.create({
        data: {
          id,
          organizationId: actor.organizationId,
          employeeCode: n.employeeCode,
          fullName: n.fullName,
          email: n.email,
          phone: n.phone,
          jobTitle: n.jobTitle,
          employmentType: n.employmentType,
          status: "ACTIVE",
          primaryWorkplaceId: n.workplaceId,
          departmentId: n.departmentId,
          joinDate: parseIsoDate(n.joinDate),
          exitDate: n.exitDate ? parseIsoDate(n.exitDate) : null,
        },
      });
      codeToId.set(n.employeeCode.toUpperCase(), id);
      createdIds.push(id);
    }

    // Pass 2: link reporting managers.
    for (const row of validRows) {
      const n = row.normalized!;
      if (!n.managerEmployeeCode) continue;
      const empId = codeToId.get(n.employeeCode.toUpperCase());
      const mgrId = codeToId.get(n.managerEmployeeCode.toUpperCase());
      if (empId && mgrId && empId !== mgrId) {
        await tx.employee.update({
          where: { id: empId },
          data: { managerEmployeeId: mgrId },
        });
      }
    }

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "employee.csv_imported",
      entityType: "organization",
      entityId: actor.organizationId,
      metadata: {
        importedCount: createdIds.length,
        skippedErrorCount: preview.summary.errorRows,
      },
      correlationId,
    });

    return {
      importedCount: createdIds.length,
      skippedErrorCount: preview.summary.errorRows,
      createdIds,
    };
  });
}
