import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { secureHeaders } from "hono/secure-headers";
import { ApiFailure } from "./contracts";

export interface AppOptions {
  port: number;
  publicOrigin?: string;
  dev?: boolean;
  assetRoot?: string;
  pinRoutes?: Hono;
  importRoutes?: Hono;
}

function allowedOrigins({ port, publicOrigin, dev }: AppOptions): Set<string> {
  const origins = new Set(
    ["127.0.0.1", "localhost", "[::1]"].map(
      (host) => new URL(`http://${host}:${port}`).origin,
    ),
  );
  if (dev) {
    origins.add("http://127.0.0.1:5173");
    origins.add("http://localhost:5173");
  }
  if (publicOrigin) {
    const url = URL.parse(publicOrigin);
    if (
      !url ||
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      throw new Error(
        "PUBLIC_ORIGIN must be an HTTP(S) origin, such as https://board.example.com.",
      );
    }
    origins.add(url.origin);
  }
  return origins;
}

export function createApp(options: AppOptions): Hono {
  const origins = allowedOrigins(options);
  const hosts = new Set([...origins].map((origin) => new URL(origin).host));
  const app = new Hono();

  app.use(
    "*",
    secureHeaders({
      crossOriginResourcePolicy: "same-origin",
      referrerPolicy: "no-referrer",
      contentSecurityPolicy: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "blob:"],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
      },
    }),
  );
  app.use("*", async (c, next) => {
    const host = (
      c.req.header("host") ?? new URL(c.req.url).host
    ).toLowerCase();
    if (!hosts.has(host)) {
      throw new ApiFailure(
        403,
        "invalid_origin",
        "Open Micropin using its configured address.",
      );
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
      const rawOrigin = c.req.header("origin");
      const origin = rawOrigin ? URL.parse(rawOrigin) : null;
      if (
        !origin ||
        rawOrigin !== origin.origin ||
        origin.host !== host ||
        !origins.has(origin.origin)
      ) {
        throw new ApiFailure(
          403,
          "invalid_origin",
          "Send this request from Micropin’s address.",
        );
      }
    }
    await next();
  });

  app.onError((error, c) => {
    if (error instanceof ApiFailure) {
      return c.json(
        { error: { code: error.code, message: error.message } },
        error.status,
      );
    }
    console.error(error);
    return c.json(
      { error: { code: "internal_error", message: "Try again in a moment." } },
      500,
    );
  });
  app.get("/api/health", (c) => c.json({ ok: true }));
  if (options.pinRoutes) app.route("/api", options.pinRoutes);
  if (options.importRoutes) app.route("/api", options.importRoutes);
  app.all("/api/*", (c) =>
    c.json(
      { error: { code: "not_found", message: "That resource was not found." } },
      404,
    ),
  );
  app.use("*", serveStatic({ root: options.assetRoot ?? "./dist/web" }));
  return app;
}
