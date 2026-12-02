import { parse, type DefaultTreeAdapterTypes } from "parse5";

const decoder = new TextDecoder();
const ARTWORK_KEYS = new Set([
  "og:image",
  "og:image:url",
  "og:image:secure_url",
]);
const NON_CONTENT =
  /(?:^|[\W_])(?:icon|favicon|sprite|tracking|pixel|spacer|logo|avatar)(?:[\W_]|$)/i;

type Element = DefaultTreeAdapterTypes.Element;

interface ImageLink {
  value: string;
  score: number;
}

interface PageMetadata {
  title: string | null;
  openGraphImages: string[];
  releaseImages: string[];
  images: ImageLink[];
  releases: string[];
  hasBandcampMarkup: boolean;
}

function attributes(element: Element) {
  return Object.fromEntries(
    element.attrs.map(({ name, value }) => [name, value]),
  );
}

function* elements(
  root: DefaultTreeAdapterTypes.ParentNode,
): Iterable<Element> {
  const pending = [...root.childNodes].reverse();
  while (pending.length > 0) {
    const node = pending.pop()!;
    if ("tagName" in node) yield node;
    if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) {
        pending.push(node.childNodes[i]);
      }
    }
  }
}

function imageLinksFromSet(srcset: string): ImageLink[] {
  const links: ImageLink[] = [];
  let remaining = srcset.slice(0, 8192);
  while (remaining) {
    const start = remaining.match(/^[,\s]*([^\s]+)/);
    if (!start) break;
    const token = start[1];
    remaining = remaining.slice(start[0].length);
    if (token.endsWith(",")) {
      links.push({ value: token.replace(/,+$/, ""), score: 0 });
      continue;
    }
    const next = remaining.indexOf(",");
    const descriptor = (next < 0 ? remaining : remaining.slice(0, next)).trim();
    remaining = next < 0 ? "" : remaining.slice(next + 1);
    const width = descriptor.match(/^(\d+)w$/)?.[1];
    const density = descriptor.match(/^(\d*\.?\d+)x$/)?.[1];
    const score = width
      ? Math.min(Number(width), 2400)
      : Math.min(Number(density ?? 1), 4) * 200;
    if (!descriptor || width || density) links.push({ value: token, score });
  }
  return links;
}

function collectImages(
  element: Element,
  attrs: Record<string, string>,
): ImageLink[] {
  const width = Number.parseInt(attrs.width ?? "", 10);
  const height = Number.parseInt(attrs.height ?? "", 10);
  if ((width > 0 && width < 32) || (height > 0 && height < 32)) return [];
  const preferredArea = Number.isFinite(width * height)
    ? Math.min((width * height) / 1000, 1200)
    : 0;
  const decoration = NON_CONTENT.test(
    (attrs.id ?? "") + " " + (attrs.class ?? ""),
  )
    ? 3000
    : 0;
  const candidates: ImageLink[] = [];
  for (const set of [attrs["data-srcset"], attrs.srcset]) {
    if (set) candidates.push(...imageLinksFromSet(set));
  }
  if (element.tagName === "img") {
    for (const src of [attrs["data-src"], attrs["data-original"], attrs.src]) {
      if (src) candidates.push({ value: src, score: 200 });
    }
  }
  return candidates.map(({ value, score }) => ({
    value,
    score:
      score + preferredArea - decoration - (NON_CONTENT.test(value) ? 3000 : 0),
  }));
}

function cleanText(value: string) {
  return value.replace(/\s+/gu, " ").trim().slice(0, 250);
}

export function looksLikeHtml(bytes: Uint8Array<ArrayBuffer>) {
  return decoder.decode(bytes.subarray(0, 512)).trimStart().startsWith("<");
}

export function readPage(bytes: Uint8Array<ArrayBuffer>): PageMetadata {
  const root = parse(decoder.decode(bytes), { scriptingEnabled: false });
  let title = "";
  let openGraphTitle = "";
  let hasBandcampMarkup = false;
  const openGraphImages: string[] = [];
  const releaseImages: string[] = [];
  const images: ImageLink[] = [];
  const releases: string[] = [];
  let parentRelease: string | undefined;

  for (const element of elements(root)) {
    const attrs = attributes(element);
    switch (element.tagName) {
      case "title":
        title ||= cleanText(
          element.childNodes
            .map((node) => ("value" in node ? node.value : ""))
            .join(""),
        );
        break;
      case "meta": {
        const key = (
          attrs.property ??
          attrs.name ??
          attrs.itemprop ??
          ""
        ).toLowerCase();
        const content = attrs.content?.trim();
        if (!content) break;
        if (ARTWORK_KEYS.has(key)) openGraphImages.push(content);
        if (key === "og:title") openGraphTitle ||= cleanText(content);
        if (key === "twitter:image" || key === "image")
          releaseImages.push(content);
        if (key === "generator" && /^bandcamp\b/i.test(content))
          hasBandcampMarkup = true;
        break;
      }
      case "script":
        if (attrs["data-tralbum"]) hasBandcampMarkup = true;
        break;
      case "a":
        if (attrs.href) {
          const isRelease = (attrs.class ?? "")
            .split(/\s+/)
            .includes("fromAlbum");
          if (isRelease) parentRelease ??= attrs.href;
          else if (/(?:^|\/)album\//.test(attrs.href))
            releases.push(attrs.href);
        }
        break;
      case "img":
        images.push(...collectImages(element, attrs));
        break;
      case "source":
        if (
          element.parentNode &&
          "tagName" in element.parentNode &&
          element.parentNode.tagName === "picture"
        ) {
          images.push(...collectImages(element, attrs));
        }
        break;
    }
  }

  images.sort((a, b) => b.score - a.score);
  if (parentRelease) releases.unshift(parentRelease);
  return {
    title: openGraphTitle || title || null,
    openGraphImages,
    releaseImages,
    images,
    releases,
    hasBandcampMarkup,
  };
}
