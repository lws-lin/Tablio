import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

export function openDatabase(url: string, schema = "public") {
  if (!url || !/^[a-z][a-z0-9_]*$/.test(schema)) throw Error("数据库配置无效");
  const client = postgres(url, {
    max: 6,
    connect_timeout: 5,
    connection: { search_path: schema },
    onnotice: () => {},
  });
  return drizzle(client);
}
export type Database = ReturnType<typeof openDatabase>;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export async function migrateDatabase(db: Database, schema = "public") {
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../../drizzle/", import.meta.url)),
    migrationsSchema: schema,
    migrationsTable: "tablio_migrations",
  });
}
