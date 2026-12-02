import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { ApiFailure } from "./contracts";

const app = new Hono();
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
app.all("/api/*", (c) =>
  c.json(
    { error: { code: "not_found", message: "That resource was not found." } },
    404,
  ),
);
app.use("*", serveStatic({ root: "./dist/web" }));

Bun.serve({
  fetch: app.fetch,
  hostname: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 3000),
});
