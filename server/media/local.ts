import { mkdir, open, rm } from "node:fs/promises";
import { join } from "node:path";
import type { ImageStorage } from "../storage";

export class LocalStorage implements ImageStorage {
  constructor(private readonly root: string) {}

  private path(key: string) {
    if (!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(key)) {
      throw new Error("Invalid image storage key.");
    }
    return join(this.root, key);
  }

  async write(key: string, bytes: Uint8Array<ArrayBuffer>, _mime?: string) {
    const path = this.path(key);
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    // A pending DB record already owns this immutable key, including if the
    // process stops partway through writing the file.
    const file = await open(path, "wx", 0o600);
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
  }

  async stream(key: string): Promise<ReadableStream<Uint8Array<ArrayBuffer>>> {
    const file = await open(this.path(key), "r");
    return file.readableWebStream({
      autoClose: true,
    }) as unknown as ReadableStream<Uint8Array<ArrayBuffer>>;
  }

  async remove(key: string) {
    await rm(this.path(key), { force: true });
  }
}
