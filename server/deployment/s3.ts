import { S3Client, type S3Options } from "bun";
import type { ImageStorage } from "../storage";

const STORAGE_KEY = /^[a-z0-9-]+(?:\.avif)?$/;

export class S3Storage implements ImageStorage {
  readonly #client: S3Client;

  constructor(options: S3Options) {
    this.#client = new S3Client(options);
  }

  #file(key: string) {
    if (!STORAGE_KEY.test(key)) throw new Error("Invalid image storage key.");
    return this.#client.file(key);
  }

  async write(key: string, bytes: Uint8Array<ArrayBuffer>, mime: string) {
    await this.#file(key).write(bytes, { type: mime });
  }

  async stream(key: string): Promise<ReadableStream<Uint8Array<ArrayBuffer>>> {
    const file = this.#file(key);
    const reader = file.stream().getReader();
    const first = await reader.read();
    return new ReadableStream({
      start(controller) {
        if (first.done) {
          controller.close();
        } else {
          controller.enqueue(first.value);
        }
      },
      async pull(controller) {
        const result = await reader.read();
        if (result.done) {
          controller.close();
        } else {
          controller.enqueue(result.value);
        }
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    });
  }

  async remove(key: string) {
    await this.#file(key).delete();
  }
}

export function s3Options(env: NodeJS.ProcessEnv): S3Options {
  const bucket = (env.S3_BUCKET || env.AWS_BUCKET)?.trim();
  if (!bucket)
    throw new Error("Set S3_BUCKET to the name of your private bucket.");
  const addressing = env.S3_ADDRESSING_STYLE || "path";
  if (addressing !== "path" && addressing !== "virtual") {
    throw new Error("S3_ADDRESSING_STYLE must be path or virtual.");
  }
  const endpoint = (env.S3_ENDPOINT || env.AWS_ENDPOINT)?.trim() || undefined;
  if (endpoint) {
    const url = URL.parse(endpoint);
    if (
      !url ||
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    ) {
      throw new Error("S3_ENDPOINT must be an HTTP(S) origin.");
    }
  }
  return {
    bucket,
    endpoint,
    region: env.S3_REGION || env.AWS_REGION || undefined,
    accessKeyId: env.S3_ACCESS_KEY_ID || env.AWS_ACCESS_KEY_ID || undefined,
    secretAccessKey:
      env.S3_SECRET_ACCESS_KEY || env.AWS_SECRET_ACCESS_KEY || undefined,
    sessionToken: env.S3_SESSION_TOKEN || env.AWS_SESSION_TOKEN || undefined,
    virtualHostedStyle: addressing === "virtual",
  };
}
