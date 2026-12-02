import { expect, test } from "bun:test";
import sharp from "sharp";
import { MAX_IMAGE_BYTES } from "../../shared/api";
import { prepareImage, validateImage } from "./image";

const create = {
  width: 60,
  height: 40,
  channels: 3,
  background: "#436a7e",
} as const;

test("detects JPEG, PNG, WebP, and AVIF by bytes and keeps small dimensions", async () => {
  const formats = [
    ["jpeg", "image/jpeg"],
    ["png", "image/png"],
    ["webp", "image/webp"],
    ["avif", "image/avif"],
  ] as const;
  for (const [format, mime] of formats) {
    const bytes = await sharp({ create }).toFormat(format).toBuffer();
    const parsed = await validateImage(bytes);
    expect(parsed).toEqual({ width: 60, height: 40, mime });
    const image = await prepareImage(bytes);
    expect(image.original).toEqual(bytes);
    for (const thumbnail of [image.thumbnail320, image.thumbnail640]) {
      const info = await sharp(thumbnail.bytes).metadata();
      expect([info.compression, info.width, info.height]).toEqual([
        "av1",
        60,
        40,
      ]);
    }
  }
});

test("rejects corrupt, animated, unsupported, or oversized images", async () => {
  const jpeg = await sharp({ create }).jpeg().toBuffer();
  const truncated = jpeg.subarray(0, jpeg.length - 10);
  expect((await sharp(truncated).metadata()).format).toBe("jpeg");
  await expect(validateImage(truncated)).rejects.toMatchObject({
    code: "unsupported_image",
  });
  await expect(prepareImage(truncated)).rejects.toMatchObject({
    code: "unsupported_image",
  });

  const first = await sharp({ create }).png().toBuffer();
  const second = await sharp({ create: { ...create, background: "#cc5533" } })
    .png()
    .toBuffer();
  const animated = await sharp([first, second], { join: { animated: true } })
    .webp()
    .toBuffer();
  expect((await sharp(animated).metadata()).pages).toBe(2);
  await expect(validateImage(animated)).rejects.toMatchObject({
    code: "unsupported_image",
  });
  await expect(validateImage(Buffer.from("<svg/>"))).rejects.toMatchObject({
    code: "unsupported_image",
  });

  const oversizedPixels = Buffer.from(first);
  oversizedPixels.writeUInt32BE(10_000, 16);
  oversizedPixels.writeUInt32BE(4_001, 20);
  oversizedPixels.writeUInt32BE(
    Bun.hash.crc32(oversizedPixels.subarray(12, 29)),
    29,
  );
  await expect(validateImage(oversizedPixels)).rejects.toMatchObject({
    code: "image_too_large",
  });
  await expect(
    validateImage(new Uint8Array(MAX_IMAGE_BYTES + 1)),
  ).rejects.toMatchObject({ code: "image_too_large" });
});
