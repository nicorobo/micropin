import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import sharp from "sharp";
import {
  bulkTagSchema,
  MAX_PIN_TAGS,
  normalizeTag,
  pinUpdateSchema,
  type BulkTagResponse,
  type InspectResponse,
  type Pin,
  type PinUpdate,
  type Tag,
  type TagWithCount,
} from "../shared/api";
import { sampleInspection, samplePin, sampleTags } from "../shared/fixtures";

const album: Tag = sampleTags[0];
const portrait: Tag = sampleTags[1];
const design: Tag = { name: "design", label: "Design" };
const texture: Tag = { name: "texture", label: "Texture" };
const candidateUrl = "https://example.com/article";

const titles = [
  "Poster in clay and blue",
  "Arch study",
  "Night signal",
  "Pale olive blocks",
  "Desert stripes",
  "Black and ivory",
  "Pattern in lavender",
  "Field notes",
  "Brick red curves",
  "Dusk tones",
  "Soft teal tiles",
  "Cobalt shapes",
];

export function makePin(index: number, override: Partial<Pin> = {}): Pin {
  const id = `6e12d6c9-78bb-40c6-b913-${String(index + 101).padStart(12, "0")}`;
  return {
    ...samplePin,
    id,
    createdAt: new Date(Date.now() - index * 3_600_000).toISOString(),
    sourceUrl: index === 2 ? samplePin.sourceUrl : null,
    provider: index === 2 ? "spotify" : null,
    note: titles[index % titles.length],
    tags: [
      album,
      ...(index % 5 ? [portrait] : []),
      ...(index % 3 ? [design] : []),
      ...(index % 4 === 0 ? [texture] : []),
    ],
    media: {
      ...samplePin.media,
      original: {
        ...samplePin.media.original,
        url: `/api/media/${id}/original`,
      },
      thumbnails: samplePin.media.thumbnails.map((thumb) => ({
        ...thumb,
        url: `/api/media/${id}/${thumb.size}`,
      })),
    },
    ...override,
  };
}

const colors = [
  [0xb05a3d, 0xe5a470, 0xe6c8ac, 0x2d5661],
  [0x3e5d52, 0xc4c497, 0xe5caa7, 0x8b5336],
  [0x122b4f, 0x89a8c4, 0xe6aeb4, 0x4a567d],
  [0xd9ddbd, 0x9ba47a, 0x526146, 0xc7a272],
  [0xc98754, 0xeece99, 0x763b37, 0xaa6750],
  [0x222832, 0x424a56, 0xd8d6c7, 0x828380],
  [0xb3adc8, 0x665c83, 0xd3b6af, 0x456b76],
  [0x9f953a, 0xe0ce92, 0x43482a, 0xbb7456],
  [0x502c34, 0xcf8272, 0xe6a999, 0x963d31],
  [0x3f3f62, 0x78839f, 0xd4ac9f, 0x976e66],
  [0x4c8a8c, 0x21494a, 0xb5c8a8, 0xd0a96d],
  [0x344f95, 0x7994bc, 0xe9d7c8, 0x243b70],
];

function fixtureArt(index: number, width: number, height: number) {
  const color = colors[index % colors.length];
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const phase = index * 0.4;
      const wave = Math.sin(5 * u + phase) * 0.14;
      const distance = Math.hypot(u - 0.45 - wave, v - 0.46);
      const fill =
        index % 3 === 0
          ? [0.27, 0.56, 0.74].filter((step) => v > step + wave).length
          : index % 3 === 1
            ? [0.13, 0.25, 0.41].filter((step) => distance > step).length
            : (Math.floor((u + v * 0.85) * 5 + phase) + 4) % 4;
      const shade = color[fill];
      const grain = ((Math.imul(x * 19 + y * 31, 0x45d9f3b) >>> 24) % 17) - 8;
      const offset = (y * width + x) * 3;
      for (let channel = 0; channel < 3; channel++) {
        const value = ((shade >>> ((2 - channel) * 8)) & 255) + grain;
        pixels[offset + channel] = Math.max(0, Math.min(value, 255));
      }
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } });
}

const images = new Map<string, Promise<Buffer>>();
export function imageBytes(index: number, variant: string) {
  const style = index % colors.length;
  const key = `${style}:${variant}`;
  let bytes = images.get(key);
  if (!bytes) {
    if (variant === "original") {
      bytes = fixtureArt(style, 800, 1200).jpeg().toBuffer();
    } else {
      const height = variant === "640" ? 640 : 320;
      bytes = fixtureArt(style, Math.round((height * 2) / 3), height)
        .avif({ effort: 1 })
        .toBuffer();
    }
    images.set(key, bytes);
  }
  return bytes;
}

function failure(code: string, message: string) {
  return { error: { code, message } };
}

type Update = { id: string; data: PinUpdate };

