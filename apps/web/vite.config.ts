import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { networkInterfaces } from "node:os";
import { readFileSync } from "node:fs";
const { TABLIO_HTTPS_KEY: key, TABLIO_HTTPS_CERT: cert } = process.env;
if (!!key !== !!cert)
  throw new Error("请同时指定 TABLIO_HTTPS_KEY 和 TABLIO_HTTPS_CERT");
const https =
  key && cert
    ? { key: readFileSync(key), cert: readFileSync(cert) }
    : undefined;
const target = "http://127.0.0.1:" + (process.env.TABLIO_API_PORT || "3001");
const proxy = { "/api": target, "/socket.io": { target, ws: true } };
const lan = process.env.TABLIO_LAN === "1";
const addresses = Object.values(networkInterfaces())
  .flat()
  .filter(
    (a) =>
      a &&
      !a.internal &&
      a.family === "IPv4" &&
      /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address),
  );
export default defineConfig({
  plugins: [react()],
  define: {
    "import.meta.env.TABLIO_LAN_IP": JSON.stringify(
      lan && addresses.length === 1 ? addresses[0]?.address : "",
    ),
  },
  server: { proxy, https },
  preview: { proxy, https },
});
