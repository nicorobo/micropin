import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { MAX_IMAGE_BYTES } from "../shared/api";
import { createApp } from "../server/app";
import { ApiFailure } from "../server/contracts";
import { openDatabase } from "../server/db";
import { createImportService, type ImportFetch } from "../server/imports";
import { createPinRoutes, LocalStorage } from "../server/media";
import { validateImage } from "../server/media/image";

const port = Number(process.env.MICROPIN_CONNECTED_PORT ?? 4319);
const directory = await mkdtemp(join(tmpdir(), "micropin-browser-"));
const db = openDatabase(join(directory, "fixture.sqlite"));
const storage = new LocalStorage(join(directory, "images"));
const jpg = new Uint8Array(
  await sharp({
    create: { width: 800, height: 1100, channels: 3, background: "#354b54" },
  })
    .jpeg()
    .toBuffer(),
);
const png = new Uint8Array(
  await sharp({
    create: { width: 497, height: 312, channels: 3, background: "#aa5a28" },
  })
    .png()
    .toBuffer(),
);
const encoder = new TextEncoder();
let spotifyOnline = true;

const fixtureFetch: ImportFetch = async (url) => {
  const response = (
    contentType: string,
    body: string | Uint8Array<ArrayBuffer>,
  ) => ({
    url,
    contentType,
    bytes: typeof body === "string" ? encoder.encode(body) : body,
  });
  if (
    url.hostname === "open.spotify.com" &&
    url.pathname === "/oembed" &&
    spotifyOnline
  ) {
    return response(
      "application/json",
      JSON.stringify({
        provider_name: "Spotify",
        title: "Fixture cover",
        thumbnail_url: "https://i.scdn.co/image/micropin-fixture",
      }),
    );
  }
  if (
    url.hostname === "i.scdn.co" &&
    url.pathname === "/image/micropin-fixture" &&
    spotifyOnline
  ) {
    return response("image/jpeg", jpg);
  }
  if (url.hostname === "catalog.example") {
    if (url.pathname === "/archive") {
      return response(
        "text/html",
        '<html><head><meta property="og:title" content="Art archive"></head><body><img src="/art.jpg"><img src="/art.png"></body></html>',
      );
    }
    if (url.pathname === "/art.jpg") return response("image/jpeg", jpg);
    if (url.pathname === "/art.png") return response("image/png", png);
  }
  if (url.hostname === "fixture.bandcamp.com") {
    if (url.pathname === "/album/release") {
      return response(
        "text/html",
        '<meta property="og:title" content="Our release"><meta property="og:image" content="https://catalog.example/art.png">',
      );
    }
    if (url.pathname === "/track/song") {
      return response(
        "text/html",
        '<meta property="og:title" content="Our song"><link rel="canonical" href="https://fixture.bandcamp.com/track/song"><a href="/album/release">Our release</a>',
      );
    }
  }
  throw new ApiFailure(
    502,
    "import_unavailable",
    "The fixture provider is unavailable.",
  );
};

const imports = createImportService({ fetch: fixtureFetch, validateImage });
const app = createApp({
  port,
  importRoutes: imports.routes,
  pinRoutes: createPinRoutes({ db, storage, resolveImport: imports.resolve }),
});
const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  maxRequestBodySize: MAX_IMAGE_BYTES + 64 * 1024,
  fetch(request) {
    if (
      request.method === "POST" &&
      new URL(request.url).pathname === "/__test/spotify/offline"
    ) {
      spotifyOnline = false;
      return new Response(null, { status: 204 });
    }
    return app.fetch(request);
  },
});
process.once("SIGTERM", async () => {
  await server.stop();
  db.close();
  await rm(directory, { recursive: true, force: true });
});
