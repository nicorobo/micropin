import { createHash } from "node:crypto";
import type { Pin } from "../../shared/api";
import { ApiFailure, type ResolveImport } from "../contracts";
import type { ImageStorage } from "../storage";
import { prepareImage, type PreparedImage } from "./image";
import { toPin, type PinRow, type PinStore } from "./store";

export type SaveRequest =
  | { kind: "upload"; bytes: Uint8Array<ArrayBuffer>; sourceUrl: string | null }
  | { kind: "import"; importId: string; candidateId: string };

interface Options {
  store: PinStore;
  storage: ImageStorage;
  resolveImport: ResolveImport;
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

function imageFiles(row: PinRow) {
  return {
    original: { key: row.original_key, mime: row.mime, bytes: row.bytes },
    "320": { key: row.thumbnail_320_key, mime: "image/avif", bytes: null },
    "640": { key: row.thumbnail_640_key, mime: "image/avif", bytes: null },
  };
}

export function createPinMedia({ store, storage, resolveImport }: Options) {
  const saves = new Map<string, { hash: string; promise: Promise<Pin> }>();
  const deletes = new Map<string, Promise<void>>();
  let recovery: Promise<void> | undefined;

  function forgetFiles(row: PinRow) {
    const existing = deletes.get(row.id);
    if (existing) return existing;

    const files = imageFiles(row);
    const deletion = (async () => {
      try {
        for (const variant of ["original", "320", "640"] as const) {
          await storage.remove(files[variant].key);
        }
      } catch {
        throw unavailableStorage();
      }
      store.forget(row);
    })().finally(() => deletes.delete(row.id));
    deletes.set(row.id, deletion);
    return deletion;
  }

  function recover(): Promise<void> {
    if (recovery) return recovery;
    recovery = Promise.resolve()
      .then(async () => {
        let lastError: unknown;
        for (const unfinished of store.unfinished()) {
          // A save can reserve or finish a row while an earlier row is being cleaned up.
          const row = store.byId(unfinished.id);
          if (!row || row.status === "ready" || saves.has(row.idempotency_key))
            continue;
          try {
            await forgetFiles(row);
          } catch (error) {
            lastError = error;
          }
        }
        if (lastError) throw lastError;
      })
      .finally(() => {
        recovery = undefined;
      });
    return recovery;
  }

  async function persistImage(row: PinRow, image: PreparedImage) {
    const { original, 320: small, 640: large } = imageFiles(row);
    try {
      await storage.write(original.key, image.original, original.mime);
      await storage.write(small.key, image.thumbnail320.bytes, small.mime);
      await storage.write(large.key, image.thumbnail640.bytes, large.mime);
    } catch {
      throw unavailableStorage();
    }
  }

  async function save(key: string, request: SaveRequest) {
    const hash = hashSave(request);
    const flight = saves.get(key);
    if (flight) {
      if (flight.hash !== hash) throw idempotencyConflict();
      return { pin: await flight.promise, created: false };
    }

    const prior = store.byKey(key);
    if (prior) {
      if (prior.request_hash !== hash || prior.status === "deleting")
        throw idempotencyConflict();
      if (prior.status === "ready")
        return { pin: toPin(prior), created: false };
    } else if (store.hasRetiredKey(key)) {
      throw idempotencyConflict();
    }

    const promise = (async () => {
      if (prior) await forgetFiles(prior);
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
        await persistImage(row, image);
      } catch (error) {
        // Leave the pending row available for recovery if storage is still down.
        await forgetFiles(row).catch(() => {});
        throw error;
      }
      return store.publish(row.id);
    })();
    saves.set(key, { hash, promise });
    try {
      return { pin: await promise, created: true };
    } finally {
      saves.delete(key);
    }
  }

  async function remove(id: string) {
    const row = store.byId(id);
    if (!row || row.status === "pending") return false;
    if (row.status === "ready") store.markDeleting(row.id);
    await forgetFiles(row);
    return true;
  }

  function findImage(id: string, variant: string) {
    const row = store.byId(id);
    if (row?.status !== "ready") return null;
    const files = imageFiles(row);
    if (variant !== "original" && variant !== "320" && variant !== "640") {
      throw new ApiFailure(404, "not_found", "That image size was not found.");
    }
    const { key, mime, bytes } = files[variant];
    return {
      mime,
      bytes,
      async stream() {
        try {
          return await storage.stream(key);
        } catch {
          throw unavailableStorage();
        }
      },
    };
  }

  return { save, remove, recover, findImage };
}

export type PinMedia = ReturnType<typeof createPinMedia>;
