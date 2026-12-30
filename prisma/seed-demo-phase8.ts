/**
 * Repeatable Phase 8 demo setup for `staff_ops_demo`.
 *
 * - Seeds Central Roastery kiosk (`ROAST-KIOSK-01`) with a local-only pairing code.
 * - Seeds scrypt-hashed PINs & SHA-256 badge codes for BL-001, BL-002, BL-004.
 * - Seeds Sandbox POS register & staff mappings + API key.
 * - Writes local-only demo PINs/badges/pairing code/POS key to untracked
 *   `.demo-credentials.local.md` (NEVER printed to stdout or committed).
 */

import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import {
  generatePairingCode,
  hashBadgeCode,
  hashEmployeePin,
  maskBadgeLast4,
  normalizePairingCode,
  sha256Hex,
} from "../src/modules/kiosk/crypto";
import { withTenantContext } from "../src/server/tenant";

const CREDS_PATH = path.join(process.cwd(), ".demo-credentials.local.md");
const SECTION_MARKER = "## Phase 8 — Local Kiosk & Sandbox POS Credentials";

interface KioskSecrets {
  pairingCode: string;
  posApiKey: string;
  staff: Record<string, { pin: string; badge: string }>;
}

function loadExistingKioskSecrets(): Partial<KioskSecrets> {
  if (!existsSync(CREDS_PATH)) return {};
  const txt = readFileSync(CREDS_PATH, "utf8");
  const idx = txt.indexOf(SECTION_MARKER);
  if (idx === -1) return {};
  const sec = txt.slice(idx);
  const pairingMatch = sec.match(/Pairing Code:\s*`([^`]+)`/);
  const posKeyMatch = sec.match(/Sandbox POS API Key:\s*`([^`]+)`/);
  const staff: Record<string, { pin: string; badge: string }> = {};
  for (const line of sec.split("\n")) {
    if (!line.startsWith("| BL-")) continue;
    const cols = line.split("|").map((c) => c.trim().replace(/^`|`$/g, ""));
    if (cols[1] && cols[3] && cols[4]) {
      staff[cols[1]] = { pin: cols[3], badge: cols[4] };
    }
  }
  return {
    pairingCode: pairingMatch?.[1],
    posApiKey: posKeyMatch?.[1],
    staff,
  };
}

