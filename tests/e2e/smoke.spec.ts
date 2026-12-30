import { expect, test } from "@playwright/test";

test("foundation status page renders and health endpoints respond", async ({
  page,
  request,
}) => {
  const healthRes = await request.get("/api/v1/health");
  expect(healthRes.status()).toBe(200);
  const healthBody = (await healthRes.json()) as {
    status: string;
    service: string;
    phase: number;
  };
  expect(healthBody.status).toBe("ok");
  expect(healthBody.service).toBe("web");
  expect(healthBody.phase).toBe(1);

  const readyRes = await request.get("/api/v1/ready");
  expect([200, 503]).toContain(readyRes.status());

  await page.goto("/");
  await expect(
    page.getByRole("heading", {
      name: "Simple schedules, attendance, leave, and kiosks for your team.",
    }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();

  await page.getByText("System status & troubleshooting details").click();
  await expect(page.getByText("Database", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Background jobs", { exact: true }),
  ).toBeVisible();
});