type Options = {
  pins?: Pin[];
  pageSize?: number;
  failUpload?: string;
  failUpdate?: boolean;
  failBulkTag?: boolean;
  failDelete?: boolean;
  failCandidate?: boolean;
  beforeUpdate?: (update: Update, attempt: number) => Promise<void>;
};

export async function useBoardFixture(page: Page, options: Options = {}) {
  const pins = [...(options.pins ?? [])];
  let failUpload = options.failUpload;
  let failUpdate = options.failUpdate;
  let failBulkTag = options.failBulkTag;
  let failDelete = options.failDelete;
  let failCandidate = options.failCandidate;
  let inspectionCount = 0;
  const attempts: {
    key: string | undefined;
    filename?: string;
    sourceUrl?: string;
    candidateId?: string;
  }[] = [];
  const queries: { cursor: string | null; tags: string[] }[] = [];
  const updates: Update[] = [];
  const bulkTags: { pinIds: string[]; label: string }[] = [];
  const labels = new Map(
    pins.flatMap((pin) => pin.tags).map(({ name, label }) => [name, label]),
  );
  function tagFor(label: string): Tag {
    const name = normalizeTag(label);
    if (!labels.has(name)) labels.set(name, label);
    return { name, label: labels.get(name)! };
  }
  const deletions: string[] = [];
  const inspectionRequests: string[] = [];
  const requestedImages: string[] = [];

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [resource, id, variant, candidateId] = url.pathname
      .slice(5)
      .split("/");
    const method = request.method();
    if (resource === "tags" && method === "GET") {
      const tags = new Map<string, TagWithCount>();
      for (const pin of pins) {
        for (const tag of pin.tags) {
          const entry = tags.get(tag.name);
          if (entry) entry.pinCount++;
          else tags.set(tag.name, { ...tag, pinCount: 1 });
        }
      }
      return route.fulfill({
        json: {
          tags: [...tags.values()].sort((a, b) => a.name.localeCompare(b.name)),
          totalPins: pins.length,
        },
      });
    }

    if (resource === "pins" && method === "GET") {
      const tags = url.searchParams.getAll("tag");
      const cursor = url.searchParams.get("cursor");
      queries.push({ cursor, tags });
      const start = Number(cursor ?? 0);
      const matching = pins.filter((pin) =>
        tags.every((tag) => pin.tags.some(({ name }) => name === tag)),
      );
      const pageSize = options.pageSize ?? 24;
      const next = start + pageSize;
      return route.fulfill({
        json: {
          pins: matching.slice(start, next),
          nextCursor: matching.length > next ? String(next) : null,
        },
      });
    }

    if (resource === "pins" && id === "bulk-tag" && method === "POST") {
      const { pinIds, label } = bulkTagSchema.parse(request.postDataJSON());
      bulkTags.push({ pinIds, label });
      if (failBulkTag) {
        failBulkTag = false;
        return route.fulfill({
          status: 503,
          json: failure("storage_unavailable", "Try applying this tag again."),
        });
      }
      const name = normalizeTag(label);
      const results = [...new Set(pinIds)].map(
        (id): BulkTagResponse["results"][number] => {
          const index = pins.findIndex((pin) => pin.id === id);
          if (index === -1) return { status: "missing", id };
          const pin = pins[index];
          if (pin.tags.some((tag) => tag.name === name))
            return { status: "already_tagged", pin };
          if (pin.tags.length >= MAX_PIN_TAGS)
            return { status: "at_limit", pin };
          pins[index] = {
            ...pin,
            tags: [...pin.tags, tagFor(label)].sort((a, b) =>
              a.name.localeCompare(b.name),
            ),
            updatedAt: new Date().toISOString(),
          };
          return { status: "added", pin: pins[index] };
        },
      );
      return route.fulfill({ json: { results } });
    }

    if (resource === "pins" && method === "POST") {
      const key = request.headers()["idempotency-key"];
      const raw = request.postData() ?? "";
      if (
        request.headers()["content-type"]?.startsWith("multipart/form-data")
      ) {
        const filename = /filename="([^"]+)"/.exec(raw)?.[1];
        const sourceUrl = /name="sourceUrl"\r\n\r\n(.*?)\r\n/.exec(raw)?.[1];
        attempts.push({ key, filename, sourceUrl });
        if (failUpload && filename === failUpload) {
          failUpload = undefined;
          return route.fulfill({
            status: 503,
            json: failure(
              "storage_unavailable",
              "Storage is temporarily unavailable.",
            ),
          });
        }
        const pin = makePin(1000 + pins.length, {
          note: filename ?? "",
          sourceUrl: sourceUrl ?? null,
        });
        pins.unshift(pin);
        return route.fulfill({ status: 201, json: pin });
      }

      const selection = request.postDataJSON();
      attempts.push({ key, candidateId: selection.candidateId });
      if (failCandidate) {
        failCandidate = false;
        const expired = selection.importId === sampleInspection.importId;
        return route.fulfill({
          status: expired ? 410 : 503,
          json: expired
            ? failure(
                "import_expired",
                "This preview expired. Inspect the link again.",
              )
            : failure(
                "storage_unavailable",
                "Storage is temporarily unavailable.",
              ),
        });
      }
      const incoming = inspectionRequests.at(-1) ?? null;
      const provider = incoming?.includes("spotify.com") ? "spotify" : "web";
      const pin = makePin(2000 + pins.length, {
        note: "",
        sourceUrl: incoming,
        provider,
      });
      pins.unshift(pin);
      return route.fulfill({ status: 201, json: pin });
    }

    if (resource === "pins" && method === "PATCH") {
      const parsed = pinUpdateSchema.safeParse(request.postDataJSON());
      if (!parsed.success) {
        return route.fulfill({
          status: 400,
          json: failure(
            "invalid_request",
            "Send a note, a list of up to 20 tags, or tag changes.",
          ),
        });
      }
      const update = { id, data: parsed.data };
      const attempt = updates.push(update);
      const fails = failUpdate;
      failUpdate = false;
      await options.beforeUpdate?.(update, attempt);
      if (fails) {
        return route.fulfill({
          status: 503,
          json: failure(
            "storage_unavailable",
            "Try saving your changes again.",
          ),
        });
      }
      const index = pins.findIndex((pin) => pin.id === id);
      if (index === -1) {
        return route.fulfill({
          status: 404,
          json: failure("not_found", "This pin was not found."),
        });
      }
      const pin = pins[index];
      const { note, tags, tagChanges } = update.data;
      const saved = new Map(
        (tags?.map(tagFor) ?? pin.tags).map((tag) => [tag.name, tag]),
      );
      for (const name of tagChanges?.remove ?? [])
        saved.delete(normalizeTag(name));
      for (const label of tagChanges?.add ?? []) {
        const tag = tagFor(label);
        saved.set(tag.name, tag);
      }
      if (saved.size > MAX_PIN_TAGS) {
        return route.fulfill({
          status: 400,
          json: failure(
            "invalid_request",
            `Each pin can have up to ${MAX_PIN_TAGS} tags.`,
          ),
        });
      }
      pins[index] = {
        ...pin,
        note: note ?? pin.note,
        tags: [...saved.values()].sort((a, b) => a.name.localeCompare(b.name)),
        updatedAt: new Date().toISOString(),
      };
      return route.fulfill({ json: pins[index] });
    }

    if (resource === "pins" && method === "DELETE") {
      deletions.push(id);
      const index = pins.findIndex((pin) => pin.id === id);
      if (index === -1) {
        return route.fulfill({
          status: 404,
          json: failure("not_found", "This pin was not found."),
        });
      }
      pins.splice(index, 1);
      if (failDelete) {
        failDelete = false;
        return route.fulfill({
          status: 503,
          json: failure(
            "storage_unavailable",
            "Cleanup is temporarily unavailable.",
          ),
        });
      }
      return route.fulfill({ status: 204 });
    }

    if (resource === "imports" && id === "inspect") {
      const { url: sourceUrl } = request.postDataJSON();
      inspectionRequests.push(sourceUrl);
      if (sourceUrl.endsWith("/unavailable")) {
        return route.fulfill({
          status: 422,
          json: failure("import_unavailable", "This page is unavailable."),
        });
      }
      const importId =
        inspectionCount++ === 0 && sourceUrl.includes("spotify.com")
          ? sampleInspection.importId
          : randomUUID();
      const spotify = sourceUrl.includes("spotify.com");
      const result: InspectResponse = {
        ...sampleInspection,
        importId,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        sourceUrl,
        provider: spotify ? "spotify" : "web",
        title: spotify ? "Album cover" : "Design article",
        candidates: Array.from({ length: spotify ? 1 : 3 }, () => {
          const candidateId = randomUUID();
          return {
            id: candidateId,
            previewUrl: `/api/imports/${importId}/candidates/${candidateId}`,
            width: 213,
            height: 320,
          };
        }),
        selectedCandidateId: null,
      };
      if (spotify) result.selectedCandidateId = result.candidates[0].id;
      return route.fulfill({ json: result });
    }

    if (
      resource === "media" ||
      (resource === "imports" && variant === "candidates")
    ) {
      requestedImages.push(url.pathname);
      const index =
        resource === "media"
          ? Number(id.split("-").at(-1)) - 101
          : Number.parseInt(candidateId[0], 16);
      const imageVariant = resource === "media" ? variant : "320";
      return route.fulfill({
        contentType: imageVariant === "original" ? "image/jpeg" : "image/avif",
        body: await imageBytes(Math.max(0, index), imageVariant),
      });
    }

    return route.fulfill({
      status: 404,
      json: failure("not_found", "That resource was not found."),
    });
  });

  return {
    attempts,
    queries,
    updates,
    bulkTags,
    deletions,
    requestedImages,
    inspectionRequests,
    candidateUrl,
  };
}
