import { expect, test } from "@playwright/test";

const PASSWORD = "TestPassword123!";

test("Phase 3 workplaces, template preview/confirm, policies, and capability enforcement", async ({
  page,
}) => {
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const email = `p3-owner-${runId}@e2e.invalid`;

  // 1. Sign up and create OFFICE org
  await page.goto("/sign-up");
  await page.getByLabel("Full name").fill("Phase 3 Owner");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/Password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding");

  await page.getByLabel("Organization name").fill(`P3 Office ${runId}`);
  await page.getByLabel("Slug").fill(`p3-office-${runId}`);
  await page.getByLabel("Starter template").selectOption("OFFICE");
  await page.getByRole("button", { name: "Create organization" }).click();
  await page.waitForURL("**/settings");

  // 2. On /workplaces, confirm field_sales disabled blocks creating FIELD_TERRITORY
  await page.goto("/workplaces");
  await page.getByLabel("Site code").fill("TERR-BAD");
  await page.getByLabel("Site name").fill("Blocked Territory");
  await page.getByLabel("Site type").selectOption("FIELD_TERRITORY");
  await page.getByRole("button", { name: "Add workplace" }).click();
  await expect(
    page.getByText(/The "field_sales" module is disabled/i),
  ).toBeVisible();

  // Create valid office workplace with default 50 m radius + coordinates
  await page.getByLabel("Site code").fill("HQ-01");
  await page.getByLabel("Site name").fill("Head Office");
  await page.getByLabel("Site type").selectOption("OFFICE");
  await page.getByLabel("Latitude").fill("12.9716");
  await page.getByLabel("Longitude").fill("77.5946");
  await page.getByRole("button", { name: "Add workplace" }).click();
  await expect(page.getByText("Head Office")).toBeVisible();
  await expect(page.getByText("50 m", { exact: true })).toBeVisible();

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
  await page.getByLabel("Site code").fill("TERR-01");
  await page.getByLabel("Site name").fill("South Territory");
  await page.getByLabel("Site type").selectOption("FIELD_TERRITORY");
  await page.getByRole("button", { name: "Add workplace" }).click();
  await expect(page.getByText("South Territory")).toBeVisible();

  // 5. Policies: resolve preview, create draft, test overlap rejection, publish future-dated version
  await page.goto("/policies");
  await page.getByRole("button", { name: "Resolve policy" }).click();
  await expect(
    page.getByRole("cell", { name: "gracePeriodMinutes", exact: true }),
  ).toBeVisible();

  // Publish future-dated org policy superseding template default
  await page.getByLabel("Policy name").fill("2027 Tight Grace");
  await page.getByLabel("Effective from").fill("2027-01-01");
  await page.getByLabel("Grace period minutes").fill("5");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("2027 Tight Grace")).toBeVisible();

  // Without supersedePrior checked, publishing conflicts with open-ended template policy
  await page.getByRole("button", { name: "Publish" }).first().click();
  await expect(page.getByText(/Publishing conflicts with/i)).toBeVisible();

  // With supersedePrior checked, publishing succeeds cleanly
  await page.getByLabel(/Supersede earlier open-ended/).check();
  await page.getByRole("button", { name: "Publish" }).first().click();
  await expect(page.getByText("Policy version published.")).toBeVisible();

  // Preview on 2027-01-15 shows 5 min from 2027 Tight Grace
  await page.getByLabel("Preview date").fill("2027-01-15");
  await page.getByRole("button", { name: "Resolve policy" }).click();
  await expect(page.getByText(/2027 Tight Grace \(v3\)/)).toBeVisible();
});
