import assert from "node:assert/strict";
import { createImportService } from "../server/imports";
import { validateImage } from "../server/media/image";
import { inspectResponseSchema } from "../shared/api";

export const liveProviderSamples = [
  ["Spotify album", "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy"],
  ["Spotify track", "https://open.spotify.com/track/11dFghVXANMlKmJXsNCbNl"],
  ["Spotify short", "https://spotify.link/44WPjl4xMXb"],
  ["Bandcamp album", "https://carpenterbrut.bandcamp.com/album/trilogy"],
  ["Bandcamp track", "https://carpenterbrut.bandcamp.com/track/turbo-killer"],
];

if (import.meta.main) {
  const service = createImportService({ validateImage });
  for (const [label, url] of liveProviderSamples) {
    const response = await service.routes.request("/imports/inspect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    assert.equal(
      response.status,
      200,
      `${label}: expected a successful inspection`,
    );
    const result = inspectResponseSchema.parse(await response.json());
    assert.equal(result.sourceUrl, url);
    const candidate = result.candidates.find(
      ({ id }) => id === result.selectedCandidateId,
    );
    assert(candidate, `${label}: no selected artwork`);
    const preview = await service.routes.request(candidate.previewUrl.slice(4));
    assert(preview.ok);
    const image = await service.resolve(result.importId, candidate.id);
    const { width, height, mime } = await validateImage(image.bytes);
    assert.equal(image.sourceUrl, url);
    assert.equal(width, candidate.width);
    assert.equal(height, candidate.height);
    assert.equal(preview.headers.get("Content-Type"), mime);
    console.log(
      `${label}: ${width}×${height} ${mime} (${image.bytes.byteLength} bytes)`,
    );
  }
}
