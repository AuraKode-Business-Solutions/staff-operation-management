import { expect, test } from "@playwright/test";

const PASSWORD = "TestPassword123!";

test("Phase 11 E2E: manager assigns visit -> rep mobile check-in/out -> offline capture/reload/sync once -> manager review", async ({
  browser,
}) => {
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const ownerEmail = `p11-owner-${runId}@e2e.invalid`;
  const repEmail = `p11-rep-${runId}@e2e.invalid`;

  // 1. Owner signs up, creates org, enables field_sales, adds branch + rep + invites rep
  const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ownerPage = await ownerCtx.newPage();

  await ownerPage.goto("/sign-up");
  await ownerPage.getByLabel("Full name").fill("Owner P11");
  await ownerPage.getByLabel("Email").fill(ownerEmail);
  await ownerPage.getByLabel(/Password/).fill(PASSWORD);
  await ownerPage.getByRole("button", { name: "Create account" }).click();
  await ownerPage.waitForURL("**/onboarding");

  await ownerPage.getByLabel("Business name").fill(`P11 Distributors ${runId}`);
  await ownerPage
    .getByLabel("What kind of business is this?")
    .selectOption("WAREHOUSE_DISTRIBUTION");
  await ownerPage.getByRole("button", { name: "Create business" }).click();
  await ownerPage.waitForURL("**/workplaces");

  await ownerPage.request.patch("/api/v1/organizations/capabilities", {
    data: { capabilities: [{ key: "field_sales", enabled: true }] },
  });

  const wp = (
    (await (
      await ownerPage.request.post("/api/v1/workplaces", {
        data: {
          code: "HUB",
          name: "Central Hub",
          type: "WAREHOUSE",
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

  const repEmp = (
    (await (
      await ownerPage.request.post("/api/v1/employees", {
        data: {
          employeeCode: "FR-101",
          fullName: "Devika Field",
          email: repEmail,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: wp.id,
          joinDate: "2026-01-01",
        },
      })
    ).json()) as { employee: { id: string } }
  ).employee;

  const inviteRes = await ownerPage.request.post("/api/v1/invites", {
    data: {
      email: repEmail,
      role: "FIELD_REP",
      workplaceId: wp.id,
      employeeId: repEmp.id,
    },
  });
  expect(inviteRes.status()).toBe(201);
  const inviteToken = ((await inviteRes.json()) as { token: string }).token;

  // Manager creates territory, customer site, and assigns visit via API
  const terrRes = await ownerPage.request.post("/api/v1/field/territories", {
    data: { code: "NORTH", name: "North Territory", workplaceId: wp.id },
  });
  expect(terrRes.status()).toBe(201);
  const terr = ((await terrRes.json()) as { territory: { id: string } }).territory;

  const siteRes = await ownerPage.request.post("/api/v1/field/sites", {
    data: {
      code: "CAFE-1",
      name: "Indiranagar Cafe",
      customerName: "Cafe Roasters",
      territoryId: terr.id,
      latitude: 12.9784,
      longitude: 77.6408,
      geofenceRadiusMeters: 75,
      verificationMethod: "GPS_OR_QR",
    },
  });
  expect(siteRes.status()).toBe(201);
  const site = ((await siteRes.json()) as { site: { id: string } }).site;

  const todayIso = new Date().toISOString().slice(0, 10);
  const assignRes = await ownerPage.request.post("/api/v1/field/visits", {
    data: {
      siteId: site.id,
      assignedEmployeeId: repEmp.id,
      scheduledDate: todayIso,
      windowStartLocal: "10:00",
      windowEndLocal: "11:00",
      instructions: "Verify stock display",
      recurrence: "NONE",
      idempotencyKey: `e2e-v1-${runId}`,
    },
  });
  expect(assignRes.status()).toBe(201);
  const visitId = ((await assignRes.json()) as { visits: Array<{ id: string }> }).visits[0]!.id;

  // Verify Manager Field UI loads cleanly at 1440px
  await ownerPage.goto("/field");
  await expect(ownerPage.getByRole("heading", { name: "Indiranagar Cafe" })).toBeVisible();
  await expect(ownerPage.getByText("Devika Field").first()).toBeVisible();

  // 2. Field Rep accepts invite on phone viewport (390px) with simulated GPS
  const repCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: ["geolocation"],
    geolocation: { latitude: 12.9784, longitude: 77.6408, accuracy: 12 },
  });
  const repPage = await repCtx.newPage();

  await repPage.goto("/sign-up");
  await repPage.getByLabel("Full name").fill("Devika Field");
  await repPage.getByLabel("Email").fill(repEmail);
  await repPage.getByLabel(/Password/).fill(PASSWORD);
  await repPage.getByRole("button", { name: "Create account" }).click();
  await repPage.waitForURL("**/onboarding");
  await repPage.goto(`/invites/accept?token=${inviteToken}`);
  await repPage.getByRole("button", { name: "Accept invitation" }).click();
  await repPage.waitForURL((url) => !url.pathname.startsWith("/invites/accept"));

  // Rep denied access to manager API
  const adminDenied = await repPage.request.get("/api/v1/field/admin");
  expect(adminDenied.status()).toBe(403);

  // Open My Visits at 390px and verify zero horizontal overflow
  await repPage.goto("/visits");
  await expect(repPage.getByText("Indiranagar Cafe")).toBeVisible();
  const overflow = await repPage.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // Online check-in accepted via simulated GPS
  await repPage.getByRole("button", { name: "Check in", exact: true }).first().click();
  await repPage.getByRole("button", { name: "Confirm check in" }).click();
  await expect(repPage.getByText(/In progress/i).first()).toBeVisible({ timeout: 10_000 });

  // Offline queue -> Check out -> Saved on this device -> Reload -> Sync now -> Synced
  await repPage.getByLabel(/Queue offline/i).check();
  await repPage.getByRole("button", { name: "Check out", exact: true }).first().click();
  await repPage.getByRole("button", { name: "Confirm check out" }).click();
  await expect(repPage.getByText(/Saved on this device/i).first()).toBeVisible({ timeout: 10_000 });

  await repPage.reload();
  await expect(repPage.getByText(/Saved on this device/i).first()).toBeVisible({ timeout: 10_000 });

  await repPage.getByRole("button", { name: /Sync now/i }).click();
  await expect(repPage.getByText(/Synced/i).first()).toBeVisible({ timeout: 10_000 });

  // Verify manager sees COMPLETED visit and exact 2 events (1 CHECK_IN, 1 CHECK_OUT)
  const detail = (
    await (await ownerPage.request.get(`/api/v1/field/visits/${visitId}`)).json()
  ) as { visit: { status: string; events: Array<{ eventType: string }> } };
  expect(detail.visit.status).toBe("COMPLETED");
  expect(detail.visit.events).toHaveLength(2);

  await ownerCtx.close();
  await repCtx.close();
});
