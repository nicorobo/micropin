import assert from "node:assert/strict";
import sharp from "sharp";

const encoded = await sharp({
  create: { width: 400, height: 800, channels: 3, background: "#446688" },
})
  .resize({ width: 320, height: 320, fit: "inside" })
  .avif()
  .toBuffer();
const info = await sharp(encoded).metadata();
assert.equal(info.compression, "av1");
assert.equal(info.width, 160);
assert.equal(info.height, 320);
console.log(
  `Encoded ${info.width}×${info.height} AVIF (${encoded.length} bytes)`,
);