function appendOrReplaceKioskSection(secrets: KioskSecrets) {
  const base = existsSync(CREDS_PATH) ? readFileSync(CREDS_PATH, "utf8") : "";
  const idx = base.indexOf(SECTION_MARKER);
  const prefix = (idx === -1 ? base : base.slice(0, idx)).trimEnd();

  const rows = [
    ["BL-001", "Ananya Nair", "POS-EMP-101"],
    ["BL-002", "Vikram Rao", "—"],
    ["BL-004", "Kabir Verma", "POS-EMP-102"],
  ]
    .map(([code, name, posCode]) => {
      const s = secrets.staff[code!]!;
      return `| ${code} | ${name} | \`${s.pin}\` | \`${s.badge}\` | \`${posCode}\` |`;
    })
    .join("\n");

  const section = `

${SECTION_MARKER}

- **Kiosk URL:** http://localhost:3000/kiosk
- **Kiosk Admin URL:** http://localhost:3000/kiosk/admin
- **Branch:** Central Roastery (\`ROAST-KIOSK-01\`)
- **Pairing Code:** \`${secrets.pairingCode}\`
- **POS Register ID:** \`POS-ROAST-01\` (Provider: \`SANDBOX_POS\`)
- **Sandbox POS API Key:** \`${secrets.posApiKey}\`

| Employee ID | Name | PIN | Badge Code | POS Staff Code |
| --- | --- | --- | --- | --- |
${rows}
`;
  writeFileSync(CREDS_PATH, `${prefix}${section}`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

export async function seedPhase8DemoScenarios(
  prisma: PrismaClient,
  params: {
    orgId: string;
    roasteryId: string;
    empAnanyaId: string;
    empVikramId: string;
    empKabirId: string;
  },
) {
  const existingSecrets = loadExistingKioskSecrets();
  const secrets: KioskSecrets = {
    pairingCode: existingSecrets.pairingCode ?? generatePairingCode(),
    posApiKey:
      existingSecrets.posApiKey ??
      `pos_${randomBytes(18).toString("base64url")}`,
    staff: {
      "BL-001": existingSecrets.staff?.["BL-001"] ?? {
        pin: String(randomInt(1000, 9999)),
        badge: `BDG-BL001-${randomBytes(2).toString("hex").toUpperCase()}`,
      },
      "BL-002": existingSecrets.staff?.["BL-002"] ?? {
        pin: String(randomInt(1000, 9999)),
        badge: `BDG-BL002-${randomBytes(2).toString("hex").toUpperCase()}`,
      },
      "BL-004": existingSecrets.staff?.["BL-004"] ?? {
        pin: String(randomInt(1000, 9999)),
        badge: `BDG-BL004-${randomBytes(2).toString("hex").toUpperCase()}`,
      },
    },
  };

  await withTenantContext(prisma, params.orgId, async (tx) => {
    // 1. Ensure `kiosk` capability is enabled
    await tx.organizationCapability.upsert({
      where: {
        organizationId_capabilityKey: {
          organizationId: params.orgId,
          capabilityKey: "kiosk",
        },
      },
      create: {
        id: randomUUID(),
        organizationId: params.orgId,
        capabilityKey: "kiosk",
        enabled: true,
      },
      update: { enabled: true },
    });

    // 2. Central Roastery kiosk device (idempotent — preserves CONNECTED status if already paired!)
    const pairingHash = sha256Hex(
      `pair:${normalizePairingCode(secrets.pairingCode)}`,
    );
    let device = await tx.deviceRegistration.findUnique({
      where: {
        organizationId_deviceCode: {
          organizationId: params.orgId,
          deviceCode: "ROAST-KIOSK-01",
        },
      },
    });
    if (!device) {
      device = await tx.deviceRegistration.create({
        data: {
          id: randomUUID(),
          organizationId: params.orgId,
          workplaceId: params.roasteryId,
          deviceCode: "ROAST-KIOSK-01",
          label: "Central Roastery Counter Kiosk",
          type: "KIOSK",
          status: "DISCONNECTED",
          pairingCodeHash: pairingHash,
          pairingExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000),
          isSynthetic: true,
        },
      });
      await tx.deviceSecretRoute.upsert({
        where: { secretHash: pairingHash },
        create: {
          id: randomUUID(),
          secretHash: pairingHash,
          purpose: "PAIR_CODE",
          organizationId: params.orgId,
          targetId: device.id,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000),
        },
        update: {},
      });
    }

    // 3. Employee PIN & badge credentials (idempotent)
    const staffEntries: Array<[string, string]> = [
      ["BL-001", params.empAnanyaId],
      ["BL-002", params.empVikramId],
      ["BL-004", params.empKabirId],
    ];
    for (const [code, empId] of staffEntries) {
      const s = secrets.staff[code]!;
      const existingCred = await tx.employeeCredential.findUnique({
        where: {
          organizationId_employeeId: {
            organizationId: params.orgId,
            employeeId: empId,
          },
        },
      });
      if (!existingCred) {
        await tx.employeeCredential.create({
          data: {
            id: randomUUID(),
            organizationId: params.orgId,
            employeeId: empId,
            pinHash: hashEmployeePin(s.pin),
            badgeCodeHash: hashBadgeCode(s.badge),
            badgeLast4: maskBadgeLast4(s.badge),
            isActive: true,
          },
        });
      }
    }

    // 4. Sandbox POS register & employee mappings (idempotent)
    const posKeyHash = sha256Hex(`pos:${secrets.posApiKey}`);
    const existingPos = await tx.posIntegrationMapping.findUnique({
      where: {
        organizationId_provider_externalDeviceId: {
          organizationId: params.orgId,
          provider: "SANDBOX_POS",
          externalDeviceId: "POS-ROAST-01",
        },
      },
    });
    if (!existingPos) {
      const posMap = await tx.posIntegrationMapping.create({
        data: {
          id: randomUUID(),
          organizationId: params.orgId,
          provider: "SANDBOX_POS",
          externalDeviceId: "POS-ROAST-01",
          workplaceId: params.roasteryId,
          deviceId: device.id,
          apiKeyHash: posKeyHash,
          isActive: true,
        },
      });
      await tx.deviceSecretRoute.upsert({
        where: { secretHash: posKeyHash },
        create: {
          id: randomUUID(),
          secretHash: posKeyHash,
          purpose: "POS_API_KEY",
          organizationId: params.orgId,
          targetId: posMap.id,
        },
        update: {},
      });
    }

    const posEmpPairs: Array<[string, string]> = [
      ["POS-EMP-101", params.empAnanyaId],
      ["POS-EMP-102", params.empKabirId],
    ];
    for (const [extId, empId] of posEmpPairs) {
      await tx.posEmployeeMapping.upsert({
        where: {
          organizationId_provider_externalEmployeeId: {
            organizationId: params.orgId,
            provider: "SANDBOX_POS",
            externalEmployeeId: extId,
          },
        },
        create: {
          id: randomUUID(),
          organizationId: params.orgId,
          provider: "SANDBOX_POS",
          externalEmployeeId: extId,
          employeeId: empId,
        },
        update: {},
      });
    }
  });

  appendOrReplaceKioskSection(secrets);
}
