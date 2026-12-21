import { defineConfig } from "@playwright/test";

/** Needs seeded data and both servers: see "Browser tests" in the README. */
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: "http://localhost:3000" },
});
