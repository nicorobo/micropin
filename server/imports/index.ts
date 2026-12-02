import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  inspectRequestSchema,
  MAX_IMAGE_BYTES,
  type InspectResponse,
} from "../../shared/api";
import { ApiFailure, type ImportService } from "../contracts";
import {
  digest,
  discover,
  type Candidate,
  type ValidateImage,
} from "./discover";
import { createPublicFetch, type ImportFetch } from "./fetch";

export type { ImportFetch } from "./fetch";

const PREVIEW_TTL_MS = 5 * 60_000;
const INSPECTION_TIMEOUT_MS = 12_000;
const MAX_ACTIVE = 3;
const MAX_PREVIEWS = 24;
const MAX_CACHED_BYTES = 64 * 1024 * 1024;

interface Options {
  validateImage: ValidateImage;
  fetch?: ImportFetch;
  now?: () => number;
  ttlMs?: number;
}

interface Inspection {
  response: InspectResponse;
  candidates: Map<string, Candidate>;
  expiresAt: number;
  bytes: number;
}

function missingCandidate() {
  return new ApiFailure(
    404,
    "candidate_unavailable",
    "This image is no longer available. Inspect the link again or attach an image.",
  );
}

function invalidRequest() {
  return new ApiFailure(
    400,
    "invalid_request",
    "Enter a public HTTP or HTTPS link.",
  );
}

export function createImportService({
  validateImage,
  fetch: fetchRemote = createPublicFetch(),
  now = Date.now,
  ttlMs = PREVIEW_TTL_MS,
}: Options): ImportService {
  const inspections = new Map<string, Inspection>();
  let active = 0;
  let cachedBytes = 0;
  const routes = new Hono();

  async function runLimited<T>(work: () => Promise<T>): Promise<T> {
    if (active >= MAX_ACTIVE) {
      throw new ApiFailure(
        429,
        "rate_limited",
        "Too many links are being checked. Try again in a moment.",
      );
    }
    active++;
    try {
      return await work();
    } finally {
      active--;
    }
  }

  function removeInspection(id: string, inspection: Inspection) {
    inspections.delete(id);
    cachedBytes -= inspection.bytes;
  }

  function prune() {
    for (const [id, item] of inspections) {
      if (item.expiresAt <= now()) removeInspection(id, item);
    }
  }

  function findCandidate(importId: string, candidateId: string) {
    prune();
    const inspection = inspections.get(importId);
    if (!inspection) {
      throw new ApiFailure(
        410,
        "import_expired",
        "This preview expired. Inspect the link again.",
      );
    }
    const candidate = inspection.candidates.get(candidateId);
    if (!candidate) throw missingCandidate();
    return { inspection, candidate };
  }

  routes.use("/imports/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });

  routes.post(
    "/imports/inspect",
    bodyLimit({
      maxSize: 4096,
      onError: () => {
        throw invalidRequest();
      },
    }),
    async (c) => {
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        throw invalidRequest();
      }
      const input = inspectRequestSchema.safeParse(body);
      if (!input.success) throw invalidRequest();
      const sourceUrl = input.data.url;
      const result = await runLimited(() =>
        discover(new URL(sourceUrl), {
          fetch: fetchRemote,
          validateImage,
          signal: AbortSignal.any([
            c.req.raw.signal,
            AbortSignal.timeout(INSPECTION_TIMEOUT_MS),
          ]),
        }),
      );

      const importId = crypto.randomUUID();
      const expiresAt = now() + ttlMs;
      const candidates = new Map<string, Candidate>();
      let bytes = 0;
      const previews = result.candidates.map((candidate) => {
        const id = crypto.randomUUID();
        candidates.set(id, candidate);
        bytes += candidate.bytes.byteLength;
        return {
          id,
          previewUrl: `/api/imports/${importId}/candidates/${id}`,
          width: candidate.width,
          height: candidate.height,
        };
      });
      const response: InspectResponse = {
        importId,
        sourceUrl,
        expiresAt: new Date(expiresAt).toISOString(),
        provider: result.provider,
        title: result.title,
        candidates: previews,
        selectedCandidateId: result.preselected
          ? (previews[0]?.id ?? null)
          : null,
      };

      prune();
      for (const [id, inspection] of inspections) {
        if (
          inspections.size < MAX_PREVIEWS &&
          cachedBytes + bytes <= MAX_CACHED_BYTES
        )
          break;
        removeInspection(id, inspection);
      }
      inspections.set(importId, { response, candidates, expiresAt, bytes });
      cachedBytes += bytes;
      return c.json(response);
    },
  );

  routes.get("/imports/:importId/candidates/:candidateId", (c) => {
    const { candidate } = findCandidate(
      c.req.param("importId"),
      c.req.param("candidateId"),
    );
    return c.body(candidate.bytes, 200, {
      "Content-Type": candidate.mime,
      "X-Content-Type-Options": "nosniff",
    });
  });

  return {
    routes,
    async resolve(importId, candidateId) {
      const { inspection, candidate } = findCandidate(importId, candidateId);
      const bytes = await runLimited(async () => {
        try {
          const loaded = await fetchRemote(candidate.downloadUrl, {
            maxBytes: MAX_IMAGE_BYTES,
            signal: AbortSignal.timeout(INSPECTION_TIMEOUT_MS),
          });
          return loaded.bytes;
        } catch (error) {
          if (error instanceof ApiFailure && error.code !== "blocked_url")
            throw missingCandidate();
          throw error;
        }
      });
      if (digest(bytes) !== candidate.digest) throw missingCandidate();
      return {
        bytes,
        sourceUrl: inspection.response.sourceUrl,
        provider: inspection.response.provider,
      };
    },
  };
}
