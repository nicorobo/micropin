import { expect, test } from "bun:test";
import { uuid } from "./api";
import { idempotencyKeySchema } from "../../shared/api";

test("uuid produces keys the server accepts", () => {
  for (let i = 0; i < 100; i++) {
    const key = uuid();
    expect(idempotencyKeySchema.safeParse(key).success).toBe(true);
  }
  expect(new Set(Array.from({ length: 100 }, uuid)).size).toBe(100);
});
