import { createHash } from "node:crypto";
import {
  MAX_IMAGE_BYTES,
  type ImageMime,
  type Provider,
} from "../../shared/api";
import { ApiFailure } from "../contracts";
import { unavailable, type ImportFetch } from "./fetch";
import { looksLikeHtml, readPage } from "./html";

const MAX_CANDIDATES = 8;
const MAX_CANDIDATE_DOWNLOADS = 12;
const MAX_DOCUMENT_BYTES = 1024 * 1024;
const MAX_PREVIEW_BYTES = 30 * 1024 * 1024;
const spotifyHosts = new Set(["open.spotify.com", "play.spotify.com"]);
const spotifyShortHosts = new Set(["spotify.link", "spoti.fi"]);
const decoder = new TextDecoder();

interface ImageInfo {
  width: number;
  height: number;
  mime: ImageMime;
}

export interface Candidate extends ImageInfo {
  downloadUrl: URL;
  bytes: Uint8Array<ArrayBuffer>;
  digest: string;
}

export type ValidateImage = (
  bytes: Uint8Array<ArrayBuffer>,
) => Promise<ImageInfo>;

interface DiscoveryOptions {
  fetch: ImportFetch;
  validateImage: ValidateImage;
  signal: AbortSignal;
}

interface Discovery {
  provider: Provider;
  title: string | null;
  candidates: Candidate[];
  preselected: boolean;
}

export function digest(bytes: Uint8Array<ArrayBuffer>) {
  return createHash("sha256").update(bytes).digest("hex");
}

function unsupported() {
  return new ApiFailure(
    415,
    "unsupported_image",
    "Use a JPEG, PNG, WebP or AVIF still image.",
  );
}

function spotifyContent(url: URL): URL | null {
  if (!spotifyHosts.has(url.hostname.replace(/\.$/, ""))) return null;
  const path = url.pathname.match(
    /^\/(?:intl-[a-z0-9-]+\/)?(?:embed\/)?(album|track)\/([a-zA-Z0-9]+)\/?$/,
  );
  return path
    ? new URL(`https://open.spotify.com/${path[1]}/${path[2]}`)
    : null;
}

function webUrls(values: string[], relativeTo: URL): URL[] {
  const unique = new Map<string, URL>();
  for (const value of values) {
    const url = URL.parse(value.trim(), relativeTo);
    if (
      !url ||
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      continue;
    url.hash = "";
    unique.set(url.href, url);
  }
  return Array.from(unique.values());
}

async function inspectImage(
  downloadUrl: URL,
  bytes: Uint8Array<ArrayBuffer>,
  validate: ValidateImage,
): Promise<Candidate> {
  const info = await validate(bytes);
  return { ...info, downloadUrl, bytes, digest: digest(bytes) };
}

async function bestImages(
  urls: URL[],
  options: DiscoveryOptions,
  pickOne: boolean,
): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  const seen = new Set();
  let remaining = MAX_PREVIEW_BYTES;
  for (const url of urls.slice(0, MAX_CANDIDATE_DOWNLOADS)) {
    if (options.signal.aborted || remaining < 1024) break;
    try {
      const { bytes } = await options.fetch(url, {
        maxBytes: Math.min(MAX_IMAGE_BYTES, remaining),
        signal: options.signal,
      });
      const candidate = await inspectImage(url, bytes, options.validateImage);
      if (
        Math.min(candidate.width, candidate.height) < (pickOne ? 24 : 40) ||
        seen.has(candidate.digest)
      )
        continue;
      candidates.push(candidate);
      remaining -= bytes.byteLength;
      seen.add(candidate.digest);
      if (pickOne || candidates.length === MAX_CANDIDATES) break;
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
    }
  }
  return candidates;
}

