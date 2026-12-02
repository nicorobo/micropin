import { lookup } from "node:dns/promises";
import { request as requestHttp } from "node:http";
import { request as requestHttps } from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { ApiFailure } from "../contracts";

const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_HTML_BYTES = 1024 * 1024;
const globalIpv6 = ipaddr.IPv6.parse("2000::");
const redirects = new Set([301, 302, 303, 307, 308]);

interface FetchOptions {
  maxBytes: number;
  signal: AbortSignal;
}

interface LoadedBody {
  contentType: string;
  bytes: Uint8Array<ArrayBuffer>;
}

export type ImportFetch = (
  url: URL,
  options: FetchOptions,
) => Promise<LoadedBody & { url: URL }>;

interface HopOptions extends FetchOptions {
  url: URL;
  address: string;
}

type Lookup = (hostname: string) => Promise<string[]>;
type RequestHop = (
  input: HopOptions,
) => Promise<LoadedBody | { location: string }>;

export function unavailable() {
  return new ApiFailure(
    422,
    "import_unavailable",
    "This page could not be read. Try again or attach an image.",
  );
}

function blocked() {
  return new ApiFailure(400, "blocked_url", "Use a public HTTP or HTTPS URL.");
}

function tooLarge() {
  return new ApiFailure(
    413,
    "image_too_large",
    "This download exceeds the import size limit. Try a smaller image.",
  );
}

function hostnameOf(url: URL) {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

function validateDestination(url: URL) {
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.href.length > 4096
  ) {
    throw blocked();
  }
  const hostname = hostnameOf(url);
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    (!isIP(hostname) && !hostname.includes("."))
  ) {
    throw blocked();
  }
  return hostname;
}

function isPublicAddress(address: string) {
  if (!isIP(address) || address.includes("%")) return false;
  if (ipaddr.IPv4.isValid(address)) {
    return ipaddr.IPv4.parse(address).range() === "unicast";
  }
  const ipv6 = ipaddr.IPv6.parse(address);
  return ipv6.range() === "unicast" && ipv6.match(globalIpv6, 3);
}

async function systemLookup(hostname: string) {
  const records = await lookup(hostname, { all: true, order: "ipv4first" });
  return records.map(({ address }) => address);
}

async function withAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw unavailable();
  let abort: () => void = () => {};
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        abort = () => reject(unavailable());
        signal.addEventListener("abort", abort, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

function requestHop({
  url,
  address,
  maxBytes,
  signal,
}: HopOptions): ReturnType<RequestHop> {
  const secure = url.protocol === "https:";
  const request = secure ? requestHttps : requestHttp;
  const hostname = hostnameOf(url);
  return new Promise((resolve, reject) => {
    // Dial the verified IP directly. Preserve the URL authority for HTTP and TLS.
    const connection = request(
      {
        hostname: address,
        port: url.port || (secure ? 443 : 80),
        path: url.pathname + url.search,
        headers: {
          host: url.host,
          accept: "text/html, application/json, image/*, */*;q=0.1",
          "accept-encoding": "identity",
          "user-agent": "Micropin/0.1",
        },
        ...(secure
          ? {
              rejectUnauthorized: true,
              servername: isIP(hostname) ? undefined : hostname,
            }
          : {}),
        agent: false,
        maxHeaderSize: 16 * 1024,
        signal,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        if (redirects.has(status) && location) {
          resolve({ location });
          response.destroy();
          return;
        }
        const encoding = response.headers["content-encoding"];
        if (
          status !== 200 ||
          (encoding && encoding.toLowerCase() !== "identity")
        ) {
          reject(unavailable());
          response.destroy();
          return;
        }
        const contentType =
          response.headers["content-type"]
            ?.split(";")[0]
            ?.trim()
            .toLowerCase() ?? "";
        const limit =
          contentType.startsWith("text/") || contentType === "application/json"
            ? Math.min(MAX_HTML_BYTES, maxBytes)
            : maxBytes;
        if (Number(response.headers["content-length"]) > limit) {
          reject(tooLarge());
          response.destroy();
          return;
        }

        let size = 0;
        const chunks: Buffer[] = [];
        response.on("error", reject);
        response.on("aborted", () => reject(unavailable()));
        response.on("data", (chunk: Buffer) => {
          size += chunk.byteLength;
          if (size > limit) {
            reject(tooLarge());
            response.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          resolve({ contentType, bytes: Buffer.concat(chunks, size) });
        });
      },
    );
    connection.on("error", reject);
    connection.end();
  });
}

export function createPublicFetch({
  lookupHost = systemLookup,
  connect = requestHop,
}: { lookupHost?: Lookup; connect?: RequestHop } = {}): ImportFetch {
  return async (url, { maxBytes, signal }) => {
    const requestSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    ]);
    let current = new URL(url);
    try {
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        requestSignal.throwIfAborted();
        const hostname = validateDestination(current);
        const addresses = isIP(hostname)
          ? [hostname]
          : await withAbort(lookupHost(hostname), requestSignal);
        if (addresses.length === 0) throw unavailable();
        if (addresses.some((address) => !isPublicAddress(address))) {
          throw blocked();
        }
        const result = await connect({
          url: current,
          address: addresses[0],
          maxBytes,
          signal: requestSignal,
        });
        if (!("location" in result)) return { ...result, url: current };
        current = new URL(result.location, current);
      }
    } catch (error) {
      if (error instanceof ApiFailure) throw error;
      throw unavailable();
    }
    throw unavailable();
  };
}
