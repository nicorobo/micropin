import { beforeAll, expect, test } from "bun:test";
import { Hono } from "hono";
import sharp from "sharp";
import { inspectResponseSchema, type ImageMime } from "../../shared/api";
import { ApiFailure } from "../contracts";
import { unavailable } from "./fetch";
import { createImportService, type ImportFetch } from "./index";

type Reply = {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
  finalUrl?: string;
};
type ReplyTable = Record<string, Reply>;

const html = (markup: string, finalUrl?: string): Reply => ({
  bytes: new TextEncoder().encode(markup),
  contentType: "text/html",
  finalUrl,
});
const json = (value: unknown): Reply => ({
  bytes: new TextEncoder().encode(JSON.stringify(value)),
  contentType: "application/json",
});

let red: Reply;
let green: Reply;
let small: Reply;

async function png(
  width: number,
  height: number,
  background: string,
): Promise<Reply> {
  return {
    bytes: await sharp({ create: { width, height, channels: 3, background } })
      .png()
      .toBuffer(),
    contentType: "image/png",
  };
}

beforeAll(async () => {
  [red, green, small] = await Promise.all([
    png(300, 420, "red"),
    png(640, 480, "green"),
    png(3, 3, "red"),
  ]);
});

async function validatePng(bytes: Uint8Array<ArrayBuffer>) {
  try {
    const info = await sharp(bytes).metadata();
    if (info.format !== "png") throw Error("not PNG");
    return {
      width: info.width,
      height: info.height,
      mime: "image/png" as ImageMime,
    };
  } catch {
    throw new ApiFailure(415, "unsupported_image", "Invalid fixture image.");
  }
}

function fixture(
  replies: ReplyTable,
  options?: { now?: () => number; ttlMs?: number; fetch?: ImportFetch },
) {
  const visits: string[] = [];
  const fetch: ImportFetch = async (url, { maxBytes }) => {
    visits.push(url.href);
    const reply = replies[url.href];
    if (!reply) throw unavailable();
    if (reply.bytes.byteLength > maxBytes) {
      throw new ApiFailure(413, "image_too_large", "Too large.");
    }
    return {
      url: reply.finalUrl ? new URL(reply.finalUrl) : url,
      bytes: reply.bytes,
      contentType: reply.contentType,
    };
  };
  const service = createImportService({
    fetch,
    validateImage: validatePng,
    ...options,
  });
  const app = new Hono();
  app.onError((error, c) => {
    if (!(error instanceof ApiFailure)) throw error;
    return c.json(
      { error: { code: error.code, message: error.message } },
      error.status,
    );
  });
  app.route("/api", service.routes);
  const submit = (url: string) =>
    app.request("/api/imports/inspect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
  return {
    app,
    visits,
    resolve: service.resolve,
    submit,
    async inspect(url: string) {
      const response = await submit(url);
      expect(response.status).toBe(200);
      return inspectResponseSchema.parse(await response.json());
    },
  };
}

test("direct image uses validated bytes and provides a same-origin preview", async () => {
  const url = "https://example.net/direct";
  const { app, inspect } = fixture({
    [url]: { ...red, contentType: "application/octet-stream" },
  });
  const result = await inspect(url);
  expect(result).toMatchObject({
    sourceUrl: url,
    provider: "image",
    selectedCandidateId: result.candidates[0].id,
  });
  expect(result.candidates[0]).toMatchObject({ width: 300, height: 420 });
  const preview = await app.request(result.candidates[0].previewUrl);
  expect(preview.status).toBe(200);
  expect(preview.headers.get("content-type")).toBe("image/png");
  expect(preview.headers.get("cache-control")).toBe("no-store");
  expect(preview.headers.get("x-content-type-options")).toBe("nosniff");
  expect(new Uint8Array(await preview.arrayBuffer())).toEqual(
    new Uint8Array(red.bytes),
  );
});

test("corrupt images return an actionable error and oversized inspect requests are rejected", async () => {
  const url = "https://example.net/corrupt";
  const { app, submit } = fixture({
    [url]: { bytes: Uint8Array.of(137, 80, 78, 71), contentType: "image/png" },
  });
  const corrupt = await submit(url);
  expect(corrupt.status).toBe(415);
  expect(await corrupt.json()).toMatchObject({
    error: { code: "unsupported_image" },
  });
  const oversized = await app.request("/api/imports/inspect", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url, extra: "x".repeat(5000) }),
  });
  expect(oversized.status).toBe(400);
});

