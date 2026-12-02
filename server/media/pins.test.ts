import { expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { Hono } from "hono";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import {
  apiErrorSchema,
  bulkTagResponseSchema,
  MAX_PIN_TAGS,
  pinPageSchema,
  pinSchema,
  tagListSchema,
  type Pin,
  type PinUpdate,
} from "../../shared/api";
import { ApiFailure, type ResolveImport } from "../contracts";
import { openDatabase } from "../db";
import type { ImageStorage } from "../storage";
import { createPinRoutes, LocalStorage } from "./index";
import { createPinMedia } from "./service";
import { PinStore } from "./store";

function appFor(
  db: Database,
  storage: ImageStorage,
  resolveImport: ResolveImport = async () => {
    throw new Error("This test only exercises file uploads.");
  },
) {
  const store = new PinStore(db);
  const media = createPinMedia({ store, storage, resolveImport });
  const app = new Hono()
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
    .route("/api", createPinRoutes({ store, media }));
  return { app, media };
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
    const { app } = appFor(data.db, data.local);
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
    const { app: reopened } = appFor(data.db, data.local);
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
    const { app } = appFor(data.db, data.local);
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
    expect(tags.totalPins).toBe(4);
    expect(tags.tags).toEqual([
      { name: "album art", label: "Ａlbum   Art", pinCount: 4 },
      { name: "portrait", label: "Portrait", pinCount: 3 },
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
    expect(unchanged?.tags).toEqual([
      { name: "album art", label: "Ａlbum   Art" },
      { name: "portrait", label: "Portrait" },
    ]);
    const cleared = await edit(app, pins[0]!.id, { tags: [] });
    expect(pinSchema.parse(await cleared.json()).tags).toEqual([]);
    const remaining = tagListSchema.parse(
      await (await app.request("/api/tags")).json(),
    );
    expect(remaining.totalPins).toBe(4);
    expect(remaining.tags.map(({ pinCount }) => pinCount)).toEqual([3, 2]);
  } finally {
    data.close();
  }
});

test("bulk tagging is additive and retryable, with per-pin outcomes and transactional rollback", async () => {
  const data = testData();
  try {
    const { app } = appFor(data.db, data.local);
    const image = await jpeg();
    const [target, existing, full, deleted] = await Promise.all(
      Array.from({ length: 4 }, async () =>
        pinSchema.parse(await (await upload(app, image)).json()),
      ),
    );
    await edit(app, target.id, { note: "Keep this", tags: ["Reference"] });
    await edit(app, existing.id, {
      note: "Reject rollback",
      tags: ["Album Art"],
    });
    await edit(app, full.id, {
      tags: Array.from({ length: MAX_PIN_TAGS }, (_, index) => `Tag ${index}`),
    });
    expect(
      (await app.request(`/api/pins/${deleted.id}`, { method: "DELETE" }))
        .status,
    ).toBe(204);

    const bulkTag = (pinIds: string[], label: string) =>
      app.request("/api/pins/bulk-tag", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinIds, label }),
      });
    const ids = [target.id, existing.id, full.id, deleted.id, target.id];
    const result = await bulkTag(ids, "  ALBUM  art ");
    expect(result.status).toBe(200);
    const { results } = bulkTagResponseSchema.parse(await result.json());
    expect(results.map(({ status }) => status)).toEqual([
      "added",
      "already_tagged",
      "at_limit",
      "missing",
    ]);
    expect(results[0]).toMatchObject({
      pin: {
        note: "Keep this",
        tags: [
          { name: "album art", label: "Album Art" },
          { name: "reference", label: "Reference" },
        ],
      },
    });
    expect(results[3]).toEqual({ status: "missing", id: deleted.id });
    const retried = bulkTagResponseSchema.parse(
      await (await bulkTag(ids, "album art")).json(),
    );
    const added = results[0];
    if (added.status !== "added")
      throw new Error("Expected the tag to be added.");
    expect(retried.results[0]).toEqual({
      status: "already_tagged",
      pin: added.pin,
    });

    const saved = await edit(app, target.id, {
      note: "Updated",
      tagChanges: { add: ["Texture"], remove: ["reference"] },
    });
    expect(saved.status).toBe(200);
    expect(
      pinSchema.parse(await saved.json()).tags.map(({ label }) => label),
    ).toEqual(["Album Art", "Texture"]);
    const overLimit = await edit(app, full.id, {
      note: "Uncommitted",
      tagChanges: { add: ["Extra"], remove: [] },
    });
    expect(overLimit.status).toBe(400);

    data.db.exec(`
      CREATE TRIGGER reject_batch_tag BEFORE INSERT ON pin_tags
      WHEN NEW.tag_name = 'rollback' AND
        (SELECT note FROM pins WHERE id = NEW.pin_id) = 'Reject rollback'
      BEGIN SELECT RAISE(ABORT, 'tag rejected'); END;
    `);
    expect((await bulkTag([target.id, existing.id], "Rollback")).status).toBe(
      500,
    );
    const list = pinPageSchema.parse(
      await (await app.request("/api/pins")).json(),
    );
    expect(list.pins.find(({ id }) => id === full.id)?.note).toBe("");
    expect(
      list.pins
        .flatMap(({ tags }) => tags)
        .some(({ name }) => ["rollback", "extra"].includes(name)),
    ).toBe(false);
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
    const { app, media } = appFor(data.db, storage);
    const bytes = await jpeg();
    const key = crypto.randomUUID();
    const first = upload(app, bytes, { key });
    await started.promise;
    try {
      const board = pinPageSchema.parse(
        await (await app.request("/api/pins")).json(),
      );
      expect(board.pins).toEqual([]);
      await media.recover();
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
    const { app } = appFor(data.db, storage);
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
    const { media } = appFor(data.db, data.local);
    const recovery = media.recover();
    expect(media.recover()).toBe(recovery);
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
    const { app: reopened } = appFor(data.db, deleteStorage);
    const saved = await upload(reopened, bytes, { key });
    expect(saved.status).toBe(201);
    const pin = pinSchema.parse(await saved.json());
    expect((await edit(reopened, pin.id, { tags: ["Portrait"] })).status).toBe(
      200,
    );
    expect(
      (await reopened.request(`/api/pins/${pin.id}`, { method: "DELETE" }))
        .status,
    ).toBe(503);
    expect((await reopened.request(pin.media.original.url)).status).toBe(404);
    expect(data.db.query("SELECT status FROM pins").get()).toEqual({
      status: "deleting",
    });
    expect(await (await reopened.request("/api/tags")).json()).toEqual({
      tags: [],
      totalPins: 0,
    });
    expect(readdirSync(data.directory)).toHaveLength(2);

    data.restart();
    const { app: restored, media: restoredMedia } = appFor(data.db, data.local);
    await restoredMedia.recover();
    expect(data.db.query("SELECT id FROM media").all()).toEqual([]);
    expect(data.db.query("SELECT id FROM pins").all()).toEqual([]);
    expect(readdirSync(data.directory)).toEqual([]);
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
    const { app } = appFor(data.db, data.local, resolveImport);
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
    const { app: reopened } = appFor(data.db, data.local, resolveImport);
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
