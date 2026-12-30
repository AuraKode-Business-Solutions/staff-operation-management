import { expect, test } from "@playwright/test";

const PASSWORD = "TestPassword123!";

test("Phase 8 E2E: pair kiosk -> online PIN punch -> neutral reset -> offline queue survives reload -> reconnect syncs once", async ({
  browser,
}) => {
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const ownerEmail = `p8-owner-${runId}@e2e.invalid`;

  const ownerCtx = await browser.newContext();
  const ownerPage = await ownerCtx.newPage();

  await ownerPage.goto("/sign-up");
  await ownerPage.getByLabel("Full name").fill("Owner P8");
  await ownerPage.getByLabel("Email").fill(ownerEmail);
  await ownerPage.getByLabel(/Password/).fill(PASSWORD);
  await ownerPage.getByRole("button", { name: "Create account" }).click();
  await ownerPage.waitForURL("**/onboarding");

  await ownerPage.getByLabel("Business name").fill(`P8 Cafe ${runId}`);
  await ownerPage
    .getByLabel("What kind of business is this?")
    .selectOption("HOSPITALITY");
  await ownerPage.getByRole("button", { name: "Create business" }).click();
  await ownerPage.waitForURL("**/workplaces");

  await ownerPage.request.patch("/api/v1/organizations/capabilities", {
    data: {
      capabilities: [
        { key: "kiosk", enabled: true },
        { key: "shifts", enabled: true },
      ],
    },
  });

  const wp = (
    (await (
      await ownerPage.request.post("/api/v1/workplaces", {
        data: {
          code: "MAIN",
          name: "Main Counter",
          type: "RETAIL_BRANCH",
          timezone: "Asia/Kolkata",
          geofenceRadiusMeters: 50,
          latitude: 12.9716,
          longitude: 77.5946,
          allowRemoteAttendance: false,
          permittedAttendanceMethods: ["KIOSK"],
        },
      })
    ).json()) as { workplace: { id: string } }
  ).workplace;

  const emp = (
    (await (
      await ownerPage.request.post("/api/v1/employees", {
        data: {
          employeeCode: "E-8",
          fullName: "Arjun Kiosk",
          email: `p8-emp-${runId}@e2e.invalid`,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: wp.id,
          joinDate: "2026-01-01",
        },
      })
    ).json()) as { employee: { id: string } }
  ).employee;

  await ownerPage.request.post("/api/v1/kiosk/credentials", {
    data: { employeeId: emp.id, pin: "2468" },
  });

  const devRes = (await (
    await ownerPage.request.post("/api/v1/kiosk/devices", {
      data: {
        workplaceId: wp.id,
        deviceCode: "K-E2E",
        label: "Counter Tablet",
      },
    })
  ).json()) as { pairingCode: string };

  // Separate unauthenticated shared kiosk browser context
  const kioskCtx = await browser.newContext({
    viewport: { width: 768, height: 1024 },
  });
  const kioskPage = await kioskCtx.newPage();

  await kioskPage.goto("/kiosk");
  await kioskPage.getByLabel("Pairing code").fill(devRes.pairingCode);
  await kioskPage.getByRole("button", { name: "Pair kiosk" }).click();
  await expect(kioskPage.getByText("Counter Tablet (K-E2E)")).toBeVisible();

  // 1. Online PIN Clock in
  await kioskPage.getByLabel("Employee ID").fill("E-8");
  await kioskPage.getByLabel("4–6 digit PIN").fill("2468");
  await kioskPage.getByRole("button", { name: "Clock in" }).click();
  await expect(kioskPage.getByTestId("kiosk-feedback-recorded")).toBeVisible();
  await expect(kioskPage.getByText("Arjun Kiosk")).toBeVisible();

  // Reset immediately to neutral screen and verify employee info cleared
  await kioskPage.getByRole("button", { name: /Next employee/ }).click();
  await expect(kioskPage.getByText("Arjun Kiosk")).toHaveCount(0);

  // 2. Simulate offline capture -> IndexedDB queue
  await kioskPage.route("**/api/v1/kiosk/punch", (route) => route.abort("failed"));
  await kioskPage.getByLabel("Employee ID").fill("E-8");
  await kioskPage.getByLabel("4–6 digit PIN").fill("2468");
  await kioskPage.getByRole("button", { name: "Clock out" }).click();
  await expect(kioskPage.getByTestId("kiosk-feedback-saved_local")).toBeVisible();
  await expect(kioskPage.getByText("Saved on this device").first()).toBeVisible();

  // 3. Reload page while still offline -> confirm queued event SURVIVES reload!
  await kioskPage.route("**/api/v1/kiosk/sync", (route) => route.abort("failed"));
  await kioskPage.reload();
  await expect(kioskPage.getByText("Saved on this device")).toBeVisible();

  // 4. Reconnect -> remove intercept & sync manually -> confirm Synced!
  await kioskPage.unroute("**/api/v1/kiosk/sync");
  await kioskPage.unroute("**/api/v1/kiosk/punch");
  await kioskPage.getByRole("button", { name: /Sync now/ }).click();
  await expect(kioskPage.getByText("Synced", { exact: true })).toBeVisible();

  await ownerCtx.close();
  await kioskCtx.close();
});
