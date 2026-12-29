import { createApp } from "./app";
import { databaseUrl } from "./environment";
import { openDatabase } from "./persistence/database";

const db = databaseUrl ? openDatabase(databaseUrl) : undefined;
const app = createApp(undefined, undefined, db);
if (db)
  app.addHook("onClose", async () => {
    await db.$client.end();
  });
const url = await app
  .listen({
    host: process.env.HOST ?? "127.0.0.1",
    port: Number(process.env.PORT ?? 3001),
  })
  .catch(async (error) => {
    await db?.$client.end();
    throw error;
  });
console.log("Tablio API", url, db ? "正式对局" : "六人体验房");
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(
    signal,
    () =>
      void app.close().catch(() => {
        console.error("停服检查点写入失败，下次将使用最近的成功检查点");
        process.exitCode = 1;
      }),
  );
