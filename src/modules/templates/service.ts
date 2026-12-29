/**
 * Phase 3 starter template preview & confirmed application service.
 *
 * Applying a template to an existing organization ALWAYS previews changes first
 * and requires explicit `confirm: true` before overwriting existing settings.
 */

import { randomUUID } from "node:crypto";
import type { CapabilityKey, IndustryTemplate, Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../server/errors";
import { withTenantContext } from "../../server/tenant";
import { recordAuditEventTx } from "../audit/service";
import { assertPermission, type ActorScope } from "../auth/permissions";
import { CAPABILITY_KEYS, INDUSTRY_TEMPLATES } from "../organizations/service";
import { dayBeforeIso } from "../policies/resolver";
import { DEFAULT_ATTENDANCE_POLICY_RULES } from "../policies/types";
import { STARTER_TEMPLATES } from "./catalog";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const previewTemplateSchema = z.object({
  templateKey: z.enum(INDUSTRY_TEMPLATES),
});

export const applyTemplateSchema = z.object({
  templateKey: z.enum(INDUSTRY_TEMPLATES),
  confirm: z.boolean(),
  effectiveFrom: z.string().regex(ISO_DATE_RE).optional(),
});

export interface TemplateDiffItem {
  field: string;
  before: unknown;
  after: unknown;
  changed: boolean;
}

export interface TemplatePreviewResult {
  template: {
    key: IndustryTemplate;
    label: string;
    description: string;
    defaultWorkplaceType: string;
  };
  currentTemplate: IndustryTemplate;
  capabilityChanges: TemplateDiffItem[];
  policyRuleChanges: TemplateDiffItem[];
  hasChanges: boolean;
}

export async function previewTemplateApplication(
  prisma: PrismaClient,
  actor: ActorScope,
  templateKey: IndustryTemplate,
): Promise<TemplatePreviewResult> {
  assertPermission(actor.role, "template:manage");
  const template = STARTER_TEMPLATES[templateKey];

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const [org, capabilities, activeOrgPolicy] = await Promise.all([
      tx.organization.findUnique({
        where: { id: actor.organizationId },
        select: { industryTemplate: true },
      }),
      tx.organizationCapability.findMany({
        where: { organizationId: actor.organizationId },
      }),
      tx.policyVersion.findFirst({
        where: {
          organizationId: actor.organizationId,
          domain: "ATTENDANCE",
          scopeType: "ORGANIZATION",
          scopeId: null,
          status: "PUBLISHED",
          effectiveTo: null,
        },
        orderBy: { effectiveFrom: "desc" },
      }),
    ]);

    if (!org) {
      throw new AppError("NOT_FOUND", "Organization not found.");
    }

    const capMap = new Map<CapabilityKey, boolean>(
      capabilities.map((c) => [c.capabilityKey, c.enabled]),
    );

    const capabilityChanges: TemplateDiffItem[] = CAPABILITY_KEYS.map((key) => {
      const before = capMap.get(key) ?? false;
      const after = template.capabilities[key];
      return {
        field: key,
        before,
        after,
        changed: before !== after,
      };
    });

    const currentRules: Record<string, unknown> = {
      ...DEFAULT_ATTENDANCE_POLICY_RULES,
      ...((activeOrgPolicy?.rules as Record<string, unknown> | undefined) ?? {}),
    };

    const policyRuleChanges: TemplateDiffItem[] = Object.entries(
      template.defaultAttendanceRules,
    ).map(([key, after]) => {
      const before = currentRules[key];
      return {
        field: key,
        before,
        after,
        changed: JSON.stringify(before) !== JSON.stringify(after),
      };
    });

    const hasChanges =
      org.industryTemplate !== template.key ||
      capabilityChanges.some((c) => c.changed) ||
      policyRuleChanges.some((p) => p.changed);

    return {
      template: {
        key: template.key,
        label: template.label,
        description: template.description,
        defaultWorkplaceType: template.defaultWorkplaceType,
      },
      currentTemplate: org.industryTemplate,
      capabilityChanges,
      policyRuleChanges,
      hasChanges,
    };
  });
}

