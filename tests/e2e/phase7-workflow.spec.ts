import { expect, test } from "@playwright/test";

const PASSWORD = "TestPassword123!";

test("Phase 7 E2E: mobile portal & leave request -> manager approval with coverage -> cancel & restore balance", async ({
  browser,
}) => {
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const ownerEmail = `p7-owner-${runId}@e2e.invalid`;
  const empEmail = `p7-emp-${runId}@e2e.invalid`;

  const ownerCtx = await browser.newContext();
  const ownerPage = await ownerCtx.newPage();

  await ownerPage.goto("/sign-up");
  await ownerPage.getByLabel("Full name").fill("Owner P7");
  await ownerPage.getByLabel("Email").fill(ownerEmail);
  await ownerPage.getByRole("button", { name: "Create account" }).waitFor();
  await ownerPage.getByLabel(/Password/).fill(PASSWORD);
  await ownerPage.getByRole("button", { name: "Create account" }).click();
  await ownerPage.waitForURL("**/onboarding");

  await ownerPage.getByLabel("Business name").fill(`P7 Bistro ${runId}`);
  await ownerPage
    .getByLabel("What kind of business is this?")
    .selectOption("HOSPITALITY");
  await ownerPage.getByRole("button", { name: "Create business" }).click();
  await ownerPage.waitForURL("**/workplaces");

  await ownerPage.request.patch("/api/v1/organizations/capabilities", {
    data: {
      capabilities: [
        { key: "employee_portal", enabled: true },
        { key: "leave", enabled: true },
        { key: "shifts", enabled: true },
      ],
    },
  });

  const wp = (
    (await (
      await ownerPage.request.post("/api/v1/workplaces", {
        data: {
          code: "MAIN",
          name: "Main Cafe",
          type: "RETAIL_BRANCH",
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

  const lt = (
    (await (
      await ownerPage.request.post("/api/v1/leave/types", {
        data: {
          code: "CL",
          name: "Casual Leave",
          isPaid: true,
          allowHalfDay: true,
          annualGrantDays: 10,
          monthlyAccrualDays: 1,
          maxCarryoverDays: 5,
        },
      })
    ).json()) as { leaveType: { id: string } }
  ).leaveType;

  const emp = (
    (await (
      await ownerPage.request.post("/api/v1/employees", {
        data: {
          employeeCode: "E-7",
          fullName: "Neha P7",
          email: empEmail,
          employmentType: "FULL_TIME",
          primaryWorkplaceId: wp.id,
          joinDate: "2026-01-01",
        },
      })
    ).json()) as { employee: { id: string } }
  ).employee;

  // Grant 5 days opening balance
  await ownerPage.request.post("/api/v1/leave/balances", {
    data: {
      employeeId: emp.id,
      leaveTypeId: lt.id,
      entryType: "OPENING",
      days: 5,
      note: "E2E opening balance",
    },
  });

  const invPath = (
    (await (
      await ownerPage.request.post("/api/v1/invites", {
        data: {
          email: empEmail,
          role: "EMPLOYEE",
          workplaceId: wp.id,
          employeeId: emp.id,
        },
      })
    ).json()) as { acceptPath: string }
  ).acceptPath;

  // Phone-sized employee context
  const empCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const empPage = await empCtx.newPage();

  await empPage.goto("/sign-up");
  await empPage.getByLabel("Full name").fill("Neha P7");
  await empPage.getByLabel("Email").fill(empEmail);
  await empPage.getByLabel(/Password/).fill(PASSWORD);
  await empPage.getByRole("button", { name: "Create account" }).click();
  await empPage.waitForURL("**/onboarding");

  await empPage.goto(invPath);
  await empPage.getByRole("button", { name: "Accept invitation" }).click();
  await empPage.waitForURL("**/employees");

  // Open unified mobile Portal
  await empPage.goto("/portal");
  await expect(empPage.getByText("Hi, Neha")).toBeVisible();
  await expect(empPage.getByText("5 days").first()).toBeVisible();
  await expect(empPage.getByRole("link", { name: "Request leave" })).toBeVisible();

  // Request a half-day afternoon leave
  await empPage.goto("/leave");
  await empPage.getByLabel("Duration").selectOption("SECOND_HALF");
  await empPage.getByLabel("Reason for your manager").fill("Dental visit");
  await expect(empPage.getByText("Will use: 0.5 day")).toBeVisible();
  await empPage.getByRole("button", { name: "Submit leave request" }).click();
  await expect(
    empPage.getByText("Leave request submitted and sent to your manager."),
  ).toBeVisible();

  // Owner reviews & approves in Approvals tab
  await ownerPage.goto("/leave");
  await ownerPage.getByRole("button", { name: /Approvals/ }).click();
  await expect(ownerPage.getByText("Neha P7").first()).toBeVisible();
  await expect(ownerPage.getByText("Branch coverage (Main Cafe)").first()).toBeVisible();
  await ownerPage.getByRole("button", { name: "Approve" }).first().click();
  await expect(
    ownerPage.getByText("Leave approved and balance updated."),
  ).toBeVisible();

  // Employee checks balance updated to 4.5 days
  await empPage.goto("/leave");
  await expect(empPage.getByText("4.5 days").first()).toBeVisible();

  // Owner cancels & restores balance to 5 days
  await ownerPage.goto("/leave");
  await ownerPage.getByRole("button", { name: /Approvals/ }).click();
  await ownerPage
    .getByRole("button", { name: "Cancel & restore balance" })
    .first()
    .click();
  await expect(
    ownerPage.getByText("Leave cancelled and balance restored once."),
  ).toBeVisible();

  await empPage.goto("/leave");
  await expect(empPage.getByText("5 days").first()).toBeVisible();

  await ownerCtx.close();
  await empCtx.close();
});
