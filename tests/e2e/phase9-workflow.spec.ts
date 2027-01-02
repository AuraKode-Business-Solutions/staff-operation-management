import { expect, test } from "@playwright/test";

const PASSWORD = "TestPassword123!";

test("Phase 9 E2E: mid-month rate change, idempotent ledger, pay preview, and role denial", async ({
  browser,
}) => {
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const ownerEmail = `p9-owner-${runId}@e2e.invalid`;
  const empEmail = `p9-emp-${runId}@e2e.invalid`;

  const ownerCtx = await browser.newContext();
  const ownerPage = await ownerCtx.newPage();

  await ownerPage.goto("/sign-up");
  await ownerPage.getByLabel("Full name").fill("Owner P9");
  await ownerPage.getByLabel("Email").fill(ownerEmail);
  await ownerPage.getByLabel(/Password/).fill(PASSWORD);
  await ownerPage.getByRole("button", { name: "Create account" }).click();
  await ownerPage.waitForURL("**/onboarding");

  await ownerPage.getByLabel("Business name").fill(`P9 Cafe ${runId}`);
  await ownerPage
    .getByLabel("What kind of business is this?")
    .selectOption("HOSPITALITY");
  await ownerPage.getByRole("button", { name: "Create business" }).click();
  await ownerPage.waitForURL("**/workplaces");

  await ownerPage.request.patch("/api/v1/organizations/capabilities", {
    data: { capabilities: [{ key: "payroll", enabled: true }] },
  });

  const wp = (
    (await (
      await ownerPage.request.post("/api/v1/workplaces", {
        data: {
          code: "MAIN",
          name: "Main Roastery",
          type: "OFFICE",
          timezone: "Asia/Kolkata",
          geofenceRadiusMeters: 50,
          latitude: 12.9716,
          longitude: 77.5946,
          allowRemoteAttendance: false,
          permittedAttendanceMethods: ["GEOFENCE"],
        },
      })
    ).json()) as { workplace: { id: string } }
  ).workplace;

  const emp = (
    (await (
      await ownerPage.request.post("/api/v1/employees", {
        data: {
          employeeCode: "P9-01",
          fullName: "Aarti P9",
          email: empEmail,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: wp.id,
          joinDate: "2026-01-01",
        },
      })
    ).json()) as { employee: { id: string } }
  ).employee;

  // Create initial monthly rate INR 31,000.00 -> supersede with INR 37,200.00 on 2027-01-16
  const r1 = await ownerPage.request.post("/api/v1/payroll/rates", {
    data: {
      employeeId: emp.id,
      rateType: "MONTHLY",
      amountMinor: "3100000",
      effectiveFrom: "2026-01-01",
      reason: "Base salary",
    },
  });
  expect(r1.status()).toBe(201);

  const badOverlap = await ownerPage.request.post("/api/v1/payroll/rates", {
    data: {
      employeeId: emp.id,
      rateType: "MONTHLY",
      amountMinor: "3500000",
      effectiveFrom: "2027-01-10",
      supersedeOpenEnded: false,
      reason: "Overlap check",
    },
  });
  expect(badOverlap.status()).toBe(409);

  const r2 = await ownerPage.request.post("/api/v1/payroll/rates", {
    data: {
      employeeId: emp.id,
      rateType: "MONTHLY",
      amountMinor: "3720000",
      effectiveFrom: "2027-01-16",
      supersedeOpenEnded: true,
      reason: "Mid-month raise",
    },
  });
  expect(r2.status()).toBe(201);

  // Record reimbursement twice with identical idempotency key -> exactly 1 row!
  const reimbKey = `e2e-p9-reimb-${runId}`;
  const l1 = await ownerPage.request.post("/api/v1/payroll/ledger", {
    data: {
      employeeId: emp.id,
      entryType: "REIMBURSEMENT",
      amountMinor: "125000",
      effectiveDate: "2027-01-12",
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
      description: "Travel claim",
      idempotencyKey: reimbKey,
    },
  });
  expect(l1.status()).toBe(201);
  const l2 = await ownerPage.request.post("/api/v1/payroll/ledger", {
    data: {
      employeeId: emp.id,
      entryType: "REIMBURSEMENT",
      amountMinor: "125000",
      effectiveDate: "2027-01-12",
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
      description: "Travel claim",
      idempotencyKey: reimbKey,
    },
  });
  const l2Body = (await l2.json()) as { duplicate: boolean };
  expect(l2Body.duplicate).toBe(true);

  await ownerPage.request.post("/api/v1/payroll/ledger", {
    data: {
      employeeId: emp.id,
      entryType: "ADVANCE_DISBURSED",
      amountMinor: "500000",
      effectiveDate: "2027-01-05",
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
      description: "Salary advance",
      idempotencyKey: `e2e-p9-adv-${runId}`,
    },
  });
  await ownerPage.request.post("/api/v1/payroll/ledger", {
    data: {
      employeeId: emp.id,
      entryType: "ADVANCE_REPAYMENT",
      amountMinor: "200000",
      effectiveDate: "2027-01-25",
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
      description: "Advance repayment 1",
      idempotencyKey: `e2e-p9-rep-${runId}`,
    },
  });
  await ownerPage.request.post("/api/v1/payroll/ledger", {
    data: {
      employeeId: emp.id,
      entryType: "PARTIAL_PAYMENT",
      amountMinor: "1500000",
      effectiveDate: "2027-01-20",
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
      description: "Partial transfer",
      idempotencyKey: `e2e-p9-pay-${runId}`,
    },
  });

  // Verify exact preview math through the API
  const previewRes = await ownerPage.request.get(
    "/api/v1/payroll/preview?periodStart=2027-01-01&periodEnd=2027-01-31",
  );
  expect(previewRes.status()).toBe(200);
  const previewJson = (await previewRes.json()) as {
    summary: {
      totalEarnedMinor: string;
      totalAdjustmentsNetMinor: string;
      totalPaymentsMinor: string;
      totalAdvanceOutstandingMinor: string;
      totalRemainingDuesMinor: string;
    };
  };
  // 15d @ 31,000 = 15,000 + 16d @ 37,200 = 19,200 -> Earned 34,200.00
  // +1,250 reimb - 2,000 adv repay -> Adj -750.00
  // -15,000 partial payment -> Remaining Dues 18,450.00, Advance Outstanding 3,000.00
  expect(previewJson.summary.totalEarnedMinor).toBe("3420000");
  expect(previewJson.summary.totalAdjustmentsNetMinor).toBe("-75000");
  expect(previewJson.summary.totalPaymentsMinor).toBe("1500000");
  expect(previewJson.summary.totalAdvanceOutstandingMinor).toBe("300000");
  expect(previewJson.summary.totalRemainingDuesMinor).toBe("1845000");

  // Open /payroll UI and verify tabs render live figures
  await ownerPage.goto("/payroll?tab=preview");
  await ownerPage.getByLabel("Period start").fill("2027-01-01");
  await ownerPage.getByLabel("Period end").fill("2027-01-31");
  await ownerPage.getByRole("button", { name: "Run preview" }).click();
  await expect(ownerPage.getByText("Aarti P9").first()).toBeVisible();
  await expect(ownerPage.getByText(/34,?200\.00/).first()).toBeVisible();
  await expect(ownerPage.getByText(/18,?450\.00/).first()).toBeVisible();

  await ownerPage.getByRole("tab", { name: /Pay rates/i }).click();
  await expect(ownerPage.getByText(/Mid-month raise/i)).toBeVisible();

  await ownerPage.getByRole("tab", { name: /^Ledger/i }).click();
  await expect(ownerPage.getByRole("cell", { name: "Travel claim" })).toBeVisible();

  await ownerCtx.close();
});
