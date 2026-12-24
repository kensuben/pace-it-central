import { test as base } from "@playwright/test";

/**
 * Authenticated tests need a migrated and seeded database. Set E2E_ADMIN_PASSWORD to the
 * INITIAL_ADMIN_PASSWORD used by the seed (and JWT_SECRET for the dev server) to enable them.
 */
export const adminPassword = process.env.E2E_ADMIN_PASSWORD;
const adminUsername = process.env.E2E_ADMIN_USERNAME || "admin";

type StorageState = Awaited<ReturnType<import("@playwright/test").APIRequestContext["storageState"]>>;

/** Signs in once per worker so the login rate limit is never reached. */
export const authedTest = base.extend<object, { adminState: StorageState }>({
  adminState: [
    async ({ playwright }, provide, workerInfo) => {
      const context = await playwright.request.newContext({ baseURL: workerInfo.project.use.baseURL });
      const response = await context.post("/api/auth/login", {
        data: { username: adminUsername, password: adminPassword },
      });
      if (!response.ok()) throw new Error(`E2E sign-in failed with HTTP ${response.status()}.`);
      await provide(await context.storageState());
      await context.dispose();
    },
    { scope: "worker" },
  ],
  storageState: async ({ adminState }, provide) => provide(adminState),
});
