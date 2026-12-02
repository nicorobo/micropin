import type { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiError, Provider } from "../shared/api";

export class ApiFailure extends Error {
  constructor(
    public readonly status: ContentfulStatusCode,
    public readonly code: ApiError["error"]["code"],
    message: string,
  ) {
    super(message);
  }
}

export interface ImportedImage {
  bytes: Uint8Array<ArrayBuffer>;
  sourceUrl: string;
  provider: Provider;
}

export type ResolveImport = (
  importId: string,
  candidateId: string,
) => Promise<ImportedImage>;

export interface ImportService {
  routes: Hono;
  resolve: ResolveImport;
}
