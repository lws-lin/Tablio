import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  use: { channel: "chrome", baseURL: "http://localhost:5173" },
  webServer: {
    command: "pnpm -C ../.. dev",
    url: "http://localhost:5173/api/health",
    reuseExistingServer: true,
  },
});
