import { expect, test } from "bun:test";
import { createPublicFetch } from "./fetch";

const bytes = Uint8Array.of(1, 2, 3);
const settings = () => ({ maxBytes: 1024, signal: AbortSignal.timeout(1000) });

test("each public redirect is resolved independently and the transport receives only verified addresses", async () => {
  const resolutions: string[] = [];
  const connections: string[] = [];
  const fetchPage = createPublicFetch({
    async lookupHost(hostname) {
      resolutions.push(hostname);
      return [hostname === "page.example" ? "8.8.8.8" : "1.1.1.1"];
    },
    async connect({ url, address }) {
      connections.push(`${url.host} at ${address}`);
      if (url.hostname === "page.example") {
        return { location: "https://art.example/cover.png" };
      }
      return { contentType: "image/png", bytes };
    },
  });
  const result = await fetchPage(new URL("https://page.example"), settings());
  expect(resolutions).toEqual(["page.example", "art.example"]);
  expect(connections).toEqual([
    "page.example at 8.8.8.8",
    "art.example at 1.1.1.1",
  ]);
  expect(result.url.href).toBe("https://art.example/cover.png");
  expect(result.bytes).toEqual(bytes);
});

test("non-public IPs, unsupported schemes and credential-bearing destinations are rejected before connection", async () => {
  let connections = 0;
  const fetchPage = createPublicFetch({
    async connect() {
      connections++;
      return { contentType: "", bytes };
    },
  });
  for (const target of [
    "http://localhost/a",
    "http://0.0.0.0/a",
    "http://127.0.0.1/a",
    "http://10.4.3.2/a",
    "http://172.16.1.2/a",
    "http://192.168.1.2/a",
    "http://169.254.1.2/a",
    "http://100.64.4.3/a",
    "http://192.0.0.8/a",
    "http://192.0.2.1/a",
    "http://192.88.99.2/a",
    "http://198.18.0.1/a",
    "http://198.51.100.1/a",
    "http://203.0.113.1/a",
    "http://224.0.0.1/a",
    "http://240.0.0.1/a",
    "http://255.255.255.255/a",
    "http://[::]/a",
    "http://[::1]/a",
    "http://[fd12::2]/a",
    "http://[fe80::1]/a",
    "http://[::ffff:127.0.0.1]/a",
    "http://[64:ff9b:1::1]/a",
    "http://[100::1]/a",
    "http://[100:0:0:1::1]/a",
    "http://[2001::1]/a",
    "http://[2001:2::1]/a",
    "http://[2001:db8::1]/a",
    "http://[2002::1]/a",
    "http://[3fff::1]/a",
    "http://[5f00::1]/a",
    "http://[ff02::1]/a",
    "https://user@example.net/a",
    "file:///a",
  ]) {
    await expect(fetchPage(new URL(target), settings())).rejects.toMatchObject({
      code: "blocked_url",
    });
  }
  expect(connections).toBe(0);
});

test("a redirect to a mixed DNS answer is rejected before dialing its target", async () => {
  const hosts: string[] = [];
  const fetchPage = createPublicFetch({
    async lookupHost(hostname) {
      return hostname === "mixed.example"
        ? ["8.8.8.8", "192.168.2.3"]
        : ["8.8.8.8"];
    },
    async connect({ url }) {
      hosts.push(url.hostname);
      return { location: "http://mixed.example/art" };
    },
  });
  await expect(
    fetchPage(new URL("https://page.example/"), settings()),
  ).rejects.toMatchObject({ code: "blocked_url" });
  expect(hosts).toEqual(["page.example"]);
});

test("a redirect loop and a stalled DNS query are bounded", async () => {
  let connections = 0;
  const fetchLoop = createPublicFetch({
    lookupHost: async () => ["8.8.8.8"],
    async connect() {
      connections++;
      return { location: "/repeat" };
    },
  });
  await expect(
    fetchLoop(new URL("https://page.example"), settings()),
  ).rejects.toMatchObject({ code: "import_unavailable" });
  expect(connections).toBe(6);

  const fetchStalled = createPublicFetch({
    lookupHost: () => new Promise(() => {}),
  });
  await expect(
    fetchStalled(new URL("https://page.example"), {
      ...settings(),
      signal: AbortSignal.timeout(20),
    }),
  ).rejects.toMatchObject({ code: "import_unavailable" });
});
