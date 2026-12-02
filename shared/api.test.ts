import { expect, test } from "bun:test";
import {
  apiErrorSchema,
  inspectResponseSchema,
  normalizeTag,
  pageQuerySchema,
  pinPageSchema,
  sourceUrlSchema,
  tagListSchema,
} from "./api";
import {
  sampleExpired,
  sampleInspection,
  samplePage,
  sampleTags,
} from "./fixtures";

test("all sample responses satisfy the shared schemas", () => {
  expect(pinPageSchema.parse(samplePage)).toEqual(samplePage);
  expect(inspectResponseSchema.parse(sampleInspection)).toEqual(
    sampleInspection,
  );
  const tags = sampleTags.map((tag) => ({ ...tag, pinCount: 1 }));
  const tagList = { tags, totalPins: 1 };
  expect(tagListSchema.parse(tagList)).toEqual(tagList);
  expect(apiErrorSchema.parse(sampleExpired)).toEqual(sampleExpired);
});

test("tag normalization folds case, spacing and compatibility characters", () => {
  expect(normalizeTag("  Ａlbum   Art ")).toBe("album art");
});

test("filters accept normalized forms that are longer than the display label", () => {
  const name = normalizeTag("㍿".repeat(48));
  expect(pageQuerySchema.parse({ tags: [name] }).tags).toEqual([name]);
});

test("source links accept HTTP(S) without credentials", () => {
  expect(sourceUrlSchema.safeParse("https://example.com/art").success).toBe(
    true,
  );
  expect(
    sourceUrlSchema.safeParse("https://user@example.com/art").success,
  ).toBe(false);
  expect(sourceUrlSchema.safeParse("javascript:alert(1)").success).toBe(false);
});
