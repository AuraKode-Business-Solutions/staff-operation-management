/**
 * Centralized Phase 2 scoped authorization & permission matrix.
 *
 * All enforcement happens server-side in domain modules and API route handlers.
 * UI rendering only mirrors these checks for discoverability.
 */

import type { OrganizationRole } from "@prisma/client";
import { AppError } from "../../server/errors";

export type Permission =
  | "org:settings:read"
  | "org:settings:write"
  | "org:capabilities:write"
  | "branch:read"
  | "branch:write"
  | "department:read"
  | "department:write"
  | "employee:read:all"
  | "employee:read:branch"
  | "employee:read:self"
  | "employee:write"
  | "employee:deactivate"
  | "employee:import"
  | "employee:export"
  | "invite:manage"
  | "membership:manage"
  | "audit:read"
  | "policy:read"
  | "policy:write"
  | "policy:publish"
  | "template:manage"
  | "workplace:alternate:manage"
  | "roster:read:all"
  | "roster:read:branch"
  | "roster:read:self"
  | "roster:write"
  | "roster:holiday:write"
  | "swap:request"
  | "swap:review"
  | "attendance:punch:self"
  | "attendance:read:all"
  | "attendance:read:branch"
  | "attendance:read:self"
  | "attendance:review"
  | "leave:config"
  | "leave:request:self"
  | "leave:read:all"
  | "leave:read:branch"
  | "leave:read:self"
  | "leave:review"
  | "kiosk:manage"
  | "payroll:rates:read"
  | "payroll:rates:write"
  | "payroll:preview"
  | "payroll:ledger:read:all"
  | "payroll:ledger:read:self"
  | "payroll:ledger:write"
  | "payroll:run:read"
  | "payroll:run:review"
  | "payroll:run:approve"
  | "payroll:run:close"
  | "payroll:export"
  | "payroll:payment:record"
  | "payroll:statement:read:all"
  | "payroll:statement:read:self"
  | "field:manage"
  | "field:read:all"
  | "field:read:branch"
  | "field:visit:self";