test("a fallback Open Graph image resolves relative to the final page and is preselected", async () => {
  const url = "https://example.net/source";
  const { inspect, visits } = fixture({
    [url]: html(
      `<meta property="og:title" content="Art &amp; design">
       <meta property="og:image" content="missing.png">
       <meta property="og:image:secure_url" content="cover.png">
       <img src="unrelated.png">`,
      "https://example.net/gallery/index",
    ),
    "https://example.net/gallery/cover.png": green,
  });
  const result = await inspect(url);
  expect(result).toMatchObject({
    sourceUrl: url,
    provider: "web",
    title: "Art & design",
    selectedCandidateId: result.candidates[0].id,
  });
  expect(visits).toEqual([
    url,
    "https://example.net/gallery/missing.png",
    "https://example.net/gallery/cover.png",
  ]);
});

test("an unusable Open Graph image leaves a ranked, deduplicated picture picker even if a title exists", async () => {
  const url = "https://example.net/gallery/index";
  const { inspect, visits } = fixture({
    [url]: html(
      `<title>Gallery</title>
       <meta property="og:image" content="pixel.png">
       <img width="1" height="1" src="../tracking.png">
       <img src="thumbnail.png">
       <picture>
         <source srcset="large.png 1280w, twin.png 640w">
         <img src="fallback.png" srcset="large.png 2x">
       </picture>
       <noscript><img data-src="portrait.png"></noscript>`,
    ),
    "https://example.net/gallery/pixel.png": small,
    "https://example.net/gallery/thumbnail.png": small,
    "https://example.net/gallery/large.png": green,
    "https://example.net/gallery/twin.png": green,
    "https://example.net/gallery/fallback.png": green,
    "https://example.net/gallery/portrait.png": red,
  });
  const result = await inspect(url);
  expect(result.selectedCandidateId).toBeNull();
  expect(result.title).toBe("Gallery");
  expect(result.candidates.map(({ width, height }) => [width, height])).toEqual(
    [
      [640, 480],
      [300, 420],
    ],
  );
  expect(visits.filter((url) => url.endsWith("/large.png"))).toHaveLength(1);
  expect(visits.some((url) => url.includes("tracking"))).toBe(false);
});

function oembed(content: string) {
  const endpoint = new URL("https://open.spotify.com/oembed");
  endpoint.searchParams.set("url", content);
  return endpoint.href;
}

test("Spotify album, track and short track links preserve their source and download the selected cover on save", async () => {
  const album = "https://open.spotify.com/album/album123";
  const track = "https://open.spotify.com/track/track456";
  const shortTrack = "https://spotify.link/share123";
  const albumArt = "https://art.example/album.png";
  const trackArt = "https://art.example/track.png";
  const trackWithQuery = track + "?si=share-information";
  const { inspect, resolve, visits } = fixture({
    [oembed(album)]: json({ title: "Album", thumbnail_url: albumArt }),
    [oembed(track)]: json({ title: "Track", thumbnail_url: trackArt }),
    [shortTrack]: html("", trackWithQuery),
    [albumArt]: red,
    [trackArt]: green,
  });
  for (const [source, title, artUrl, expected] of [
    [album, "Album", albumArt, red],
    [trackWithQuery, "Track", trackArt, green],
    [shortTrack, "Track", trackArt, green],
  ] as const) {
    const result = await inspect(source);
    expect(result).toMatchObject({
      sourceUrl: source,
      provider: "spotify",
      title,
      selectedCandidateId: result.candidates[0].id,
    });
    const saved = await resolve(result.importId, result.candidates[0].id);
    expect(saved).toMatchObject({
      sourceUrl: source,
      provider: "spotify",
      bytes: expected.bytes,
    });
    expect(visits.at(-1)).toBe(artUrl);
  }
  expect(visits.filter((url) => url === albumArt)).toHaveLength(2);
  expect(visits.filter((url) => url === trackArt)).toHaveLength(4);
});

