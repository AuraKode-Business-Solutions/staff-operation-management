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
    page.getByRole("heading", { name: "Staff Operations Platform" }),
  ).toBeVisible();
  await expect(page.getByText("Phase 2", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "PostgreSQL Database" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Background Worker" }),
  ).toBeVisible();
});