async function spotify(
  url: URL,
  options: DiscoveryOptions,
): Promise<Discovery> {
  const result: Discovery = {
    provider: "spotify",
    title: null,
    candidates: [],
    preselected: true,
  };
  const endpoint = new URL("https://open.spotify.com/oembed");
  endpoint.searchParams.set("url", url.href);
  try {
    const { bytes } = await options.fetch(endpoint, {
      maxBytes: 32 * 1024,
      signal: options.signal,
    });
    const meta: unknown = JSON.parse(decoder.decode(bytes));
    if (!meta || typeof meta !== "object") return result;
    if ("title" in meta && typeof meta.title === "string")
      result.title = meta.title.slice(0, 250).trim() || null;
    if ("thumbnail_url" in meta && typeof meta.thumbnail_url === "string") {
      result.candidates = await bestImages(
        webUrls([meta.thumbnail_url], endpoint),
        options,
        true,
      );
    }
  } catch (error) {
    if (!(error instanceof ApiFailure || error instanceof SyntaxError))
      throw error;
  }
  return result;
}

function bandcampHost(url: URL) {
  return (
    url.hostname === "bandcamp.com" || url.hostname.endsWith(".bandcamp.com")
  );
}

function releasePage(url: URL) {
  return /^\/(?:album|track)\/[^/]+\/?$/.test(url.pathname);
}

async function inspectBandcamp(
  url: URL,
  page: ReturnType<typeof readPage>,
  options: DiscoveryOptions,
): Promise<Discovery> {
  const result: Discovery = {
    provider: "bandcamp",
    title: page.title,
    candidates: await bestImages(
      webUrls([...page.openGraphImages, ...page.releaseImages], url),
      options,
      true,
    ),
    preselected: true,
  };
  if (result.candidates.length || !url.pathname.startsWith("/track/"))
    return result;
  const release = webUrls(page.releases, url).find(
    (link) => link.origin === url.origin && link.pathname.startsWith("/album/"),
  );
  if (!release) return result;
  try {
    const parent = await options.fetch(release, {
      maxBytes: MAX_DOCUMENT_BYTES,
      signal: options.signal,
    });
    const metadata = readPage(parent.bytes);
    result.candidates = await bestImages(
      webUrls(
        [...metadata.openGraphImages, ...metadata.releaseImages],
        parent.url,
      ),
      options,
      true,
    );
  } catch (error) {
    if (!(error instanceof ApiFailure)) throw error;
  }
  return result;
}

export async function discover(
  source: URL,
  options: DiscoveryOptions,
): Promise<Discovery> {
  const content = spotifyContent(source);
  if (content) return spotify(content, options);

  const isSpotifyShort = spotifyShortHosts.has(
    source.hostname.replace(/\.$/, ""),
  );
  let loaded: Awaited<ReturnType<ImportFetch>>;
  try {
    loaded = await options.fetch(source, {
      maxBytes: MAX_IMAGE_BYTES,
      signal: options.signal,
    });
  } catch (error) {
    if (
      isSpotifyShort &&
      error instanceof ApiFailure &&
      error.code !== "blocked_url"
    ) {
      return spotify(source, options);
    }
    throw error;
  }
  const redirectedContent = spotifyContent(loaded.url);
  if (redirectedContent) return spotify(redirectedContent, options);
  if (isSpotifyShort) return spotify(source, options);

  if (!looksLikeHtml(loaded.bytes)) {
    try {
      const candidate = await inspectImage(
        source,
        loaded.bytes,
        options.validateImage,
      );
      return {
        provider: "image",
        title: null,
        candidates: [candidate],
        preselected: true,
      };
    } catch (error) {
      if (
        !(error instanceof ApiFailure && error.code === "unsupported_image") ||
        !loaded.contentType.includes("html")
      ) {
        throw error;
      }
    }
  }
  if (loaded.contentType.startsWith("image/")) throw unsupported();
  if (loaded.bytes.byteLength > MAX_DOCUMENT_BYTES) throw unavailable();

  const page = readPage(loaded.bytes);
  if (
    releasePage(loaded.url) &&
    (bandcampHost(loaded.url) || page.hasBandcampMarkup)
  ) {
    return inspectBandcamp(loaded.url, page, options);
  }
  const openGraph = await bestImages(
    webUrls(page.openGraphImages, loaded.url),
    options,
    true,
  );
  if (openGraph.length)
    return {
      provider: "web",
      title: page.title,
      candidates: openGraph,
      preselected: true,
    };

  const candidates = await bestImages(
    webUrls(
      page.images
        .filter(({ score }) => score > -1000)
        .map(({ value }) => value),
      loaded.url,
    ),
    options,
    false,
  );
  return { provider: "web", title: page.title, candidates, preselected: false };
}
