import { expect, test } from "bun:test";
import { Hono } from "hono";
import { createApp } from "./app";

const pinRoutes = new Hono().post("/pins", (c) => c.json({ saved: true }, 201));
const app = createApp({
  port: 3000,
  dev: true,
  publicOrigin: "https://pins.example.com",
  pinRoutes,
});

test("accepts writes from the configured board, including a proxy and the dev UI", async () => {
  for (const origin of [
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "https://pins.example.com",
  ]) {
    const url = new URL(origin);
    const result = await app.request(`http://localhost:3000/api/pins`, {
      method: "POST",
      headers: { host: url.host, origin },
    });
    expect(result.status).toBe(201);
  }
});

test("rejects untrusted hostnames and missing, cross-site or mismatched write origins", async () => {
  const rebound = await app.request("http://attacker.example/api/health");
  expect(rebound.status).toBe(403);
  for (const origin of [
    null,
    "null",
    "https://attacker.example",
    "http://localhost:5173",
  ]) {
    const response = await app.request("http://localhost:3000/api/pins", {
      method: "POST",
      headers: origin === null ? {} : { origin },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "invalid_origin" },
    });
  }
});
