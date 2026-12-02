import assert from "node:assert/strict";
import { S3Client } from "bun";
import { S3Storage, s3Options } from "../server/deployment/s3";

const options = s3Options(process.env);
const storage = new S3Storage(options);
const client = new S3Client(options);
const key = `${crypto.randomUUID()}-320.avif`;
const bytes = new Uint8Array([4, 5, 6, 200]);

try {
  await storage.write(key, bytes, "image/avif");
  assert.deepEqual(
    new Uint8Array(await new Response(await storage.stream(key)).arrayBuffer()),
    bytes,
  );
  assert.equal((await client.stat(key)).type, "image/avif");
  await storage.remove(key);
  await storage.remove(key);
  await assert.rejects(() => storage.stream(key));
  console.log(
    "S3 write, streamed read, media type, repeated delete, and missing object verified",
  );
} finally {
  await storage.remove(key);
}
