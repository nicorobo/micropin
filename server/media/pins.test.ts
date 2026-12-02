import { expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { Hono } from "hono";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import {
  apiErrorSchema,
  pinPageSchema,
  pinSchema,
  tagListSchema,
  type Pin,
  type PinUpdate,
} from "../../shared/api";
import { ApiFailure, type ResolveImport } from "../contracts";
import { openDatabase } from "../db";
import type { ImageStorage } from "../storage";
import { createPinRoutes, LocalStorage, recoverPinMedia } from "./index";

function appFor(
  db: Database,
  storage: ImageStorage,
  resolveImport: ResolveImport = async () => {
    throw new Error("This test only exercises file uploads.");
  },
) {
  return new Hono()
    .onError((error, c) => {
      if (error instanceof ApiFailure) {
        return c.json(
          { error: { code: error.code, message: error.message } },
          error.status,
        );
      }
      return c.json(
        { error: { code: "internal_error", message: "Unexpected error." } },
        500,
      );
    })
    .route("/api", createPinRoutes({ db, storage, resolveImport }));
}

function testData() {
  const root = mkdtempSync(join(tmpdir(), "micropin-pins-"));
  const dbPath = join(root, "micropin.sqlite");
  const directory = join(root, "media");
  let db = openDatabase(dbPath);
  return {
    get db() {
      return db;
    },
    directory,
    local: new LocalStorage(directory),
    restart() {
      db.close();
      db = openDatabase(dbPath);
    },
    close() {
      db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function jpeg(width = 60, height = 40) {
  return sharp({
    create: { width, height, channels: 3, background: "#427d9e" },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
}

function upload(
  app: Hono,
  bytes: Uint8Array<ArrayBuffer>,
  options?: { key?: string; sourceUrl?: string },
) {
  const form = new FormData();
  form.append("file", new File([bytes], "upload.png", { type: "image/png" }));
  if (options?.sourceUrl) form.append("sourceUrl", options.sourceUrl);
  return app.request("/api/pins", {
    method: "POST",
    headers: { "Idempotency-Key": options?.key ?? crypto.randomUUID() },
    body: form,
  });
}

function edit(app: Hono, id: string, patch: PinUpdate) {
  return app.request(`/api/pins/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

test("uploads original JPEG bytes and offers oriented AVIF thumbnails after restart", async () => {
  const data = testData();
  try {
    const app = appFor(data.db, data.local);
    const bytes = await jpeg(800, 400);
    const sourceUrl = "https://example.com/art";
    const result = await upload(app, bytes, { sourceUrl });
    expect(result.status).toBe(201);
    const pin = pinSchema.parse(await result.json());
    expect(pin.sourceUrl).toBe(sourceUrl);
    expect(pin.provider).toBeNull();
    expect(pin.media.original).toMatchObject({
      width: 400,
      height: 800,
      mime: "image/jpeg",
      bytes: bytes.length,
    });

    data.restart();
    const reopened = appFor(data.db, data.local);
    const page = pinPageSchema.parse(
      await (await reopened.request("/api/pins")).json(),
    );
    expect(page).toEqual({ pins: [pin], nextCursor: null });
    const original = await reopened.request(pin.media.original.url);
    expect(original.status).toBe(200);
    expect(original.headers.get("Content-Type")).toBe("image/jpeg");
    expect(original.headers.get("Content-Length")).toBe(String(bytes.length));
    expect(Buffer.from(await original.arrayBuffer())).toEqual(bytes);
    const head = await reopened.request(pin.media.original.url, {
      method: "HEAD",
    });
    expect(head.status).toBe(200);
    expect(head.headers.get("Content-Length")).toBe(String(bytes.length));
    expect(await head.text()).toBe("");
    for (const thumbnail of pin.media.thumbnails) {
      const response = await reopened.request(thumbnail.url);
      expect(response.headers.get("Content-Type")).toBe("image/avif");
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      const info = await sharp(
        Buffer.from(await response.arrayBuffer()),
      ).metadata();
      expect([info.compression, info.width, info.height]).toEqual([
        "av1",
        thumbnail.size / 2,
        thumbnail.size,
      ]);
      expect([thumbnail.width, thumbnail.height]).toEqual([
        info.width!,
        info.height!,
      ]);
    }
  } finally {
    data.close();
  }
});

test("uses both tags for filtering across stable cursor pages and rolls back a failed edit", async () => {
  const data = testData();
  try {
    const app = appFor(data.db, data.local);
    const bytes = await jpeg();
    const pins: Pin[] = [];
    for (let i = 0; i < 4; i++) {
      const result = await upload(app, bytes);
      const pin = pinSchema.parse(await result.json());
      const response = await edit(app, pin.id, {
        note: "Original note",
        tags:
          i === 3 ? ["Ａlbum   Art"] : ["Ａlbum   Art", "Portrait", "portrait"],
      });
      expect(response.status).toBe(200);
      pins.push(pin);
    }
    const expected = pins
      .slice(0, 3)
      .map((pin) => pin.id)
      .sort()
      .reverse();
    data.db.run("UPDATE pins SET created_at = '2026-12-01T20:00:00.000Z'");
    const cursorQuery =
      "/api/pins?limit=1&tag=album%20art&tag=PORTRAIT&tag=portrait";
    const actual: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < expected.length; i++) {
      const response = await app.request(
        cursorQuery + (cursor ? `&cursor=${cursor}` : ""),
      );
      const page = pinPageSchema.parse(await response.json());
      actual.push(page.pins[0]!.id);
      cursor = page.nextCursor;
    }
    expect(actual).toEqual(expected);
    expect(cursor).toBeNull();
    const malformed = await app.request("/api/pins?cursor=bad%21");
    expect(malformed.status).toBe(400);
    expect(apiErrorSchema.parse(await malformed.json()).error.code).toBe(
      "invalid_cursor",
    );

    const tags = tagListSchema.parse(
      await (await app.request("/api/tags")).json(),
    );
    expect(tags.tags).toEqual([
      { name: "album art", label: "Ａlbum   Art" },
      { name: "portrait", label: "Portrait" },
    ]);
    data.db.exec(`
      CREATE TRIGGER reject_blocked_tag BEFORE INSERT ON pin_tags
      WHEN NEW.tag_name = 'blocked'
      BEGIN SELECT RAISE(ABORT, 'simulated failure'); END;
    `);
    const failed = await edit(app, pins[0]!.id, {
      note: "New note",
      tags: ["Blocked"],
    });
    expect(failed.status).toBe(500);
    const board = pinPageSchema.parse(
      await (await app.request("/api/pins")).json(),
    );
    const unchanged = board.pins.find((pin) => pin.id === pins[0]!.id);
    expect(unchanged?.note).toBe("Original note");
    expect(unchanged?.tags).toEqual(tags.tags);
    const cleared = await edit(app, pins[0]!.id, { tags: [] });
    expect(pinSchema.parse(await cleared.json()).tags).toEqual([]);
  } finally {
    data.close();
  }
});

test("shares concurrent upload retries and never publishes an in-flight image", async () => {
  const data = testData();
  try {
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    let writes = 0;
    const storage: ImageStorage = {
      async write(key, bytes, mime) {
        if (++writes === 1) {
          started.resolve();
          await gate.promise;
        }
        await data.local.write(key, bytes, mime);
      },
      stream: (key) => data.local.stream(key),
      remove: (key) => data.local.remove(key),
    };
    const app = appFor(data.db, storage);
    const bytes = await jpeg();
    const key = crypto.randomUUID();
    const first = upload(app, bytes, { key });
    await started.promise;
    try {
      const board = pinPageSchema.parse(
        await (await app.request("/api/pins")).json(),
      );
      expect(board.pins).toEqual([]);
      await recoverPinMedia(data.db, storage);
      expect(data.db.query("SELECT status FROM pins").get()).toEqual({
        status: "pending",
      });
      const conflict = await upload(app, bytes, {
        key,
        sourceUrl: "https://example.com/different",
      });
      expect(conflict.status).toBe(409);
      const retry = upload(app, bytes, { key });
      gate.resolve();
      const responses = await Promise.all([first, retry]);
      expect(responses.map((response) => response.status)).toEqual([201, 200]);
      const result = await Promise.all(
        responses.map((response) => response.json()),
      );
      expect(result[0]).toEqual(result[1]);
      expect(writes).toBe(3);
    } finally {
      gate.resolve();
      await first;
    }
  } finally {
    data.close();
  }
});

test("recovers interrupted writes and deletes from the SQLite journal after restart", async () => {
  const data = testData();
  try {
    const storage: ImageStorage = {
      write: async (key, bytes, mime) => {
        if (key.endsWith(".avif"))
          throw new Error("simulate interrupted write");
        await data.local.write(key, bytes, mime);
      },
      stream: (key) => data.local.stream(key),
      remove: async () => {
        throw new Error("simulate storage still offline");
      },
    };
    const app = appFor(data.db, storage);
    const key = crypto.randomUUID();
    const bytes = await jpeg();
    const failed = await upload(app, bytes, { key });
    expect(failed.status).toBe(503);
    expect(apiErrorSchema.parse(await failed.json()).error.code).toBe(
      "storage_unavailable",
    );
    const before = pinPageSchema.parse(
      await (await app.request("/api/pins")).json(),
    );
    expect(before.pins).toEqual([]);
    expect(readdirSync(data.directory)).toHaveLength(1);
    expect(data.db.query("SELECT status FROM pins").get()).toEqual({
      status: "pending",
    });

    data.restart();
    const recovery = recoverPinMedia(data.db, data.local);
    expect(recoverPinMedia(data.db, data.local)).toBe(recovery);
    await recovery;
    expect(data.db.query("SELECT id FROM media").all()).toEqual([]);
    expect(readdirSync(data.directory)).toEqual([]);

    const deleteStorage: ImageStorage = {
      write: (object, bytes, mime) => data.local.write(object, bytes, mime),
      stream: (object) => data.local.stream(object),
      remove: async (object) => {
        if (object.endsWith(".avif"))
          throw new Error("simulate interrupted delete");
        await data.local.remove(object);
      },
    };
    const reopened = appFor(data.db, deleteStorage);
    const saved = await upload(reopened, bytes, { key });
    expect(saved.status).toBe(201);
    const pin = pinSchema.parse(await saved.json());
    expect(
      (await reopened.request(`/api/pins/${pin.id}`, { method: "DELETE" }))
        .status,
    ).toBe(503);
    expect((await reopened.request(pin.media.original.url)).status).toBe(404);
    expect(data.db.query("SELECT status FROM pins").get()).toEqual({
      status: "deleting",
    });
    expect(readdirSync(data.directory)).toHaveLength(2);

    data.restart();
    await recoverPinMedia(data.db, data.local);
    expect(data.db.query("SELECT id FROM media").all()).toEqual([]);
    expect(data.db.query("SELECT id FROM pins").all()).toEqual([]);
    expect(readdirSync(data.directory)).toEqual([]);
    const restored = appFor(data.db, data.local);
    const lateRetry = await upload(restored, bytes, { key });
    expect(lateRetry.status).toBe(409);
    expect(apiErrorSchema.parse(await lateRetry.json()).error.code).toBe(
      "idempotency_conflict",
    );
    expect(data.db.query("SELECT id FROM pins").all()).toEqual([]);
  } finally {
    data.close();
  }
});

test("serves a saved Spotify image and its source link after the provider becomes unavailable", async () => {
  const data = testData();
  try {
    const bytes = await jpeg(800, 400);
    const sourceUrl = "https://open.spotify.com/track/3AhXZa8sUQht0UEdBJgpGc";
    let providerOnline = true;
    let resolveCalls = 0;
    const resolveImport: ResolveImport = async () => {
      resolveCalls++;
      if (!providerOnline) throw new Error("simulate provider offline");
      return { bytes, sourceUrl, provider: "spotify" };
    };
    const selection = JSON.stringify({
      importId: crypto.randomUUID(),
      candidateId: crypto.randomUUID(),
    });
    const app = appFor(data.db, data.local, resolveImport);
    const request = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: selection,
    };
    const saved = await app.request("/api/pins", request);
    expect(saved.status).toBe(201);
    const pin = pinSchema.parse(await saved.json());
    expect(pin.sourceUrl).toBe(sourceUrl);
    expect(pin.provider).toBe("spotify");

    providerOnline = false;
    data.restart();
    const reopened = appFor(data.db, data.local, resolveImport);
    const replayed = await reopened.request("/api/pins", request);
    expect(replayed.status).toBe(200);
    expect(pinSchema.parse(await replayed.json())).toEqual(pin);
    const page = pinPageSchema.parse(
      await (await reopened.request("/api/pins")).json(),
    );
    expect(page.pins).toEqual([pin]);
    const original = await reopened.request(pin.media.original.url);
    expect(Buffer.from(await original.arrayBuffer())).toEqual(bytes);
    const thumbnail = await reopened.request(pin.media.thumbnails[1]!.url);
    expect(thumbnail.headers.get("Content-Type")).toBe("image/avif");
    expect(
      (await sharp(Buffer.from(await thumbnail.arrayBuffer())).metadata())
        .compression,
    ).toBe("av1");
    expect(resolveCalls).toBe(1);
  } finally {
    data.close();
  }
});
