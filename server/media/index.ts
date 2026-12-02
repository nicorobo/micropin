import type { Database } from "bun:sqlite";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createHash } from "node:crypto";
import {
  bulkTagSchema,
  idempotencyKeySchema,
  importSelectionSchema,
  MAX_IMAGE_BYTES,
  pageQuerySchema,
  pinUpdateSchema,
  uploadFieldsSchema,
  type Pin,
} from "../../shared/api";
import { ApiFailure, type ResolveImport } from "../contracts";
import type { ImageStorage } from "../storage";
import { imageTooLarge, prepareImage, type PreparedImage } from "./image";
import { PinStore, toPin, type PinRow } from "./store";

export { LocalStorage } from "./local";

interface PinRouteOptions {
  db: Database;
  storage: ImageStorage;
  resolveImport: ResolveImport;
}

type SaveRequest =
  | { kind: "upload"; bytes: Uint8Array<ArrayBuffer>; sourceUrl: string | null }
  | { kind: "import"; importId: string; candidateId: string };

interface SaveFlight {
  hash: string;
  promise: Promise<Pin>;
}

interface MediaWork {
  saves: Map<string, SaveFlight>;
  deletes: Map<string, Promise<void>>;
  recovery?: Promise<void>;
}

const workByDatabase = new WeakMap<Database, MediaWork>();

function workFor(db: Database): MediaWork {
  let work = workByDatabase.get(db);
  if (!work) {
    work = { saves: new Map(), deletes: new Map() };
    workByDatabase.set(db, work);
  }
  return work;
}

function invalidRequest(message: string) {
  return new ApiFailure(400, "invalid_request", message);
}

function missingPin() {
  return new ApiFailure(404, "not_found", "That pin is no longer available.");
}

function unavailableStorage() {
  return new ApiFailure(
    503,
    "storage_unavailable",
    "Image storage is temporarily unavailable. Try again in a moment.",
  );
}

function idempotencyConflict() {
  return new ApiFailure(
    409,
    "idempotency_conflict",
    "This save key belongs to a different or deleted pin.",
  );
}

function forgetFiles(
  store: PinStore,
  storage: ImageStorage,
  work: MediaWork,
  row: PinRow,
) {
  const existing = work.deletes.get(row.id);
  if (existing) return existing;

  const deletion = (async () => {
    try {
      const keys = [
        row.original_key,
        row.thumbnail_320_key,
        row.thumbnail_640_key,
      ];
      for (const key of keys) {
        try {
          await storage.remove(key);
        } catch {
          throw unavailableStorage();
        }
      }
      store.forget(row);
    } finally {
      work.deletes.delete(row.id);
    }
  })();
  work.deletes.set(row.id, deletion);
  return deletion;
}

export function recoverPinMedia(
  db: Database,
  storage: ImageStorage,
): Promise<void> {
  const work = workFor(db);
  if (work.recovery) return work.recovery;
  const store = new PinStore(db);
  const recovery = Promise.resolve()
    .then(async () => {
      let lastError: unknown;
      for (const unfinished of store.unfinished()) {
        // A save can reserve or finish a row while an earlier row is being cleaned up.
        const row = store.byId(unfinished.id);
        if (
          !row ||
          row.status === "ready" ||
          work.saves.has(row.idempotency_key)
        )
          continue;
        try {
          await forgetFiles(store, storage, work, row);
        } catch (error) {
          lastError = error;
        }
      }
      if (lastError) throw lastError;
    })
    .finally(() => {
      work.recovery = undefined;
    });
  work.recovery = recovery;
  return recovery;
}

async function persistImage(
  storage: ImageStorage,
  row: PinRow,
  image: PreparedImage,
) {
  try {
    await storage.write(row.original_key, image.original, image.mime);
    await storage.write(
      row.thumbnail_320_key,
      image.thumbnail320.bytes,
      "image/avif",
    );
    await storage.write(
      row.thumbnail_640_key,
      image.thumbnail640.bytes,
      "image/avif",
    );
  } catch {
    throw unavailableStorage();
  }
}

function hashSave(request: SaveRequest) {
  const hash = createHash("sha256");
  if (request.kind === "upload") {
    hash
      .update(JSON.stringify([request.kind, request.sourceUrl]))
      .update(request.bytes);
  } else {
    hash.update(
      JSON.stringify([request.kind, request.importId, request.candidateId]),
    );
  }
  return hash.digest("hex");
}

function contentType(c: Context) {
  return c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase();
}

async function readJson(c: Context): Promise<unknown> {
  if (contentType(c) !== "application/json") {
    throw invalidRequest("Send this request as JSON.");
  }
  try {
    return await c.req.json<unknown>();
  } catch {
    throw invalidRequest("Send valid JSON.");
  }
}

async function readSave(c: Context): Promise<SaveRequest> {
  if (contentType(c) === "application/json") {
    const result = importSelectionSchema.safeParse(await readJson(c));
    if (!result.success)
      throw invalidRequest("Choose an image from the import preview.");
    return { kind: "import", ...result.data };
  }
  if (contentType(c) !== "multipart/form-data") {
    throw invalidRequest("Choose an image file or an import candidate.");
  }
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw invalidRequest("Choose a valid image file.");
  }
  const file = form.get("file");
  if (!(file instanceof File) || form.getAll("file").length !== 1) {
    throw invalidRequest("Choose one image file.");
  }
  if (file.size > MAX_IMAGE_BYTES) throw imageTooLarge();
  const fields = uploadFieldsSchema.safeParse({
    sourceUrl: form.get("sourceUrl") ?? undefined,
  });
  if (!fields.success || form.getAll("sourceUrl").length > 1) {
    throw invalidRequest("Use a valid HTTP or HTTPS source link.");
  }
  return {
    kind: "upload",
    bytes: new Uint8Array(await file.arrayBuffer()),
    sourceUrl: fields.data.sourceUrl ?? null,
  };
}

