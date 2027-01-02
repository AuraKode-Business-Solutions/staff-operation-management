import { expect, test } from "@playwright/test";

const PASSWORD = "TestPassword123!";

test("Phase 10 E2E: draft -> blocker -> resolve -> review -> approve -> close -> Excel export -> statement -> payment", async ({
  browser,
}) => {
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const ownerEmail = `p10-owner-${runId}@e2e.invalid`;
  const empEmail = `p10-emp-${runId}@e2e.invalid`;

  const ownerCtx = await browser.newContext();
  const ownerPage = await ownerCtx.newPage();

  await ownerPage.goto("/sign-up");
  await ownerPage.getByLabel("Full name").fill("Owner P10");
  await ownerPage.getByLabel("Email").fill(ownerEmail);
  await ownerPage.getByLabel(/Password/).fill(PASSWORD);
  await ownerPage.getByRole("button", { name: "Create account" }).click();
  await ownerPage.waitForURL("**/onboarding");

  await ownerPage.getByLabel("Business name").fill(`P10 Roastery ${runId}`);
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
          name: "Main Branch",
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
          employeeCode: "P10-1",
          fullName: "Meenakshi P10",
          email: empEmail,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: wp.id,
          joinDate: "2026-01-01",
        },
      })
    ).json()) as { employee: { id: string } }
  ).employee;

  // Create draft WITHOUT a pay rate -> Review shows blocker -> Approve blocked!
  const runRes = await ownerPage.request.post("/api/v1/payroll/runs", {
    data: {
      label: "Jan 2027 E2E Run",
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
    },
  });
  expect(runRes.status()).toBe(201);
  const runIdDb = ((await runRes.json()) as { run: { id: string } }).run.id;

  const revBad = await ownerPage.request.post(`/api/v1/payroll/runs/${runIdDb}/review`, {
    data: {},
  });
  expect(((await revBad.json()) as { run: { blockerCount: number } }).run.blockerCount).toBe(1);

  const approveBlocked = await ownerPage.request.post(`/api/v1/payroll/runs/${runIdDb}/approve`, {
    data: {},
  });
  expect(approveBlocked.status()).toBe(409);

  // Add pay rate -> re-review -> approve -> close!
  await ownerPage.request.post("/api/v1/payroll/rates", {
    data: {
      employeeId: emp.id,
      rateType: "MONTHLY",
      amountMinor: "3100000",
      effectiveFrom: "2026-01-01",
      reason: "Base salary",
    },
  });

  await ownerPage.request.post(`/api/v1/payroll/runs/${runIdDb}/review`, { data: {} });
  const appOk = await ownerPage.request.post(`/api/v1/payroll/runs/${runIdDb}/approve`, { data: {} });
  expect(appOk.status()).toBe(200);
  const closeOk = await ownerPage.request.post(`/api/v1/payroll/runs/${runIdDb}/close`, {
    data: { notes: "E2E finalized close" },
  });
  expect(closeOk.status()).toBe(200);

  // Download XLSX export -> real OOXML content-type
  const xlsxRes = await ownerPage.request.get(`/api/v1/payroll/runs/${runIdDb}/export?revision=1`);
  expect(xlsxRes.status()).toBe(200);
  expect(xlsxRes.headers()["content-type"]).toContain("spreadsheetml.sheet");
  const bytes = await xlsxRes.body();
  expect(bytes.byteLength).toBeGreaterThan(2000);

  // Verify partial payment & remaining balance (31,000 - 11,000 = 20,000)
  const payRes = await ownerPage.request.post(`/api/v1/payroll/runs/${runIdDb}/payments`, {
    data: {
      employeeId: emp.id,
      amountMinor: "1100000",
      effectiveDate: "2027-02-01",
      reference: `UTR-E2E-${runId}`,
      idempotencyKey: `e2e-pay-${runId}`,
    },
  });
  expect(payRes.status()).toBe(201);
  const payJson = (await payRes.json()) as { remainingBalanceMinor: string };
  expect(payJson.remainingBalanceMinor).toBe("2000000");

  // Open /payroll UI and verify closed run, statement, and balance
  await ownerPage.goto("/payroll?tab=runs");
  await expect(ownerPage.getByText("Jan 2027 E2E Run").first()).toBeVisible();
  await expect(ownerPage.getByText(/Download Excel/i)).toBeVisible();
  await ownerPage.getByRole("link", { name: /Statement/i }).first().click();
  await ownerPage.waitForURL("**/payroll/statements/**");
  await expect(ownerPage.getByText("Meenakshi P10")).toBeVisible();
  await expect(ownerPage.getByText(/20,?000\.00/).first()).toBeVisible();

  await ownerCtx.close();
});
