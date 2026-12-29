import { expect, test } from "@playwright/test";

const PASSWORD = "TestPassword123!";

test("Phase 4 E2E: owner/manager publish roster with overnight & holiday, employee phone view, and approved swap", async ({
  browser,
}) => {
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const ownerEmail = `p4-owner-${runId}@e2e.invalid`;
  const mgrEmail = `p4-mgr-${runId}@e2e.invalid`;
  const emp1Email = `p4-emp1-${runId}@e2e.invalid`;
  const emp2Email = `p4-emp2-${runId}@e2e.invalid`;

  // --- Owner onboarding ---
  const ownerCtx = await browser.newContext();
  const ownerPage = await ownerCtx.newPage();

  await ownerPage.goto("/sign-up");
  await ownerPage.getByLabel("Full name").fill("Owner P4");
  await ownerPage.getByLabel("Email").fill(ownerEmail);
  await ownerPage.getByLabel(/Password/).fill(PASSWORD);
  await ownerPage.getByRole("button", { name: "Create account" }).click();
  await ownerPage.waitForURL("**/onboarding");

  await ownerPage.getByLabel("Business name").fill(`P4 Hotel ${runId}`);
  await ownerPage
    .getByLabel("What kind of business is this?")
    .selectOption("HOSPITALITY");
  await ownerPage.getByRole("button", { name: "Create business" }).click();
  await ownerPage.waitForURL("**/workplaces");

  // Create Branch A & Branch B via API for clean setup speed
  const wpARes = await ownerPage.request.post("/api/v1/workplaces", {
    data: {
      code: "BR-A",
      name: "Main Hotel",
      type: "OFFICE",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 50,
      latitude: 12.97,
      longitude: 77.59,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["GEOFENCE"],
    },
  });
  expect(wpARes.status()).toBe(201);
  const wpA = ((await wpARes.json()) as { workplace: { id: string } }).workplace;

  const wpBRes = await ownerPage.request.post("/api/v1/workplaces", {
    data: {
      code: "BR-B",
      name: "Airport Annex",
      type: "OFFICE",
      timezone: "Asia/Kolkata",
      geofenceRadiusMeters: 50,
      latitude: 13.19,
      longitude: 77.7,
      allowRemoteAttendance: false,
      permittedAttendanceMethods: ["GEOFENCE"],
    },
  });
  expect(wpBRes.status()).toBe(201);
  const wpB = ((await wpBRes.json()) as { workplace: { id: string } }).workplace;

  // Create 2 employees in Branch A + invites for Manager A and Emp 1
  const e1Res = await ownerPage.request.post("/api/v1/employees", {
    data: {
      employeeCode: "E-01",
      fullName: "Neha Frontdesk",
      email: emp1Email,
      employmentType: "FULL_TIME",
      primaryWorkplaceId: wpA.id,
      joinDate: "2026-12-01",
    },
  });
  const e1 = ((await e1Res.json()) as { employee: { id: string } }).employee;

  const e2Res = await ownerPage.request.post("/api/v1/employees", {
    data: {
      employeeCode: "E-02",
      fullName: "Ravi Nightdesk",
      email: emp2Email,
      employmentType: "FULL_TIME",
      primaryWorkplaceId: wpA.id,
      joinDate: "2026-12-01",
    },
  });
  const e2 = ((await e2Res.json()) as { employee: { id: string } }).employee;

  const mgrInv = ((await (
    await ownerPage.request.post("/api/v1/invites", {
      data: { email: mgrEmail, role: "MANAGER", workplaceId: wpA.id },
    })
  ).json()) as { acceptPath: string }).acceptPath;

  const emp1Inv = ((await (
    await ownerPage.request.post("/api/v1/invites", {
      data: {
        email: emp1Email,
        role: "EMPLOYEE",
        workplaceId: wpA.id,
        employeeId: e1.id,
      },
    })
  ).json()) as { acceptPath: string }).acceptPath;

  // --- Owner sets up shift types, holiday, and weekly schedule through UI ---
  await ownerPage.goto("/rosters");
  await expect(ownerPage.getByText("Schedule next week's team")).toBeVisible();

  await ownerPage.getByRole("button", { name: /Shift types/ }).click();
  await ownerPage.getByLabel("Shift name").fill("Morning");
  await ownerPage.getByLabel("Short code (for rotations)").fill("MORN");
  await ownerPage.getByLabel("Start time (24h)").fill("09:00");
  await ownerPage.getByLabel("End time (24h)").fill("17:00");
  await ownerPage.getByRole("button", { name: "Save shift type" }).click();
  await expect(ownerPage.getByRole("heading", { name: "Morning" })).toBeVisible();

  await ownerPage.getByLabel("Shift name").fill("Night");
  await ownerPage.getByLabel("Short code (for rotations)").fill("NIGHT");
  await ownerPage.getByLabel("Shift style").selectOption("OVERNIGHT");
  await ownerPage.getByLabel("Start time (24h)").fill("22:00");
  await ownerPage.getByLabel("End time (24h)").fill("06:00");
  await ownerPage.getByRole("button", { name: "Save shift type" }).click();
  await expect(ownerPage.getByRole("heading", { name: "Night" })).toBeVisible();

  // Add a branch holiday
  await ownerPage.getByRole("button", { name: /Holidays/ }).click();
  await ownerPage.getByLabel("Holiday name").fill("Hotel Founders Day");
  await ownerPage.getByRole("button", { name: "Add holiday" }).click();
  await expect(
    ownerPage.getByText("Hotel Founders Day", { exact: true }),
  ).toBeVisible();

  // Create schedule for Main Hotel (Branch A) via UI
  await ownerPage.getByRole("button", { name: /^Schedule$/ }).click();
  await ownerPage.getByLabel("Branch").selectOption(wpA.id);
  await ownerPage.getByLabel("Schedule label (optional)").fill("Next Week Roster");
  await ownerPage.getByRole("button", { name: "Create schedule" }).click();
  await expect(ownerPage.getByText("Draft (private)")).toBeVisible();

  // Assign Neha -> Overnight shift on day 1, and Ravi -> Morning shift on day 1
  const rosterList = (await (
    await ownerPage.request.get("/api/v1/rosters")
  ).json()) as { rosters: Array<{ id: string; startDate: string }> };
  const roster = rosterList.rosters[0]!;
  const startDate = roster.startDate.slice(0, 10);

  const tplList = (await (
    await ownerPage.request.get("/api/v1/shift-templates")
  ).json()) as { shiftTemplates: Array<{ id: string; code: string }> };
  const nightTpl = tplList.shiftTemplates.find((t) => t.code === "NIGHT")!;
  const mornTpl = tplList.shiftTemplates.find((t) => t.code === "MORN")!;

  const a1Res = await ownerPage.request.post(
    `/api/v1/rosters/${roster.id}/assignments`,
    {
      data: {
        employeeId: e1.id,
        workDate: startDate,
        kind: "SHIFT",
        shiftTemplateId: nightTpl.id,
      },
    },
  );
  expect(a1Res.status()).toBe(201);
  const a2Res = await ownerPage.request.post(
    `/api/v1/rosters/${roster.id}/assignments`,
    {
      data: {
        employeeId: e2.id,
        workDate: startDate,
        kind: "SHIFT",
        shiftTemplateId: mornTpl.id,
      },
    },
  );
  expect(a2Res.status()).toBe(201);

  // Also create a Branch B roster to test manager scoping
  const rosterB = ((await (
    await ownerPage.request.post("/api/v1/rosters", {
      data: {
        workplaceId: wpB.id,
        name: "Branch B Secret Draft",
        startDate,
        endDate: startDate,
      },
    })
  ).json()) as { roster: { id: string } }).roster;

  // --- Branch A Manager verifies scope ---
  const mgrCtx = await browser.newContext();
  const mgrPage = await mgrCtx.newPage();
  await mgrPage.goto(
    `/sign-up?email=${encodeURIComponent(mgrEmail)}&next=${encodeURIComponent(mgrInv)}`,
  );
  await mgrPage.getByLabel("Full name").fill("Manager A");
  await mgrPage.getByLabel(/Password/).fill(PASSWORD);
  await mgrPage.getByRole("button", { name: "Create account" }).click();
  await mgrPage.waitForURL("**/invites/accept?token=*");
  await mgrPage.getByRole("button", { name: "Accept invitation" }).click();
  await mgrPage.waitForURL("**/employees");

  // Denied on Branch B roster API
  const mgrCrossRes = await mgrPage.request.get(`/api/v1/rosters/${rosterB.id}`);
  expect(mgrCrossRes.status()).toBe(403);

  // --- Employee 1 on phone viewport (390×844): draft stays hidden! ---
  const empCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const empPage = await empCtx.newPage();
  await empPage.goto(
    `/sign-up?email=${encodeURIComponent(emp1Email)}&next=${encodeURIComponent(emp1Inv)}`,
  );
  await empPage.getByLabel("Full name").fill("Neha Frontdesk");
  await empPage.getByLabel(/Password/).fill(PASSWORD);
  await empPage.getByRole("button", { name: "Create account" }).click();
  await empPage.waitForURL("**/invites/accept?token=*");
  await empPage.getByRole("button", { name: "Accept invitation" }).click();
  await empPage.waitForURL("**/employees");

  await empPage.goto("/schedule");
  await expect(empPage.getByText("Nothing published yet")).toBeVisible();

  // --- Owner publishes Branch A roster v1 ---
  await ownerPage.reload();
  await ownerPage.getByLabel("Active schedule").selectOption(roster.id);
  await expect(
    ownerPage.getByRole("button", { name: /Remove Night for Neha Frontdesk/ }),
  ).toBeVisible();
  await ownerPage.getByRole("button", { name: "Publish roster" }).click();
  await expect(ownerPage.getByText(/Published schedule version v1/)).toBeVisible();

  // Employee reloads /schedule on phone viewport -> sees overnight shift + "Ends next day" + notification!
  await empPage.reload();
  await expect(empPage.getByText("Ends next day")).toBeVisible();
  await expect(empPage.getByText(/Schedule published:/)).toBeVisible();

  // Employee requests a shift swap with Ravi via UI
  await empPage.getByLabel("Reason").fill("Need daytime slot");
  await empPage.getByRole("button", { name: "Request swap" }).click();
  await expect(empPage.getByText(/Swap request sent/)).toBeVisible();

  // Owner approves swap via UI -> creates v2 and updates Neha's schedule!
  await ownerPage.goto("/rosters");
  await ownerPage.getByRole("button", { name: /Swap requests \(1\)/ }).click();
  await ownerPage.getByRole("button", { name: "Approve swap" }).click();
  await expect(ownerPage.getByText(/Swap approved/)).toBeVisible();

  await empPage.reload();
  await expect(empPage.getByText("Morning", { exact: true })).toBeVisible();
  await expect(empPage.getByText("· v2")).toBeVisible();

  await ownerCtx.close();
  await mgrCtx.close();
  await empCtx.close();
});
