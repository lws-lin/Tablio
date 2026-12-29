import { openDatabase, migrateDatabase } from "./database";
import { databaseUrl } from "../environment";

if (!databaseUrl) throw Error("请先设置 DATABASE_URL");
const db = openDatabase(databaseUrl);
try {
  await migrateDatabase(db);
  console.log("Tablio 数据库迁移完成");
} catch (error) {
  // Do not print the connection URL or query parameters.
  console.error(
    "数据库迁移失败，请检查连接、权限和迁移记录",
    (error as { code?: string }).code ?? "",
  );
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
