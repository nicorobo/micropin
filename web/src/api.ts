import {
  apiErrorSchema,
  bulkTagResponseSchema,
  inspectResponseSchema,
  pinPageSchema,
  pinSchema,
  tagListSchema,
  type ApiError,
  type PinUpdate,
} from "../../shared/api";

export class BoardApiError extends Error {
  constructor(
    readonly code: ApiError["error"]["code"],
    message: string,
  ) {
    super(message);
  }
}

async function fetchResponse(path: string, options?: RequestInit) {
  const response = await fetch(path, options);
  if (!response.ok) {
    const failure = apiErrorSchema.safeParse(
      await response.json().catch(() => null),
    );
    if (failure.success) {
      const { code, message } = failure.data.error;
      throw new BoardApiError(code, message);
    }
    throw new Error("The request failed. Try again.");
  }
  return response;
}

async function read<T>(
  schema: {
    safeParse: (
      value: unknown,
    ) => { success: true; data: T } | { success: false };
  },
  path: string,
  options?: RequestInit,
): Promise<T> {
  const response = await fetchResponse(path, options);
  const decoded = schema.safeParse(await response.json().catch(() => null));
  if (!decoded.success)
    throw new Error("Micropin returned an unexpected response.");
  return decoded.data;
}

function json(method: string, body: unknown, key?: string): RequestInit {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (key) headers.set("Idempotency-Key", key);
  return { method, body: JSON.stringify(body), headers };
}

export function listPins(
  tags: string[],
  cursor: string | null,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  for (const tag of tags) query.append("tag", tag);
  if (cursor) query.set("cursor", cursor);
  return read(pinPageSchema, `/api/pins${query.size ? `?${query}` : ""}`, {
    signal,
  });
}

export function listTags(signal: AbortSignal) {
  return read(tagListSchema, "/api/tags", { signal });
}

export function uploadPin(file: File, key: string, sourceUrl?: string) {
  const body = new FormData();
  body.append("file", file);
  if (sourceUrl) body.append("sourceUrl", sourceUrl);
  return read(pinSchema, "/api/pins", {
    method: "POST",
    headers: { "Idempotency-Key": key },
    body,
  });
}

export function inspectLink(url: string, signal: AbortSignal) {
  return read(inspectResponseSchema, "/api/imports/inspect", {
    ...json("POST", { url }),
    signal,
  });
}

export function saveCandidate(
  importId: string,
  candidateId: string,
  key: string,
) {
  return read(
    pinSchema,
    "/api/pins",
    json("POST", { importId, candidateId }, key),
  );
}

export function updatePin(id: string, update: PinUpdate) {
  return read(pinSchema, `/api/pins/${id}`, json("PATCH", update));
}

export function addTagToPins(pinIds: string[], label: string) {
  return read(
    bulkTagResponseSchema,
    "/api/pins/bulk-tag",
    json("POST", { pinIds, label }),
  );
}

export async function deletePin(id: string) {
  try {
    await fetchResponse(`/api/pins/${id}`, { method: "DELETE" });
  } catch (error) {
    if (!(error instanceof BoardApiError && error.code === "not_found")) {
      throw error;
    }
  }
}

// crypto.randomUUID is missing outside secure contexts (plain-http LAN pages).
export function uuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  const join = (start: number, end: number) => hex.slice(start, end).join("");
  return `${join(0, 4)}-${join(4, 6)}-${join(6, 8)}-${join(8, 10)}-${join(10, 16)}`;
}

export function errorMessage(error: unknown): string {
  if (error instanceof BoardApiError) return error.message;
  if (error instanceof TypeError)
    return "Could not connect to Micropin. Try again.";
  return error instanceof Error
    ? error.message
    : "Something went wrong. Try again.";
}
