import { expect, test } from "@playwright/test";

import { adminPassword, authedTest } from "./auth";

// Everything outside the last block runs without a database, Wazuh, GLPI, Jira or an LLM.

test.describe("unauthenticated access", () => {
  for (const path of ["/", "/soc", "/assets", "/inventory", "/admin/settings"]) {
    test(`redirects ${path} to the login page`, async ({ page }) => {
      await page.goto(path);
      const url = new URL(page.url());
      expect(url.pathname).toBe("/login");
      expect(url.searchParams.get("redirect")).toBe(path === "/" ? null : path);
    });
  }

  for (const path of [
    "/api/soc/flow",
    "/api/assets",
    "/api/admin/users",
    "/api/inventory",
    "/api/scenarios",
    "/api/catalog",
  ]) {
    test(`answers 401 for ${path}`, async ({ request }) => {
      const response = await request.get(path);
      expect(response.status()).toBe(401);
      await expect(response.json()).resolves.toMatchObject({ errors: [{ code: "UNAUTHENTICATED" }] });
    });
  }

  test("answers 401 for a mutation", async ({ request }) => {
    const response = await request.post("/api/inventory", { data: {} });
    expect(response.status()).toBe(401);
  });

  test("rejects a cross-origin mutation", async ({ request }) => {
    const response = await request.post("/api/auth/login", {
      headers: { Origin: "https://evil.example" },
      data: { username: "x", password: "y" },
    });
    expect(response.status()).toBe(403);
  });
});

test("reports liveness without authentication", async ({ request }) => {
  const response = await request.get("/api/health/live");
  expect(response.status()).toBe(200);
  await expect(response.json()).resolves.toMatchObject({ data: { status: "ok" }, errors: [] });
});

test.describe("login page", () => {
  test("renders the credential fields", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator('input[name="username"]')).toBeVisible();
    await expect(page.locator('input[name="password"]')).toHaveAttribute("type", "password");
    await expect(page.getByRole("button", { name: "Đăng nhập" })).toBeVisible();
  });

  test("ignores an off-site redirect target after sign-in", async ({ page, baseURL }) => {
    const offSite: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).hostname === "evil.com") offSite.push(request.url());
    });
    // The login response is stubbed so no database is needed to exercise the redirect.
    await page.route("**/api/auth/login", (route) => route.fulfill({ json: { data: {}, errors: [] } }));
    await page.goto("/login?redirect=//evil.com");
    await page.waitForLoadState("networkidle"); // The form must be hydrated before submitting.
    await page.locator('input[name="username"]').fill("someone");
    await page.locator('input[name="password"]').fill("not-a-real-password");
    const home = page.waitForRequest((request) => request.isNavigationRequest());
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    expect((await home).url()).toBe(`${baseURL}/`);
    expect(offSite).toEqual([]);
  });
});

authedTest.describe("signed-in navigation", () => {
  authedTest.skip(!adminPassword, "Set E2E_ADMIN_PASSWORD to run against a seeded database.");

  const pages = [
    ["/soc", "Vigil Command Center"],
    ["/assets", "IT Assets"],
    ["/organization", "Organization"],
    ["/tickets", "Tickets"],
    ["/inventory", "Inventory"],
    ["/admin/settings", "Settings"],
  ] as const;

  for (const [path, heading] of pages) {
    authedTest(`renders ${path}`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      expect(new URL(page.url()).pathname).toBe(path);
      await expect(
        page.getByRole("heading", { name: heading, exact: true }),
      ).toBeVisible();
    });
  }
});