const ROLE_PERMISSIONS: Record<OrganizationRole, readonly Permission[]> = {
  OWNER: [
    "org:settings:read",
    "org:settings:write",
    "org:capabilities:write",
    "branch:read",
    "branch:write",
    "department:read",
    "department:write",
    "employee:read:all",
    "employee:read:self",
    "employee:write",
    "employee:deactivate",
    "employee:import",
    "employee:export",
    "invite:manage",
    "membership:manage",
    "audit:read",
    "policy:read",
    "policy:write",
    "policy:publish",
    "template:manage",
    "workplace:alternate:manage",
    "roster:read:all",
    "roster:read:self",
    "roster:write",
    "roster:holiday:write",
    "swap:request",
    "swap:review",
    "attendance:punch:self",
    "attendance:read:all",
    "attendance:read:self",
    "attendance:review",
    "leave:config",
    "leave:request:self",
    "leave:read:all",
    "leave:read:self",
    "leave:review",
    "kiosk:manage",
    "payroll:rates:read",
    "payroll:rates:write",
    "payroll:preview",
    "payroll:ledger:read:all",
    "payroll:ledger:read:self",
    "payroll:ledger:write",
    "payroll:run:read",
    "payroll:run:review",
    "payroll:run:approve",
    "payroll:run:close",
    "payroll:export",
    "payroll:payment:record",
    "payroll:statement:read:all",
    "payroll:statement:read:self",
    "field:manage",
    "field:read:all",
    "field:visit:self",
  ],
  ADMIN: [
    "org:settings:read",
    "org:settings:write",
    "org:capabilities:write",
    "branch:read",
    "branch:write",
    "department:read",
    "department:write",
    "employee:read:all",
    "employee:read:self",
    "employee:write",
    "employee:deactivate",
    "employee:import",
    "employee:export",
    "invite:manage",
    "audit:read",
    "policy:read",
    "policy:write",
    "policy:publish",
    "template:manage",
    "workplace:alternate:manage",
    "roster:read:all",
    "roster:read:self",
    "roster:write",
    "roster:holiday:write",
    "swap:request",
    "swap:review",
    "attendance:punch:self",
    "attendance:read:all",
    "attendance:read:self",
    "attendance:review",
    "leave:config",
    "leave:request:self",
    "leave:read:all",
    "leave:read:self",
    "leave:review",
    "kiosk:manage",
    "payroll:rates:read",
    "payroll:rates:write",
    "payroll:preview",
    "payroll:ledger:read:all",
    "payroll:ledger:read:self",
    "payroll:ledger:write",
    "payroll:run:read",
    "payroll:run:review",
    "payroll:run:approve",
    "payroll:run:close",
    "payroll:export",
    "payroll:payment:record",
    "payroll:statement:read:all",
    "payroll:statement:read:self",
    "field:manage",
    "field:read:all",
    "field:visit:self",
  ],
  HR_PAYROLL: [
    "branch:read",
    "department:read",
    "employee:read:all",
    "employee:read:self",
    "employee:write",
    "employee:deactivate",
    "employee:import",
    "employee:export",
    "audit:read",
    "policy:read",
    "workplace:alternate:manage",
    "roster:read:all",
    "roster:read:self",
    "roster:write",
    "roster:holiday:write",
    "swap:review",
    "attendance:punch:self",
    "attendance:read:all",
    "attendance:read:self",
    "attendance:review",
    "leave:config",
    "leave:request:self",
    "leave:read:all",
    "leave:read:self",
    "leave:review",
    "payroll:rates:read",
    "payroll:rates:write",
    "payroll:preview",
    "payroll:ledger:read:all",
    "payroll:ledger:read:self",
    "payroll:ledger:write",
    "payroll:run:read",
    "payroll:run:review",
    "payroll:run:approve",
    "payroll:export",
    "payroll:statement:read:all",
    "payroll:statement:read:self",
    "field:manage",
    "field:read:all",
    "field:visit:self",
  ],
  FINANCE: [
    "branch:read",
    "department:read",
    "employee:read:all",
    "employee:read:self",
    "roster:read:all",
    "roster:read:self",
    "attendance:punch:self",
    "attendance:read:all",
    "attendance:read:self",
    "leave:request:self",
    "leave:read:all",
    "leave:read:self",
    "payroll:rates:read",
    "payroll:preview",
    "payroll:ledger:read:all",
    "payroll:ledger:read:self",
    "payroll:ledger:write",
    "payroll:run:read",
    "payroll:run:review",
    "payroll:run:close",
    "payroll:export",
    "payroll:payment:record",
    "payroll:statement:read:all",
    "payroll:statement:read:self",
  ],
  MANAGER: [
    "branch:read",
    "department:read",
    "employee:read:branch",
    "employee:read:self",
    "employee:export",
    "policy:read",
    "roster:read:branch",
    "roster:read:self",
    "roster:write",
    "roster:holiday:write",
    "swap:request",
    "swap:review",
    "attendance:punch:self",
    "attendance:read:branch",
    "attendance:read:self",
    "attendance:review",
    "leave:request:self",
    "leave:read:branch",
    "leave:read:self",
    "leave:review",
    "kiosk:manage",
    "payroll:ledger:read:self",
    "payroll:statement:read:self",
    "field:manage",
    "field:read:branch",
    "field:visit:self",
  ],
  EMPLOYEE: [
    "branch:read",
    "department:read",
    "employee:read:self",
    "policy:read",
    "roster:read:self",
    "swap:request",
    "attendance:punch:self",
    "attendance:read:self",
    "leave:request:self",
    "leave:read:self",
    "payroll:ledger:read:self",
    "payroll:statement:read:self",
    "field:visit:self",
  ],
  FIELD_REP: [
    "branch:read",
    "department:read",
    "employee:read:self",
    "policy:read",
    "roster:read:self",
    "swap:request",
    "attendance:punch:self",
    "attendance:read:self",
    "leave:request:self",
    "leave:read:self",
    "payroll:ledger:read:self",
    "payroll:statement:read:self",
    "field:visit:self",
  ],
};

export interface ActorScope {
  userId: string;
  organizationId: string;
  role: OrganizationRole;
  /** Non-null when a manager/user is scoped to a single branch/workplace. */
  workplaceId: string | null;
}

export function hasPermission(
  role: OrganizationRole,
  permission: Permission,
): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function assertPermission(
  role: OrganizationRole,
  permission: Permission,
  message?: string,
): void {
  if (!hasPermission(role, permission)) {
    throw new AppError(
      "FORBIDDEN",
      message ?? `Your role (${role}) does not have permission: ${permission}.`,
    );
  }
}

/**
 * Determines whether the caller can read a specific employee record within their
 * active organization. Cross-organization checks are already prevented by RLS.
 */
export function canReadEmployeeRecord(
  actor: ActorScope,
  employee: {
    organizationId: string;
    primaryWorkplaceId: string;
    userId: string | null;
  },
): boolean {
  if (employee.organizationId !== actor.organizationId) {
    return false;
  }
  if (hasPermission(actor.role, "employee:read:all")) {
    return true;
  }
  if (hasPermission(actor.role, "employee:read:branch")) {
    // Self is always visible; branch-scoped manager sees assigned branch only.
    if (employee.userId && employee.userId === actor.userId) {
      return true;
    }
    return (
      actor.workplaceId !== null &&
      employee.primaryWorkplaceId === actor.workplaceId
    );
  }
  return employee.userId !== null && employee.userId === actor.userId;
}

export function canAssignRole(
  actorRole: OrganizationRole,
  targetRole: OrganizationRole,
): boolean {
  if (actorRole === "OWNER") {
    return true;
  }
  if (actorRole === "ADMIN") {
    return targetRole !== "OWNER" && targetRole !== "ADMIN";
  }
  return false;
}

export function isPrivilegedRole(role: OrganizationRole): boolean {
  return role === "OWNER" || role === "ADMIN";
}
