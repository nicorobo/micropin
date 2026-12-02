import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  bulkTagSchema,
  idempotencyKeySchema,
  importSelectionSchema,
  MAX_IMAGE_BYTES,
  pageQuerySchema,
  pinUpdateSchema,
  uploadFieldsSchema,
} from "../../shared/api";
import { ApiFailure } from "../contracts";
import { imageTooLarge } from "./image";
import type { PinMedia, SaveRequest } from "./service";
import type { PinStore } from "./store";

export { LocalStorage } from "./local";

interface PinRouteOptions {
  store: PinStore;
  media: PinMedia;
}

function invalidRequest(message: string) {
  return new ApiFailure(400, "invalid_request", message);
}

function missingPin() {
  return new ApiFailure(404, "not_found", "That pin is no longer available.");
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

export function createPinRoutes({ store, media }: PinRouteOptions): Hono {
  const routes = new Hono();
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
      const request = await readSave(c);
      const { pin, created } = await media.save(
        header.data.toLowerCase(),
        request,
      );
      return c.json(pin, created ? 201 : 200);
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
    if (!(await media.remove(c.req.param("id")))) throw missingPin();
    return c.body(null, 204);
  });

  routes.get("/media/:id/:variant", async (c) => {
    const image = media.findImage(c.req.param("id"), c.req.param("variant"));
    if (!image) throw missingPin();
    const headers: Record<string, string> = {
      "Content-Type": image.mime,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    };
    if (image.bytes !== null) headers["Content-Length"] = String(image.bytes);
    if (c.req.method === "HEAD") return c.body(null, 200, headers);
    return c.body(await image.stream(), 200, headers);
  });

  return routes;
}
