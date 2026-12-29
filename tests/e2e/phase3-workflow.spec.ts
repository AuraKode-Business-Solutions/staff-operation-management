import { expect, test } from "@playwright/test";

const PASSWORD = "TestPassword123!";

test("Phase 3 workplaces, template preview/confirm, policy edit preservation, and capability enforcement", async ({
  page,
}) => {
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const email = `p3-owner-${runId}@e2e.invalid`;

  // 1. Sign up and create OFFICE business
  await page.goto("/sign-up");
  await page.getByLabel("Full name").fill("Phase 3 Owner");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/Password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding");

  await page.getByLabel("Business name").fill(`P3 Office ${runId}`);
  await page.getByLabel("What kind of business is this?").selectOption("OFFICE");
  await page.locator("summary", { hasText: /Advanced settings/ }).click();
  await page.getByLabel("Short web address (slug)").fill(`p3-office-${runId}`);
  await page.getByRole("button", { name: "Create business" }).click();
  await page.waitForURL("**/workplaces");

  // 2. Confirm field_sales disabled blocks creating FIELD_TERRITORY
  await page.getByLabel("Location name").fill("Blocked Territory");
  await page.getByLabel("Type of location").selectOption("FIELD_TERRITORY");
  await page.getByRole("button", { name: "Save location" }).click();
  await expect(
    page.getByText(/The "field_sales" module is disabled/i),
  ).toBeVisible();

  // Create valid office location with default 50 m radius + coordinates
  await page.getByLabel("Location name").fill("Head Office");
  await page.getByLabel("Type of location").selectOption("OFFICE");
  await page.locator("summary", { hasText: /Advanced settings/ }).click();
  await page.getByLabel("Location code").fill("HQ-01");
  await page.getByLabel("Latitude (optional)").fill("12.9716");
  await page.getByLabel("Longitude (optional)").fill("77.5946");
  await page.getByRole("button", { name: "Save location" }).click();
  await expect(page.getByText("Head Office").first()).toBeVisible();
  await expect(page.getByText("50 m").first()).toBeVisible();

  // 3. Preview & explicitly confirm switching template to FIELD_SALES_SERVICES
  await page.goto("/templates");
  await page.getByRole("button", { name: /Preview Field Sales/ }).click();
  await expect(
    page.getByText(/Preview changes: OFFICE → Field Sales/),
  ).toBeVisible();
  const applyBtn = page.getByRole("button", {
    name: "Confirm & Apply Template",
  });
  await expect(applyBtn).toBeDisabled();
  await page.getByLabel(/I confirm overwriting/).check();
  await expect(applyBtn).toBeEnabled();
  await applyBtn.click();
  await expect(
    page.getByText(/Applied template FIELD_SALES_SERVICES/),
  ).toBeVisible();

  // 4. Now that field_sales is enabled, creating FIELD_TERRITORY succeeds
  await page.goto("/workplaces");
  await page.getByRole("button", { name: "+ Add location" }).click();
  await page.getByLabel("Location name").fill("South Territory");
  await page.getByLabel("Type of location").selectOption("FIELD_TERRITORY");
  await page.getByRole("button", { name: "Save location" }).click();
  await expect(page.getByText("South Territory").first()).toBeVisible();

  // 5. Attendance Rules: edit published rule -> change late allowance ONLY -> verify lunch & clock-in preserved!
  await page.goto("/policies");
  await page.getByRole("button", { name: "Edit rules" }).click();
  await expect(page.getByText(/What changes when you publish/)).toBeVisible();

  // Change ONLY late allowance from 20 -> 12
  await page.getByLabel("Policy name").fill("2027 Late Update");
  await page.getByLabel("Effective from").fill("2027-01-01");
  await page.getByLabel("Grace period minutes").fill("12");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();

  // Publish draft (supersedePrior is pre-enabled when editing an open-ended rule? No, check explicit checkbox!)
  await page.getByLabel(/Replace earlier ongoing rule/).check();
  await page.getByRole("button", { name: "Publish" }).first().click();
  await expect(page.getByText(/Rule published/)).toBeVisible();

  // Preview on 2027-01-15: late allowance = 12, lunch = Fixed lunch deduction, clock-in methods preserved!
  await page.getByLabel("Preview date").fill("2027-01-15");
  await page.getByRole("button", { name: "Check rules" }).click();
  await expect(
    page.getByRole("cell", { name: "Late arrival allowance (min)" }),
  ).toBeVisible();
  await expect(page.getByText(/2027 Late Update \(v3\)/).first()).toBeVisible();
  await expect(page.getByText("Fixed lunch deduction").first()).toBeVisible();
  await expect(page.getByText(/Customer site visit/).first()).toBeVisible();
});
