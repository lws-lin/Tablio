import { existsSync } from "node:fs";

// Both src/ and the bundled dist/ entry point sit three levels below the root.
const envFile = new URL("../../../.env", import.meta.url);
if (process.env.DATABASE_URL === undefined && existsSync(envFile)) {
  process.loadEnvFile(envFile);
}
export const databaseUrl = process.env.DATABASE_URL;