const jsonLimit = bodyLimit({
  maxSize: 80 * 1024,
  onError: () => {
    throw new ApiFailure(413, "invalid_request", "This request is too large.");
  },
});
const uploadLimit = bodyLimit({
  maxSize: MAX_IMAGE_BYTES + 64 * 1024,
  onError: () => {
    throw imageTooLarge();
  },
});

export function createPinRoutes({
  db,
  storage,
  resolveImport,
}: PinRouteOptions): Hono {
  const routes = new Hono();
  const store = new PinStore(db);
  const work = workFor(db);
  let activeSaves = 0;

  routes.get("/pins", (c) => {
    const result = pageQuerySchema.safeParse({
      cursor: c.req.query("cursor"),
      limit: c.req.query("limit"),
      tags: c.req.queries("tag"),
    });
    if (!result.success) {
      if (result.error.issues.some((issue) => issue.path[0] === "cursor")) {
        throw new ApiFailure(
          400,
          "invalid_cursor",
          "Reload the board to continue.",
        );
      }
      throw invalidRequest("Use valid page size and tag filters.");
    }
    const { cursor, limit, tags } = result.data;
    return c.json(store.list(limit, cursor, tags));
  });

  routes.get("/tags", (c) => c.json(store.listTags()));

  routes.post(
    "/pins",
    async (_c, next) => {
      if (activeSaves >= 4) {
        throw new ApiFailure(
          429,
          "rate_limited",
          "Wait for another image to finish saving, then retry.",
        );
      }
      activeSaves++;
      try {
        await next();
      } finally {
        activeSaves--;
      }
    },
    (c, next) =>
      (contentType(c) === "multipart/form-data" ? uploadLimit : jsonLimit)(
        c,
        next,
      ),
    async (c) => {
      const header = idempotencyKeySchema.safeParse(
        c.req.header("Idempotency-Key"),
      );
      if (!header.success)
        throw invalidRequest("Add a UUID in Idempotency-Key before saving.");
      const key = header.data.toLowerCase();
      const request = await readSave(c);
      const hash = hashSave(request);

      const flight = work.saves.get(key);
      if (flight) {
        if (flight.hash !== hash) throw idempotencyConflict();
        return c.json(await flight.promise, 200);
      }

      const prior = store.byKey(key);
      if (prior) {
        if (prior.request_hash !== hash || prior.status === "deleting")
          throw idempotencyConflict();
        if (prior.status === "ready") return c.json(toPin(prior), 200);
      } else if (store.hasRetiredKey(key)) {
        throw idempotencyConflict();
      }

      const save = (async () => {
        if (prior) await forgetFiles(store, storage, work, prior);
        const imported =
          request.kind === "import"
            ? await resolveImport(request.importId, request.candidateId)
            : {
                bytes: request.bytes,
                sourceUrl: request.sourceUrl,
                provider: null,
              };
        const image = await prepareImage(imported.bytes);
        const row = store.reserve(
          crypto.randomUUID(),
          key,
          hash,
          image,
          imported,
        );
        try {
          await persistImage(storage, row, image);
        } catch (error) {
          // Leave the pending row available for recovery if storage is still down.
          await forgetFiles(store, storage, work, row).catch(() => {});
          throw error;
        }
        return store.publish(row.id);
      })();
      work.saves.set(key, { hash, promise: save });
      try {
        return c.json(await save, 201);
      } finally {
        work.saves.delete(key);
      }
    },
  );

  routes.post("/pins/bulk-tag", jsonLimit, async (c) => {
    const result = bulkTagSchema.safeParse(await readJson(c));
    if (!result.success)
      throw invalidRequest("Select at least one pin and provide a valid tag.");
    const { pinIds, label } = result.data;
    return c.json(store.addTagToPins(pinIds, label));
  });

  routes.patch("/pins/:id", jsonLimit, async (c) => {
    const result = pinUpdateSchema.safeParse(await readJson(c));
    if (!result.success)
      throw invalidRequest(
        "Send a note, a list of up to 20 tags, or tag changes.",
      );
    const pin = store.update(c.req.param("id"), result.data);
    if (!pin) throw missingPin();
    return c.json(pin);
  });

  routes.delete("/pins/:id", async (c) => {
    const row = store.byId(c.req.param("id"));
    if (!row || row.status === "pending") throw missingPin();
    if (row.status === "ready") store.markDeleting(row.id);
    await forgetFiles(store, storage, work, row);
    return c.body(null, 204);
  });

  routes.get("/media/:id/:variant", async (c) => {
    const row = store.byId(c.req.param("id"));
    if (row?.status !== "ready") throw missingPin();
    const variant = c.req.param("variant");
    let key: string;
    const headers: Record<string, string> = {
      "Content-Type": "image/avif",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    };
    switch (variant) {
      case "original":
        key = row.original_key;
        headers["Content-Type"] = row.mime;
        headers["Content-Length"] = String(row.bytes);
        break;
      case "320":
        key = row.thumbnail_320_key;
        break;
      case "640":
        key = row.thumbnail_640_key;
        break;
      default:
        throw new ApiFailure(
          404,
          "not_found",
          "That image size was not found.",
        );
    }
    if (c.req.method === "HEAD") return c.body(null, 200, headers);
    let stream: ReadableStream<Uint8Array<ArrayBuffer>>;
    try {
      stream = await storage.stream(key);
    } catch {
      throw unavailableStorage();
    }
    return c.body(stream, 200, headers);
  });

  return routes;
}