test("Spotify with missing art supplies a source and allows manual attachment", async () => {
  const source = "https://open.spotify.com/track/missing";
  const { inspect } = fixture({
    [oembed(source)]: json({ title: "Track without art", thumbnail_url: null }),
  });
  expect(await inspect(source)).toMatchObject({
    sourceUrl: source,
    title: "Track without art",
    provider: "spotify",
    selectedCandidateId: null,
    candidates: [],
  });
});

test("Bandcamp uses release metadata and uses the parent album cover for a track without art", async () => {
  const album = "https://artist.bandcamp.com/album/release";
  const track = "https://artist.bandcamp.com/track/song";
  const trackWithArt = "https://artist.bandcamp.com/track/standalone";
  const cover = "https://art.example/album.png";
  const standaloneCover = "https://art.example/track.png";
  const { inspect, resolve, visits } = fixture({
    [album]: html(
      `<meta property="og:image" content="${cover}"><title>Release</title>`,
    ),
    [track]: html(
      `<title>Song</title><a href="/album/another">Other release</a><a class="fromAlbum" href="/album/release">Parent release</a>`,
    ),
    [trackWithArt]: html(
      `<meta property="og:image" content="${standaloneCover}"><title>Standalone track</title>`,
    ),
    [cover]: red,
    [standaloneCover]: green,
  });
  for (const [source, title, expected] of [
    [album, "Release", red],
    [track, "Song", red],
    [trackWithArt, "Standalone track", green],
  ] as const) {
    const result = await inspect(source);
    expect(result).toMatchObject({
      sourceUrl: source,
      provider: "bandcamp",
      title,
      selectedCandidateId: result.candidates[0].id,
    });
    expect(
      await resolve(result.importId, result.candidates[0].id),
    ).toMatchObject({ sourceUrl: source, bytes: expected.bytes });
  }
  expect(visits.filter((url) => url === album)).toHaveLength(2);
});

test("an inspection cannot save another session's candidate, changed bytes or an expired preview", async () => {
  const url = "https://example.net/image.png";
  let time = 0;
  const assets = { [url]: red };
  const { app, inspect, resolve } = fixture(assets, {
    now: () => time,
    ttlMs: 20,
  });
  const first = await inspect(url);
  const second = await inspect(url);
  await expect(
    resolve(first.importId, second.candidates[0].id),
  ).rejects.toMatchObject({ code: "candidate_unavailable" });

  assets[url] = green;
  await expect(
    resolve(first.importId, first.candidates[0].id),
  ).rejects.toMatchObject({ code: "candidate_unavailable" });

  time = 25;
  const response = await app.request(first.candidates[0].previewUrl);
  expect(response.status).toBe(410);
  expect(await response.json()).toMatchObject({
    error: { code: "import_expired" },
  });
  await expect(
    resolve(second.importId, second.candidates[0].id),
  ).rejects.toMatchObject({ code: "import_expired" });
});

test("only three inspections or save downloads are active at once", async () => {
  let count = 0;
  const entered = Promise.withResolvers<void>();
  const complete = Promise.withResolvers<void>();
  const { submit } = fixture(
    {},
    {
      async fetch(url) {
        count++;
        if (count === 3) entered.resolve();
        await complete.promise;
        return { url, ...red };
      },
    },
  );
  const active = [0, 1, 2].map((index) =>
    submit(`https://example.net/${index}`),
  );
  await entered.promise;
  const response = await submit("https://example.net/four");
  expect(response.status).toBe(429);
  complete.resolve();
  expect((await Promise.all(active)).map(({ status }) => status)).toEqual([
    200, 200, 200,
  ]);
});
