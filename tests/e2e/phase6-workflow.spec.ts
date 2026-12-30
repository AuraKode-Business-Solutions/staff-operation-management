import { expect, test } from "@playwright/test";

const PASSWORD = "TestPassword123!";

test("Phase 6 E2E: actual break punches, daily hours breakdown, and manager daily hours view", async ({
  browser,
}) => {
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const ownerEmail = `p6-owner-${runId}@e2e.invalid`;
  const empEmail = `p6-emp-${runId}@e2e.invalid`;

  const ownerCtx = await browser.newContext();
  const ownerPage = await ownerCtx.newPage();

  await ownerPage.goto("/sign-up");
  await ownerPage.getByLabel("Full name").fill("Owner P6");
  await ownerPage.getByLabel("Email").fill(ownerEmail);
  await ownerPage.getByLabel(/Password/).fill(PASSWORD);
  await ownerPage.getByRole("button", { name: "Create account" }).click();
  await ownerPage.waitForURL("**/onboarding");

  await ownerPage.getByLabel("Business name").fill(`P6 Shop ${runId}`);
  await ownerPage.getByLabel("What kind of business is this?").selectOption("RETAIL");
  await ownerPage.getByRole("button", { name: "Create business" }).click();
  await ownerPage.waitForURL("**/workplaces");

  await ownerPage.request.patch("/api/v1/organizations/capabilities", {
    data: {
      capabilities: [
        { key: "shifts", enabled: true },
        { key: "geofence", enabled: true },
        { key: "breaks", enabled: true },
      ],
    },
  });

  // Publish ACTUAL_PUNCHES org policy
  const polRes = await ownerPage.request.post("/api/v1/policies", {
    data: {
      domain: "ATTENDANCE",
      scopeType: "ORGANIZATION",
      scopeId: null,
      name: "P6 Actual Breaks",
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      rules: {
        breakHandlingMode: "ACTUAL_PUNCHES",
        fixedBreakMinutes: 0,
        gracePeriodMinutes: 10,
        earlyGraceMinutes: 10,
        minimumFullDayMinutes: 480,
        overtimeThresholdMinutes: 480,
      },
    },
  });
  const pol = ((await polRes.json()) as { policy: { id: string } }).policy;
  await ownerPage.request.post(`/api/v1/policies/${pol.id}/publish`, {
    data: { supersedePrior: true },
  });

  const wp = ((await (
    await ownerPage.request.post("/api/v1/workplaces", {
      data: {
        code: "SHOP",
        name: "Main Shop",
        type: "RETAIL_BRANCH",
        timezone: "Asia/Kolkata",
        geofenceRadiusMeters: 50,
        latitude: 12.9716,
        longitude: 77.5946,
        allowRemoteAttendance: false,
        permittedAttendanceMethods: ["GEOFENCE"],
      },
    })
  ).json()) as { workplace: { id: string } }).workplace;

  const emp = ((await (
    await ownerPage.request.post("/api/v1/employees", {
      data: {
        employeeCode: "E-1",
        fullName: "Riya E2E",
        email: empEmail,
        employmentType: "FULL_TIME",
        primaryWorkplaceId: wp.id,
        joinDate: "2026-12-01",
      },
    })
  ).json()) as { employee: { id: string } }).employee;

  const invPath = ((await (
    await ownerPage.request.post("/api/v1/invites", {
      data: { email: empEmail, role: "EMPLOYEE", workplaceId: wp.id, employeeId: emp.id },
    })
  ).json()) as { acceptPath: string }).acceptPath;

  const empCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: ["geolocation"],
    geolocation: { latitude: 12.9716, longitude: 77.5946, accuracy: 10 },
  });
  const empPage = await empCtx.newPage();

  await empPage.goto(
    `/sign-up?email=${encodeURIComponent(empEmail)}&next=${encodeURIComponent(invPath)}`,
  );
  await empPage.getByLabel("Full name").fill("Riya E2E");
  await empPage.getByLabel(/Password/).fill(PASSWORD);
  await empPage.getByRole("button", { name: "Create account" }).click();
  await empPage.waitForURL("**/invites/accept?token=*");
  await empPage.getByRole("button", { name: "Accept invitation" }).click();
  await empPage.waitForURL("**/employees");

  await empPage.goto("/attendance");
  await empPage.getByRole("button", { name: "Clock in" }).click();
  await expect(empPage.getByRole("button", { name: "Start break" })).toBeVisible();

  await empPage.getByRole("button", { name: "Start break" }).click();
  await expect(empPage.getByText("On break", { exact: true }).first()).toBeVisible();
  await expect(empPage.getByRole("button", { name: "End break" })).toBeVisible();

  await empPage.getByRole("button", { name: "End break" }).click();
  await expect(empPage.getByText("Break ended. Welcome back!")).toBeVisible();

  await empPage.getByRole("button", { name: "Clock out" }).click();
  await expect(empPage.getByText("Your daily working hours")).toBeVisible();

  await ownerPage.goto("/attendance/review");
  await ownerPage.getByRole("button", { name: /Daily hours/ }).click();
  await expect(ownerPage.getByText("Riya E2E")).toBeVisible();

  await ownerCtx.close();
  await empCtx.close();
});
