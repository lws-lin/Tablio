import { defineConfig } from "@playwright/test";
const formal = process.env.TABLIO_TEST_FORMAL === "1";
const apiPort = formal ? "3274" : "3273";
const webPort = formal ? "5274" : "5273";
const baseURL = "http://127.0.0.1:" + webPort;
const formalOnly = [
  "**/formal.e2e.ts",
  "**/voice.e2e.ts",
  "**/table.e2e.ts",
  "**/crowd.e2e.ts",
  "**/twelve.e2e.ts",
];
export default defineConfig({
  testDir: "./e2e",
  testMatch: formal ? [...formalOnly, "**/lobby.e2e.ts"] : "**/*.e2e.ts",
  testIgnore: formal ? [] : formalOnly,
  use: {
    channel: "chrome",
    baseURL,
    launchOptions: {
      args: ["--use-fake-device-for-media-stream", "--mute-audio"],
    },
  },
  // Never reuse the developer's live rooms or application database.
  webServer: [
    {
      command: formal
        ? "pnpm -C ../server exec tsx e2e.ts"
        : "pnpm -C ../server exec tsx src/index.ts",
      env: { DATABASE_URL: "", PORT: apiPort, HOST: "127.0.0.1" },
      url: "http://127.0.0.1:" + apiPort + "/api/health",
      gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    },
    {
      command:
        "pnpm exec vite --host 127.0.0.1 --port " + webPort + " --strictPort",
      env: { TABLIO_API_PORT: apiPort },
      url: baseURL,
    },
  ],
});
