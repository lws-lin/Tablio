import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { createApp } from "./src/app";
import { openDatabase, migrateDatabase } from "./src/persistence/database";

if (!process.env.TEST_DATABASE_URL) throw Error("请指定 TEST_DATABASE_URL");
const schema = "browser_" + randomUUID().replaceAll("-", "");
const db = openDatabase(process.env.TEST_DATABASE_URL, schema);
const app = createApp(undefined, undefined, db);
await db.execute(sql`create schema ${sql.identifier(schema)}`);
try {
  await migrateDatabase(db, schema);
  await app.listen({ host: "127.0.0.1", port: 3274 });
  await new Promise<void>((resolve) => {
    process.once("SIGTERM", () => resolve());
    process.once("SIGINT", () => resolve());
  });
} finally {
  await app.close();
  await db.execute(
    sql`drop schema if exists ${sql.identifier(schema)} cascade`,
  );
  await db.$client.end();
}
