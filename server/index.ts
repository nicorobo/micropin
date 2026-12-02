import { join } from "node:path";
import { MAX_IMAGE_BYTES } from "../shared/api";
import { createApp } from "./app";
import { openDatabase } from "./db";
import { S3Storage, s3Options } from "./deployment/s3";
import { createImportService } from "./imports";
import { createPinRoutes, LocalStorage } from "./media";
import { validateImage } from "./media/image";
import { createPinMedia } from "./media/service";
import { PinStore } from "./media/store";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

const dataDir = process.env.DATA_DIR || "./data";
const driver = process.env.STORAGE_DRIVER || "local";
if (driver !== "local" && driver !== "s3") {
  throw new Error("STORAGE_DRIVER must be local or s3.");
}
const storage =
  driver === "s3"
    ? new S3Storage(s3Options(process.env))
    : new LocalStorage(join(dataDir, "images"));
const db = openDatabase(join(dataDir, "micropin.sqlite"));
const imports = createImportService({ validateImage });
const store = new PinStore(db);
const media = createPinMedia({
  store,
  storage,
  resolveImport: imports.resolve,
});

const app = createApp({
  port,
  publicOrigin: process.env.PUBLIC_ORIGIN,
  dev: process.env.NODE_ENV !== "production",
  pinRoutes: createPinRoutes({ store, media }),
  importRoutes: imports.routes,
});

function recover() {
  return media.recover().catch(() => {
    console.warn("Some image storage cleanup is pending. Micropin will retry.");
  });
}
void recover();
const janitor = setInterval(recover, 30_000);

const server = Bun.serve({
  fetch: app.fetch,
  hostname: process.env.HOST ?? "127.0.0.1",
  port,
  maxRequestBodySize: MAX_IMAGE_BYTES + 64 * 1024,
  idleTimeout: 60,
});

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(janitor);
  await server.stop();
  await recover();
  db.close();
}

process.once("SIGTERM", stop);
process.once("SIGINT", stop);
console.log(`Micropin listening on ${server.url}`);
