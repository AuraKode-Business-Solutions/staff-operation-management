import { expect, test } from "@playwright/test";

const PASSWORD = "TestPassword123!";

test("Phase 2 full vertical workflow and scope enforcement via UI, API, and direct URLs", async ({
  browser,
}) => {
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const ownerEmail = `owner-${runId}@e2e.invalid`;
  const managerEmail = `mgr-${runId}@e2e.invalid`;
  const employeeEmail = `emp-${runId}@e2e.invalid`;

  // --- 1. Owner signs up, creates Org 1, adds two branches ---
  const ownerCtx = await browser.newContext();
  const ownerPage = await ownerCtx.newPage();

  await ownerPage.goto("/sign-up");
  await ownerPage.getByLabel("Full name").fill("Owner E2E");
  await ownerPage.getByLabel("Email").fill(ownerEmail);
  await ownerPage.getByLabel(/Password/).fill(PASSWORD);
  await ownerPage.getByRole("button", { name: "Create account" }).click();
  await ownerPage.waitForURL("**/onboarding");

  await ownerPage.getByLabel("Business name").fill(`E2E Retail ${runId}`);
  await ownerPage.getByLabel("What kind of business is this?").selectOption("RETAIL");
  await ownerPage.getByText(/Advanced settings/).click();
  await ownerPage.getByLabel("Short web address (slug)").fill(`e2e-retail-${runId}`);
  await ownerPage.getByRole("button", { name: "Create business" }).click();
  await ownerPage.waitForURL("**/workplaces");

  // Add Branch A and Branch B on /settings (verifying both paths work)
  await ownerPage.goto("/settings");
  await ownerPage.getByLabel("Branch code").fill("BR-A");
  await ownerPage.getByLabel("Branch name").fill("Branch Alpha");
  await ownerPage.getByRole("button", { name: "Add branch" }).click();
  await expect(ownerPage.getByText("Branch Alpha")).toBeVisible();

  await ownerPage.getByLabel("Branch code").fill("BR-B");
  await ownerPage.getByLabel("Branch name").fill("Branch Beta");
  await ownerPage.getByRole("button", { name: "Add branch" }).click();
  await expect(ownerPage.getByText("Branch Beta")).toBeVisible();

  const wpRes = await ownerPage.request.get("/api/v1/workplaces");
  expect(wpRes.status()).toBe(200);
  const wpJson = (await wpRes.json()) as {
    workplaces: Array<{ id: string; code: string; name: string }>;
  };
  const branchA = wpJson.workplaces.find((w) => w.code === "BR-A")!;
  const branchB = wpJson.workplaces.find((w) => w.code === "BR-B")!;
  expect(branchA).toBeDefined();
  expect(branchB).toBeDefined();

  // --- 2. Owner adds staff in both branches and creates scoped invites ---
  const empARes = await ownerPage.request.post("/api/v1/employees", {
    data: {
      employeeCode: "EA-01",
      fullName: "Alpha Associate",
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchA.id,
      joinDate: "2026-12-01",
    },
  });
  expect(empARes.status()).toBe(201);
  const empA = ((await empARes.json()) as { employee: { id: string } }).employee;

  const empBRes = await ownerPage.request.post("/api/v1/employees", {
    data: {
      employeeCode: "EB-01",
      fullName: "Beta Associate",
      email: employeeEmail,
      employmentType: "FULL_TIME",
      primaryWorkplaceId: branchB.id,
      joinDate: "2026-12-01",
    },
  });
  expect(empBRes.status()).toBe(201);
  const empB = ((await empBRes.json()) as { employee: { id: string } }).employee;

  await ownerPage.goto("/employees");
  await expect(
    ownerPage.getByRole("link", { name: "Alpha Associate" }),
  ).toBeVisible();
  await expect(
    ownerPage.getByRole("link", { name: "Beta Associate" }),
  ).toBeVisible();

  // Invite Manager scoped to Branch A via UI
  await ownerPage.goto("/invites");
  await ownerPage.getByLabel("Email address").fill(managerEmail);
  await ownerPage.getByLabel("What should they be able to access?").selectOption("MANAGER");
  await ownerPage.getByLabel("Assigned location").selectOption(branchA.id);
  await ownerPage.getByRole("button", { name: "Create invite link" }).click();
  const mgrInviteLink = (
    await ownerPage.locator("code").first().innerText()
  ).trim();
  expect(mgrInviteLink).toContain("/invites/accept?token=");

  // Invite Employee linked to Branch B profile
  const empInviteRes = await ownerPage.request.post("/api/v1/invites", {
    data: {
      email: employeeEmail,
      role: "EMPLOYEE",
      workplaceId: branchB.id,
      employeeId: empB.id,
    },
  });
  expect(empInviteRes.status()).toBe(201);
  const empInviteJson = (await empInviteRes.json()) as { acceptPath: string };

  // Regression check: signed-in wrong email (owner) gets account-switch actions
  const wrongUserPage = await ownerCtx.newPage();
  await wrongUserPage.goto(mgrInviteLink);
  await expect(wrongUserPage.getByText(ownerEmail)).toBeVisible();
  await wrongUserPage.getByRole("button", { name: "Accept invitation" }).click();
  await expect(
    wrongUserPage.getByText(
      "Sign in with the email address that received this invitation.",
    ),
  ).toBeVisible();
  await expect(
    wrongUserPage.getByRole("button", { name: "Sign out & sign in" }),
  ).toBeVisible();
  await expect(
    wrongUserPage.getByRole("button", { name: "Sign out & create account" }),
  ).toBeVisible();
  await wrongUserPage.close();

  // --- 3. Manager signs up, accepts invite, sees ONLY Branch A ---
  const mgrCtx = await browser.newContext();
  const mgrPage = await mgrCtx.newPage();

  // Unauthenticated visitor sees Sign in / Create account immediately
  await mgrPage.goto(mgrInviteLink);
  await expect(mgrPage.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(
    mgrPage.getByRole("link", { name: "Create account" }),
  ).toBeVisible();

  await mgrPage.goto(
    `/sign-up?email=${encodeURIComponent(managerEmail)}&next=${encodeURIComponent(new URL(mgrInviteLink).pathname + new URL(mgrInviteLink).search)}`,
  );
  await mgrPage.getByLabel("Full name").fill("Alpha Manager");
  await mgrPage.getByLabel(/Password/).fill(PASSWORD);
  await mgrPage.getByRole("button", { name: "Create account" }).click();
  await mgrPage.waitForURL("**/invites/accept?token=*");
  await mgrPage.getByRole("button", { name: "Accept invitation" }).click();
  await mgrPage.waitForURL("**/employees");

  await expect(
    mgrPage.getByRole("link", { name: "Alpha Associate" }),
  ).toBeVisible();
  await expect(mgrPage.getByText("Beta Associate")).not.toBeVisible();

  // Direct API & URL scope checks for Manager against Branch B employee
  const mgrDirectApi = await mgrPage.request.get(`/api/v1/employees/${empB.id}`);
  expect(mgrDirectApi.status()).toBe(404);
  const mgrDirectPage = await mgrPage.goto(`/employees/${empB.id}`);
  expect(mgrDirectPage?.status()).toBe(404);
  const mgrExport = await mgrPage.request.get("/api/v1/employees/export");
  expect(mgrExport.status()).toBe(200);
  const mgrCsv = await mgrExport.text();
  expect(mgrCsv).toContain("Alpha Associate");
  expect(mgrCsv).not.toContain("Beta Associate");

  // --- 4. Employee signs up, accepts invite, sees ONLY self ---
  const empCtx = await browser.newContext();
  const empPage = await empCtx.newPage();

  await empPage.goto(
    `/sign-up?email=${encodeURIComponent(employeeEmail)}&next=${encodeURIComponent(empInviteJson.acceptPath)}`,
  );
  await empPage.getByLabel("Full name").fill("Beta Associate");
  await empPage.getByLabel(/Password/).fill(PASSWORD);
  await empPage.getByRole("button", { name: "Create account" }).click();
  await empPage.waitForURL("**/invites/accept?token=*");
  await empPage.getByRole("button", { name: "Accept invitation" }).click();
  await empPage.waitForURL("**/employees");

  await expect(
    empPage.getByRole("link", { name: "Beta Associate" }),
  ).toBeVisible();
  await expect(empPage.getByText("Alpha Associate")).not.toBeVisible();

  const empOtherApi = await empPage.request.get(`/api/v1/employees/${empA.id}`);
  expect(empOtherApi.status()).toBe(404);
  const empOtherPage = await empPage.goto(`/employees/${empA.id}`);
  expect(empOtherPage?.status()).toBe(404);
  const empAdminApi = await empPage.request.get("/api/v1/invites");
  expect(empAdminApi.status()).toBe(403);

  // --- 5. CSV import preview & commit, deactivation, and audit log ---
  await ownerPage.goto("/employees/import");
  await ownerPage
    .getByLabel("CSV content")
    .fill(
      [
        "employee_code,full_name,email,employment_type,workplace_code,join_date",
        `ECSV-1,Valid CSV Staff,csv-${runId}@e2e.invalid,FULL_TIME,BR-A,2026-12-01`,
        "EA-01,Duplicate Staff,,FULL_TIME,BR-A,2026-12-01",
      ].join("\n"),
    );
  await ownerPage.getByRole("button", { name: "Preview CSV" }).click();
  await expect(ownerPage.getByText("Valid: 1")).toBeVisible();
  await expect(ownerPage.getByText("Errors: 1")).toBeVisible();
  await ownerPage.getByRole("button", { name: /Import 1 valid row/ }).click();
  await expect(ownerPage.getByText(/Imported 1 employee/)).toBeVisible();

  // Deactivate Employee B and verify they immediately lose access
  await ownerPage.goto(`/employees/${empB.id}`);
  await ownerPage.getByLabel("Deactivation reason").fill("Left company");
  await ownerPage.getByRole("button", { name: "Deactivate staff" }).click();
  await expect(ownerPage.getByText("INACTIVE", { exact: true })).toBeVisible();

  const revokedEmpApi = await empPage.request.get("/api/v1/employees");
  expect(revokedEmpApi.status()).toBe(403);

  // Check Audit Log renders key events
  await ownerPage.goto("/audit");
  await expect(ownerPage.getByText("employee.deactivated")).toBeVisible();
  await expect(ownerPage.getByText("employee.csv_imported")).toBeVisible();

  // --- 6. Owner creates Org 2 and switches — loses access to Org 1 records ---
  await ownerPage.goto("/onboarding");
  await ownerPage.getByLabel("Business name").fill(`E2E Office ${runId}`);
  await ownerPage.getByText(/Advanced settings/).click();
  await ownerPage.getByLabel("Short web address (slug)").fill(`e2e-office-${runId}`);
  await ownerPage.getByRole("button", { name: "Create business" }).click();
  await ownerPage.waitForURL("**/workplaces");

  // Direct API & URL to Org 1's employee MUST return 404 while active org is Org 2
  const crossOrgApi = await ownerPage.request.get(`/api/v1/employees/${empA.id}`);
  expect(crossOrgApi.status()).toBe(404);
  const crossOrgPage = await ownerPage.goto(`/employees/${empA.id}`);
  expect(crossOrgPage?.status()).toBe(404);

  await ownerCtx.close();
  await mgrCtx.close();
  await empCtx.close();
});
