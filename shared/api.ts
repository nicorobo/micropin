import { z } from "zod";

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 40_000_000;
export const THUMBNAIL_SIZES = [320, 640] as const;
export const DEFAULT_PAGE_SIZE = 24;
export const MAX_PAGE_SIZE = 60;
export const MAX_TAG_FILTERS = 20;
export const MAX_PIN_TAGS = 20;
export const MAX_NOTE_LENGTH = 10_000;

const id = z.uuid();
const timestamp = z.iso.datetime();
const dimension = z.number().int().positive();
const apiPath = z.string().regex(/^\/api\/(?:media|imports)\/[a-z0-9/-]+$/i);
const note = z.string().max(MAX_NOTE_LENGTH);
export const sourceUrlSchema = z
  .url({ protocol: /^https?$/ })
  .max(2048)
  .refine((value) => {
    const url = URL.parse(value);
    return Boolean(url && !url.username && !url.password);
  }, "Use a public HTTP or HTTPS URL without credentials.");
export const tagNameSchema = z.string().trim().min(1).max(1024);
export const tagLabelSchema = z.string().trim().min(1).max(48);
export const tagLabelsSchema = z.array(tagLabelSchema).max(MAX_PIN_TAGS);
export function normalizeTag(label: string): string {
  return label.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}
export const imageMimeSchema = z.enum([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);
export const providerSchema = z.enum(["spotify", "bandcamp", "web", "image"]);
export const tagSchema = z.object({
  name: tagNameSchema,
  label: tagLabelSchema,
});
const tagWithCountSchema = tagSchema.extend({
  pinCount: z.number().int().nonnegative(),
});
export const mediaSchema = z.object({
  original: z.object({
    url: apiPath,
    width: dimension,
    height: dimension,
    mime: imageMimeSchema,
    bytes: dimension,
  }),
  thumbnails: z
    .array(
      z.object({
        url: apiPath,
        width: dimension,
        height: dimension,
        size: z.union([z.literal(320), z.literal(640)]),
        mime: z.literal("image/avif"),
      }),
    )
    .length(2),
});

export const pinSchema = z.object({
  id,
  createdAt: timestamp,
  updatedAt: timestamp,
  sourceUrl: sourceUrlSchema.nullable(),
  provider: providerSchema.nullable(),
  note,
  tags: z.array(tagSchema),
  media: mediaSchema,
});
export const pinPageSchema = z.object({
  pins: z.array(pinSchema),
  nextCursor: z.string().nullable(),
});
export const tagListSchema = z.object({
  tags: z.array(tagWithCountSchema),
  totalPins: z.number().int().nonnegative(),
});
export const pageQuerySchema = z.object({
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE),
  tags: z.array(tagNameSchema).max(MAX_TAG_FILTERS).default([]),
});
const tagChangesSchema = z
  .object({
    add: tagLabelsSchema,
    remove: z.array(tagNameSchema),
  })
  .strict()
  .refine(({ add, remove }) => add.length > 0 || remove.length > 0);

export const pinUpdateSchema = z
  .object({
    note: note.optional(),
    tags: tagLabelsSchema.optional(),
    tagChanges: tagChangesSchema.optional(),
  })
  .strict()
  .refine(
    ({ tags, tagChanges }) => tags === undefined || tagChanges === undefined,
  )
  .refine(
    ({ note, tags, tagChanges }) =>
      note !== undefined || tags !== undefined || tagChanges !== undefined,
  );
export const bulkTagSchema = z
  .object({ pinIds: z.array(id).min(1), label: tagLabelSchema })
  .strict();
export const bulkTagResponseSchema = z.object({
  results: z.array(
    z.discriminatedUnion("status", [
      z.object({ status: z.literal("missing"), id }),
      z.object({
        status: z.enum(["added", "already_tagged", "at_limit"]),
        pin: pinSchema,
      }),
    ]),
  ),
});
export const idempotencyKeySchema = id;
export const uploadFieldsSchema = z.object({
  sourceUrl: sourceUrlSchema.optional(),
});
export const importSelectionSchema = z
  .object({ importId: id, candidateId: id })
  .strict();
export const inspectRequestSchema = z.object({ url: sourceUrlSchema }).strict();
export const candidateSchema = z.object({
  id,
  previewUrl: apiPath,
  width: dimension,
  height: dimension,
});
export const inspectResponseSchema = z.object({
  importId: id,
  expiresAt: timestamp,
  sourceUrl: sourceUrlSchema,
  provider: providerSchema,
  title: z.string().nullable(),
  candidates: z.array(candidateSchema),
  selectedCandidateId: id.nullable(),
});
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum([
      "invalid_request",
      "invalid_origin",
      "not_found",
      "invalid_cursor",
      "unsupported_image",
      "image_too_large",
      "storage_unavailable",
      "idempotency_conflict",
      "blocked_url",
      "import_unavailable",
      "import_expired",
      "candidate_unavailable",
      "rate_limited",
      "internal_error",
    ]),
    message: z.string(),
  }),
});

export type Pin = z.infer<typeof pinSchema>;
export type PinPage = z.infer<typeof pinPageSchema>;
export type Tag = z.infer<typeof tagSchema>;
export type TagWithCount = z.infer<typeof tagWithCountSchema>;
export type ImageMime = z.infer<typeof imageMimeSchema>;
export type Provider = z.infer<typeof providerSchema>;
export type PinUpdate = z.infer<typeof pinUpdateSchema>;
export type TagChanges = z.infer<typeof tagChangesSchema>;
export type BulkTagResponse = z.infer<typeof bulkTagResponseSchema>;
export type InspectResponse = z.infer<typeof inspectResponseSchema>;
export type ApiError = z.infer<typeof apiErrorSchema>;