export async function applyTemplateToOrganization(
  prisma: PrismaClient,
  actor: ActorScope,
  input: z.infer<typeof applyTemplateSchema>,
  correlationId?: string,
) {
  assertPermission(actor.role, "template:manage");
  const data = applyTemplateSchema.parse(input);

  if (!data.confirm) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Applying a starter template requires explicit confirmation (confirm: true) after reviewing the preview diff.",
    );
  }

  const template = STARTER_TEMPLATES[data.templateKey];
  const effectiveFrom =
    data.effectiveFrom ?? new Date().toISOString().slice(0, 10);
  const effDate = new Date(`${effectiveFrom}T00:00:00.000Z`);

  return withTenantContext(prisma, actor.organizationId, async (tx) => {
    const org = await tx.organization.findUnique({
      where: { id: actor.organizationId },
      select: { industryTemplate: true },
    });
    if (!org) {
      throw new AppError("NOT_FOUND", "Organization not found.");
    }

    await tx.organization.update({
      where: { id: actor.organizationId },
      data: { industryTemplate: template.key },
    });

    for (const key of CAPABILITY_KEYS) {
      await tx.organizationCapability.upsert({
        where: {
          organizationId_capabilityKey: {
            organizationId: actor.organizationId,
            capabilityKey: key,
          },
        },
        create: {
          id: randomUUID(),
          organizationId: actor.organizationId,
          capabilityKey: key,
          enabled: template.capabilities[key],
        },
        update: { enabled: template.capabilities[key] },
      });
    }

    // Safely supersede any open-ended org-default ATTENDANCE policy so historical dates stay reproducible.
    const existingPublished = await tx.policyVersion.findMany({
      where: {
        organizationId: actor.organizationId,
        domain: "ATTENDANCE",
        scopeType: "ORGANIZATION",
        scopeId: null,
        status: "PUBLISHED",
      },
      orderBy: { version: "desc" },
    });

    const maxVersion = await tx.policyVersion.aggregate({
      where: {
        organizationId: actor.organizationId,
        domain: "ATTENDANCE",
        scopeType: "ORGANIZATION",
        scopeId: null,
      },
      _max: { version: true },
    });

    for (const prior of existingPublished) {
      const priorFrom = prior.effectiveFrom.toISOString().slice(0, 10);
      if (prior.effectiveTo === null && priorFrom < effectiveFrom) {
        const capped = dayBeforeIso(effectiveFrom);
        await tx.policyVersion.update({
          where: { id: prior.id },
          data: { effectiveTo: new Date(`${capped}T00:00:00.000Z`) },
        });
      } else if (priorFrom >= effectiveFrom) {
        // Archive conflicting same-day/future open draft or replace? Reject ambiguous overwrite silently!
        if (prior.effectiveTo === null || prior.effectiveTo.toISOString().slice(0, 10) >= effectiveFrom) {
          await tx.policyVersion.update({
            where: { id: prior.id },
            data: { status: "ARCHIVED" },
          });
        }
      }
    }

    const newPolicy = await tx.policyVersion.create({
      data: {
        id: randomUUID(),
        organizationId: actor.organizationId,
        domain: "ATTENDANCE",
        scopeType: "ORGANIZATION",
        scopeId: null,
        name: `${template.label} Template Default`,
        version: (maxVersion._max.version ?? 0) + 1,
        status: "PUBLISHED",
        effectiveFrom: effDate,
        effectiveTo: null,
        rules: template.defaultAttendanceRules as unknown as Prisma.InputJsonValue,
        authorUserId: actor.userId,
        publishedByUserId: actor.userId,
        publishedAt: new Date(),
      },
    });

    await recordAuditEventTx(tx, {
      organizationId: actor.organizationId,
      actorType: "USER",
      actorId: actor.userId,
      action: "template.applied",
      entityType: "organization",
      entityId: actor.organizationId,
      metadata: {
        previousTemplate: org.industryTemplate,
        appliedTemplate: template.key,
        effectiveFrom,
        publishedPolicyId: newPolicy.id,
        publishedPolicyVersion: newPolicy.version,
      },
      correlationId,
    });

    return {
      appliedTemplate: template.key,
      effectiveFrom,
      publishedPolicy: {
        id: newPolicy.id,
        name: newPolicy.name,
        version: newPolicy.version,
        effectiveFrom,
      },
    };
  });
}
