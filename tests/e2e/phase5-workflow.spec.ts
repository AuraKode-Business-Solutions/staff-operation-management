import { expect, test } from "@playwright/test";

const PASSWORD = "TestPassword123!";

test("Phase 5 E2E: simulated GPS mobile clock-in/out, outside rejection, review request, and manager approval", async ({
  browser,
}) => {
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const ownerEmail = `p5-owner-${runId}@e2e.invalid`;
  const empEmail = `p5-emp-${runId}@e2e.invalid`;

  // --- Owner sets up org, branch with 50 m geofence, employee, invite ---
  const ownerCtx = await browser.newContext();
  const ownerPage = await ownerCtx.newPage();

  await ownerPage.goto("/sign-up");
  await ownerPage.getByLabel("Full name").fill("Owner P5");
  await ownerPage.getByLabel("Email").fill(ownerEmail);
  await ownerPage.getByLabel(/Password/).fill(PASSWORD);
  await ownerPage.getByRole("button", { name: "Create account" }).click();
  await ownerPage.waitForURL("**/onboarding");

  await ownerPage.getByLabel("Business name").fill(`P5 Bistro ${runId}`);
  await ownerPage
    .getByLabel("What kind of business is this?")
    .selectOption("HOSPITALITY");
  await ownerPage.getByRole("button", { name: "Create business" }).click();
  await ownerPage.waitForURL("**/workplaces");

  // Enable geofence + shifts explicitly via API
  const capRes = await ownerPage.request.patch(
    "/api/v1/organizations/capabilities",
    {
      data: {
        capabilities: [
          { key: "geofence", enabled: true },
          { key: "shifts", enabled: true },
        ],
      },
    },
  );
  expect(capRes.status()).toBe(200);

  const wpRes = await ownerPage.request.post("/api/v1/workplaces", {
    data: {
      code: "MAIN",
      name: "Main Bistro",
      type: "OFFICE",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 50,
      latitude: 12.9716,
      longitude: 77.5946,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["GEOFENCE"],
    },
  });
  expect(wpRes.status()).toBe(201);
  const wp = ((await wpRes.json()) as { workplace: { id: string } }).workplace;

  const empRes = await ownerPage.request.post("/api/v1/employees", {
    data: {
      employeeCode: "E-1",
      fullName: "Ananya E2E",
      email: empEmail,
      employmentType: "FULL_TIME",
      primaryWorkplaceId: wp.id,
      joinDate: "2026-12-01",
    },
  });
  const emp = ((await empRes.json()) as { employee: { id: string } }).employee;

  const invPath = ((await (
    await ownerPage.request.post("/api/v1/invites", {
      data: {
        email: empEmail,
        role: "EMPLOYEE",
        workplaceId: wp.id,
        employeeId: emp.id,
      },
    })
  ).json()) as { acceptPath: string }).acceptPath;

  // Publish today's shift for Ananya
  const todayIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
  }).format(new Date());
  const tpl = ((await (
    await ownerPage.request.post("/api/v1/shift-templates", {
      data: {
        code: "MORN",
        name: "Morning",
        shiftType: "FIXED",
        startTime: "09:00",
        endTime: "17:00",
        minimumHeadcount: 1,
        breakMinutes: 30,
        color: "teal",
      },
    })
  ).json()) as { shiftTemplate: { id: string } }).shiftTemplate;
  const roster = ((await (
    await ownerPage.request.post("/api/v1/rosters", {
      data: {
        workplaceId: wp.id,
        name: "Today Roster",
        startDate: todayIso,
        endDate: todayIso,
      },
    })
  ).json()) as { roster: { id: string } }).roster;
  await ownerPage.request.post(`/api/v1/rosters/${roster.id}/assignments`, {
    data: {
      employeeId: emp.id,
      workDate: todayIso,
      kind: "SHIFT",
      shiftTemplateId: tpl.id,
    },
  });
  await ownerPage.request.post(`/api/v1/rosters/${roster.id}/publish`, {
    data: { acknowledgeWarnings: true },
  });

  // --- Employee on phone viewport with SIMULATED GPS ---
  const empCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: ["geolocation"],
    geolocation: { latitude: 12.9716, longitude: 77.5946, accuracy: 10 },
  });
  const empPage = await empCtx.newPage();

  await empPage.goto(
    `/sign-up?email=${encodeURIComponent(empEmail)}&next=${encodeURIComponent(invPath)}`,
  );
  await empPage.getByLabel("Full name").fill("Ananya E2E");
  await empPage.getByLabel(/Password/).fill(PASSWORD);
  await empPage.getByRole("button", { name: "Create account" }).click();
  await empPage.waitForURL("**/invites/accept?token=*");
  await empPage.getByRole("button", { name: "Accept invitation" }).click();
  await empPage.waitForURL("**/employees");

  // 1. Inside 50 m -> Clock in recorded!
  await empPage.goto("/attendance");
  await expect(empPage.getByText("Main Bistro", { exact: true }).first()).toBeVisible();
  await empPage.getByRole("button", { name: "Clock in" }).click();
  await expect(empPage.getByText("Punch recorded")).toBeVisible();

  // 2. Move outside 50 m -> Clock out rejected -> Request location review
  await empCtx.setGeolocation({ latitude: 12.98, longitude: 77.6, accuracy: 10 });
  await empPage.getByRole("button", { name: "Clock out" }).click();
  await expect(
    empPage.getByText("Punch not recorded — outside area"),
  ).toBeVisible();
  await empPage.getByRole("button", { name: "Request location review" }).click();
  await empPage
    .getByLabel("Tell your manager what happened")
    .fill("Stepped outside to lock the gate");
  await empPage.getByRole("button", { name: "Send request" }).click();
  await expect(
    empPage.getByText("Request sent to your manager for review."),
  ).toBeVisible();

  // 3. Move back inside 50 m -> Clock out recorded!
  await empCtx.setGeolocation({
    latitude: 12.9716,
    longitude: 77.5946,
    accuracy: 10,
  });
  await empPage.getByRole("button", { name: "Clock out" }).click();
  await expect(empPage.getByText("Punch recorded")).toBeVisible();

  // --- Owner reviews the location request on /attendance/review ---
  await ownerPage.goto("/attendance/review");
  await expect(ownerPage.getByText("Ananya E2E").first()).toBeVisible();
  await ownerPage
    .getByPlaceholder("Reason for decision (required)")
    .fill("Verified with supervisor");
  await ownerPage.getByRole("button", { name: "Approve" }).click();
  await expect(
    ownerPage.getByText(/Request approved. The original punch event was kept intact./),
  ).toBeVisible();

  await ownerCtx.close();
  await empCtx.close();
});
