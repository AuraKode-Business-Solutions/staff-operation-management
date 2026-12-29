import { describe, expect, it } from "vitest";
import {
  canAssignRole,
  canReadEmployeeRecord,
  hasPermission,
} from "../../src/modules/auth/permissions";
import { escapeCsvCell, parseEmployeeCsv } from "../../src/modules/directory/csv";

describe("Phase 2 permission matrix", () => {
  it("grants org settings and invites only to OWNER and ADMIN", () => {
    expect(hasPermission("OWNER", "org:settings:write")).toBe(true);
    expect(hasPermission("ADMIN", "invite:manage")).toBe(true);
    expect(hasPermission("MANAGER", "invite:manage")).toBe(false);
    expect(hasPermission("HR_PAYROLL", "org:capabilities:write")).toBe(false);
    expect(hasPermission("EMPLOYEE", "employee:write")).toBe(false);
  });

  it("prevents ADMIN privilege escalation to OWNER/ADMIN", () => {
    expect(canAssignRole("OWNER", "OWNER")).toBe(true);
    expect(canAssignRole("OWNER", "ADMIN")).toBe(true);
    expect(canAssignRole("ADMIN", "MANAGER")).toBe(true);
    expect(canAssignRole("ADMIN", "ADMIN")).toBe(false);
    expect(canAssignRole("ADMIN", "OWNER")).toBe(false);
    expect(canAssignRole("MANAGER", "EMPLOYEE")).toBe(false);
  });

  it("enforces org, branch, and self record scoping", () => {
    const orgA = "11111111-1111-4111-8111-111111111111";
    const orgB = "22222222-2222-4222-8222-222222222222";
    const brA = "aaaa1111-1111-4111-8111-111111111111";
    const brB = "bbbb2222-2222-4222-8222-222222222222";

    const managerScope = {
      userId: "user-mgr",
      organizationId: orgA,
      role: "MANAGER" as const,
      workplaceId: brA,
    };

    expect(
      canReadEmployeeRecord(managerScope, {
        organizationId: orgA,
        primaryWorkplaceId: brA,
        userId: "user-staff-a",
      }),
    ).toBe(true);
    expect(
      canReadEmployeeRecord(managerScope, {
        organizationId: orgA,
        primaryWorkplaceId: brB,
        userId: "user-staff-b",
      }),
    ).toBe(false);
    expect(
      canReadEmployeeRecord(managerScope, {
        organizationId: orgB,
        primaryWorkplaceId: brA,
        userId: "user-staff-a",
      }),
    ).toBe(false);

    const empScope = {
      userId: "user-emp",
      organizationId: orgA,
      role: "EMPLOYEE" as const,
      workplaceId: brA,
    };
    expect(
      canReadEmployeeRecord(empScope, {
        organizationId: orgA,
        primaryWorkplaceId: brB,
        userId: "user-emp",
      }),
    ).toBe(true);
    expect(
      canReadEmployeeRecord(empScope, {
        organizationId: orgA,
        primaryWorkplaceId: brA,
        userId: "other-emp",
      }),
    ).toBe(false);
  });
});

describe("RFC-4180 CSV parser and formula neutralization", () => {
  it("parses BOM, CRLF, quoted commas, and escaped quotes", () => {
    const raw =
      '\uFEFFemployee_code,full_name,employment_type,workplace_code,join_date\r\n' +
      'E-1,"Kapoor, ""Asha""",FULL_TIME,BR-01,2026-12-01\r\n' +
      "\r\n" +
      "E-2,Rohan Singh,PART_TIME,BR-02,2026-12-02\n";
    const result = parseEmployeeCsv(raw);
    expect(result.missingHeaders).toEqual([]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]?.values.full_name).toBe('Kapoor, "Asha"');
    expect(result.rows[1]?.rowNumber).toBe(3);
  });

  it("reports missing required headers and rejects unclosed quotes", () => {
    const missing = parseEmployeeCsv("employee_code,full_name\nE-1,Asha");
    expect(missing.missingHeaders).toEqual([
      "employment_type",
      "workplace_code",
      "join_date",
    ]);
    expect(() =>
      parseEmployeeCsv('employee_code,full_name\nE-1,"unclosed'),
    ).toThrow(/unclosed quoted field/i);
  });

  it("neutralizes spreadsheet formula injection in CSV export", () => {
    expect(escapeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvCell("=SUM(A1,B1)")).toBe(`"'=SUM(A1,B1)"`);
    expect(escapeCsvCell("+12345")).toBe("'+12345");
    expect(escapeCsvCell("Normal, Name")).toBe('"Normal, Name"');
  });
});
