import sharp, { type Sharp } from "sharp";
import {
  MAX_IMAGE_BYTES,
  MAX_IMAGE_PIXELS,
  type ImageMime,
} from "../../shared/api";
import { ApiFailure } from "../contracts";

interface ImageInfo {
  width: number;
  height: number;
  mime: ImageMime;
}

interface Thumbnail {
  width: number;
  height: number;
  bytes: Uint8Array<ArrayBuffer>;
}

export interface PreparedImage extends ImageInfo {
  original: Uint8Array<ArrayBuffer>;
  thumbnail320: Thumbnail;
  thumbnail640: Thumbnail;
}

export function imageTooLarge() {
  return new ApiFailure(
    413,
    "image_too_large",
    "Choose an image under 20 MB and at most 40 megapixels.",
  );
}

function unsupportedImage() {
  return new ApiFailure(
    415,
    "unsupported_image",
    "Choose a readable still JPEG, PNG, WebP, or AVIF image.",
  );
}

function readContainer(bytes: Buffer) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  if (bytes.subarray(0, 8).equals(pngSignature)) return "png";
  if (
    bytes.toString("latin1", 0, 4) === "RIFF" &&
    bytes.toString("latin1", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  if (bytes.toString("latin1", 4, 8) === "ftyp") return "heif";
  throw unsupportedImage();
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function hasPngAnimation(bytes: Buffer) {
  // libvips reads the default frame of APNG. The animation control chunk comes
  // before the first frame's image data.
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    if (type === "acTL") return true;
    if (type === "IDAT" || type === "IEND") break;
    offset += bytes.readUInt32BE(offset) + 12;
  }
  return false;
}

function hasAvifAnimation(bytes: Buffer) {
  const size = bytes.readUInt32BE(0);
  const brandStart = size === 1 ? 16 : 8;
  const end =
    size === 1 && bytes.length >= 16 ? Number(bytes.readBigUInt64BE(8)) : size;
  if (bytes.toString("latin1", brandStart, brandStart + 4) === "avis")
    return true;
  for (
    let offset = brandStart + 8;
    offset + 4 <= Math.min(end, bytes.length);
    offset += 4
  ) {
    if (bytes.toString("latin1", offset, offset + 4) === "avis") return true;
  }
  return false;
}

async function inspectImage(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw imageTooLarge();
  const containerBytes = Buffer.from(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  );
  const container = readContainer(containerBytes);
  const image = sharp(bytes, {
    failOn: "warning",
    limitInputPixels: MAX_IMAGE_PIXELS,
  });
  const metadata = await image.metadata();
  if ((metadata.width ?? 0) * (metadata.height ?? 0) > MAX_IMAGE_PIXELS) {
    throw imageTooLarge();
  }
  if (
    metadata.format !== container ||
    (metadata.pages ?? 1) !== 1 ||
    (container === "png" && hasPngAnimation(containerBytes)) ||
    (container === "heif" &&
      (metadata.compression !== "av1" || hasAvifAnimation(containerBytes)))
  ) {
    throw unsupportedImage();
  }
  const { width, height } = metadata.autoOrient;
  if (!width || !height) throw unsupportedImage();
  const mime: ImageMime =
    container === "heif" ? "image/avif" : `image/${container}`;
  return { image, info: { width, height, mime } };
}

function decodeFailure(error: unknown): never {
  if (error instanceof ApiFailure) throw error;
  if (
    error instanceof Error &&
    /pixel limit exceeded|exceeds (?:the )?pixel limit/i.test(error.message)
  ) {
    throw imageTooLarge();
  }
  throw unsupportedImage();
}

export async function validateImage(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<ImageInfo> {
  try {
    const { image, info } = await inspectImage(bytes);
    // Metadata alone accepts files whose pixel stream is truncated or corrupt.
    await image
      .resize({ width: 16, height: 16, fit: "inside", fastShrinkOnLoad: false })
      .raw()
      .toBuffer();
    return info;
  } catch (error) {
    return decodeFailure(error);
  }
}

async function makeThumbnail(image: Sharp, size: number): Promise<Thumbnail> {
  const { data, info } = await image
    .clone()
    .autoOrient()
    .resize({
      width: size,
      height: size,
      fit: "inside",
      withoutEnlargement: true,
      fastShrinkOnLoad: false,
    })
    .avif({ quality: 55, effort: 4 })
    .toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height };
}

export async function prepareImage(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<PreparedImage> {
  try {
    const { image, info } = await inspectImage(bytes);
    const thumbnail640 = await makeThumbnail(image, 640);
    const thumbnail320 = await makeThumbnail(image, 320);
    return { ...info, original: bytes, thumbnail320, thumbnail640 };
  } catch (error) {
    return decodeFailure(error);
  }
}
