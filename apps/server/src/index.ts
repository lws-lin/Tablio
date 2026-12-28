import { createApp } from "./app";
const app = createApp();
const url = await app.listen({
  host: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 3001),
});
console.log("Tablio API", url);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => void app.close());
