import { MAX_IMAGE_BYTES } from "../shared/api";
import { createApp } from "./app";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}
const app = createApp({
  port,
  publicOrigin: process.env.PUBLIC_ORIGIN,
  dev: process.env.NODE_ENV !== "production",
});

const server = Bun.serve({
  fetch: app.fetch,
  hostname: process.env.HOST ?? "127.0.0.1",
  port,
  maxRequestBodySize: MAX_IMAGE_BYTES + 64 * 1024,
  idleTimeout: 60,
});
console.log(`Micropin listening on ${server.url}`);
