import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { inspectResponseSchema, pinPageSchema, pinSchema } from "../shared/api";
import { liveProviderSamples } from "./check-providers";

const mode = process.argv[2] ?? "local";
if (mode !== "local" && mode !== "s3") throw new Error("Pass local or s3.");
const image = process.env.MICROPIN_IMAGE || "micropin:local";
const port = Number(process.env.MICROPIN_SMOKE_PORT ?? 19431);
const s3Port = Number(process.env.MICROPIN_SMOKE_S3_PORT ?? 19433);
const suffix = crypto.randomUUID().slice(0, 8);
const project = `micropin-${mode}-${suffix}`;
const restored = `${project}-restored`;
const rustfs = `${project}-rustfs`;
const directory = await mkdtemp(join(tmpdir(), "micropin-compose-"));
const awsEndpoint = `http://127.0.0.1:${s3Port}`;
const accessKeyId = `micropin-${suffix}`;
const secretAccessKey = crypto.randomUUID();
const sourceBucket = `micropin-source-${suffix}`;
const destinationBucket = `micropin-restore-${suffix}`;
const s3Image =
  "rustfs/rustfs@sha256:69bd3c4d8d79b74723bfd68c9fbd9085155d4d4b44a5a136d87502f3075cc68c";

function exec(
  args: string[],
  options: {
    env?: NodeJS.ProcessEnv;
    stdin?: Uint8Array<ArrayBuffer>;
    cleanup?: boolean;
  } = {},
) {
  const result = Bun.spawnSync(args, {
    env: { ...process.env, ...options.env },
    stdin: options.stdin ?? "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  if (!result.success && !options.cleanup) {
    throw new Error(
      `${args[0]} ${args[1]} failed\n${result.stderr.toString()}`,
    );
  }
  return result.stdout;
}

function settings(projectName: string) {
  const backup = projectName === restored;
  return {
    MICROPIN_PORT: String(backup ? port + 1 : port),
    MICROPIN_IMAGE: image,
    PUBLIC_ORIGIN: "",
    STORAGE_DRIVER: mode,
    S3_BUCKET: backup ? destinationBucket : sourceBucket,
    S3_ENDPOINT: `http://${rustfs}:9000`,
    S3_REGION: "us-east-1",
    S3_ADDRESSING_STYLE: "path",
    S3_ACCESS_KEY_ID: accessKeyId,
    S3_SECRET_ACCESS_KEY: secretAccessKey,
    S3_SESSION_TOKEN: "",
  };
}

function compose(
  projectName: string,
  args: string[],
  stdin?: Uint8Array<ArrayBuffer>,
  cleanup = false,
) {
  return exec(["docker", "compose", "-p", projectName, ...args], {
    env: settings(projectName),
    stdin,
    cleanup,
  });
}

function aws(...args: string[]) {
  return exec(
    [
      "aws",
      "--no-cli-pager",
      "--endpoint-url",
      awsEndpoint,
      "--region",
      "us-east-1",
      ...args,
    ],
    {
      env: {
        AWS_ACCESS_KEY_ID: accessKeyId,
        AWS_SECRET_ACCESS_KEY: secretAccessKey,
        AWS_SESSION_TOKEN: "",
        AWS_CONFIG_FILE: "/dev/null",
        AWS_SHARED_CREDENTIALS_FILE: "/dev/null",
      },
    },
  );
}

async function waitForRustfs() {
  for (let tries = 0; tries < 30; tries++) {
    const response = await fetch(`${awsEndpoint}/health`, {
      signal: AbortSignal.timeout(1_000),
    }).catch(() => null);
    if (response?.ok) return;
    await Bun.sleep(500);
  }
  throw new Error("The RustFS test service did not become healthy.");
}

async function read(url: string, init?: RequestInit) {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok)
    throw new Error(
      `${init?.method ?? "GET"} ${url} returned ${response.status}: ${await response.text()}`,
    );
  return response;
}

function attachStorage(projectName: string) {
  if (mode === "s3")
    exec(["docker", "network", "connect", `${projectName}_default`, rustfs]);
}

async function expectStored(
  pin: ReturnType<typeof pinSchema.parse>,
  origin: string,
  bytes: Buffer,
) {
  const original = await read(origin + pin.media.original.url);
  assert.equal(original.headers.get("Content-Type"), "image/png");
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes);
  for (const variant of pin.media.thumbnails) {
    const thumb = await read(origin + variant.url);
    assert.equal(thumb.headers.get("Content-Type"), "image/avif");
    const info = await sharp(Buffer.from(await thumb.arrayBuffer())).metadata();
    assert.equal(info.height, variant.size);
    assert.equal(info.compression, "av1");
  }
}

async function saveLiveImports(origin: string) {
  const samples = [
    ...liveProviderSamples,
    ["W3C image picker", "https://www.w3.org/People/Berners-Lee/"],
  ];
  for (const [label, url] of samples) {
    const json = { Origin: origin, "Content-Type": "application/json" };
    const inspection = inspectResponseSchema.parse(
      await (
        await read(`${origin}/api/imports/inspect`, {
          method: "POST",
          headers: json,
          body: JSON.stringify({ url }),
        })
      ).json(),
    );
    const candidateId =
      label === "W3C image picker"
        ? inspection.candidates[0]?.id
        : inspection.selectedCandidateId;
    if (label === "W3C image picker")
      assert.equal(inspection.selectedCandidateId, null);
    assert(candidateId, `${label}: expected a usable artwork candidate`);
    const pin = pinSchema.parse(
      await (
        await read(`${origin}/api/pins`, {
          method: "POST",
          headers: { ...json, "Idempotency-Key": crypto.randomUUID() },
          body: JSON.stringify({ importId: inspection.importId, candidateId }),
        })
      ).json(),
    );
    const source = await read(origin + pin.media.original.url);
    assert.equal(pin.sourceUrl, url);
    assert.equal(source.headers.get("Content-Type"), pin.media.original.mime);
    assert.equal(
      (await source.arrayBuffer()).byteLength,
      pin.media.original.bytes,
    );
    for (const thumbnail of pin.media.thumbnails) {
      const image = await read(origin + thumbnail.url);
      assert.equal(image.headers.get("Content-Type"), "image/avif");
      const info = await sharp(
        Buffer.from(await image.arrayBuffer()),
      ).metadata();
      assert.equal(info.compression, "av1");
      assert.equal(
        Math.max(info.width, info.height),
        Math.max(thumbnail.width, thumbnail.height),
      );
    }
    console.log(
      `Compose live import: ${label} saved with its source, original and both AVIF sizes`,
    );
    await read(`${origin}/api/pins/${pin.id}`, {
      method: "DELETE",
      headers: { Origin: origin },
    });
  }
}

try {
  if (mode === "s3") {
    exec([
      "docker",
      "run",
      "--rm",
      "-d",
      "--name",
      rustfs,
      "-p",
      `127.0.0.1:${s3Port}:9000`,
      "--tmpfs",
      "/data:uid=10001,gid=10001",
      "-e",
      `RUSTFS_ACCESS_KEY=${accessKeyId}`,
      "-e",
      `RUSTFS_SECRET_KEY=${secretAccessKey}`,
      "-e",
      "RUSTFS_CONSOLE_ENABLE=false",
      s3Image,
    ]);
    await waitForRustfs();
    aws("s3api", "create-bucket", "--bucket", sourceBucket);
    aws("s3api", "create-bucket", "--bucket", destinationBucket);
  }

  compose(project, ["up", "-d", "--wait"]);
  attachStorage(project);
  const origin = `http://127.0.0.1:${port}`;
  assert.match(await (await read(origin)).text(), /<title>Micropin<\/title>/);
  const foreign = await fetch(`${origin}/api/pins`, {
    method: "POST",
    headers: { Origin: "https://elsewhere.example" },
    signal: AbortSignal.timeout(5_000),
  });
  assert.equal(foreign.status, 403);
  const bytes = await sharp({
    create: { width: 470, height: 730, channels: 3, background: "#8c624e" },
  })
    .png()
    .toBuffer();
  const upload = new FormData();
  upload.set("file", new File([bytes], "portrait.png", { type: "image/png" }));
  const pin = pinSchema.parse(
    await (
      await read(`${origin}/api/pins`, {
        method: "POST",
        body: upload,
        headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
      })
    ).json(),
  );
  await read(`${origin}/api/pins/${pin.id}`, {
    method: "PATCH",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({
      note: "Preserve the portrait",
      tags: ["Portrait", "Backup"],
    }),
  });
  await expectStored(pin, origin, bytes);

  if (process.argv.includes("--live-imports")) await saveLiveImports(origin);

  compose(project, ["restart"]);
  compose(project, ["up", "-d", "--wait"]);
  await expectStored(pin, origin, bytes);
  compose(project, ["stop", "micropin"]);
  const sqliteAndLocalMedia = compose(project, [
    "run",
    "--rm",
    "--no-deps",
    "-T",
    "--entrypoint",
    "tar",
    "micropin",
    "-C",
    "/data",
    "-cf",
    "-",
    ".",
  ]);

  if (mode === "s3") {
    aws("s3", "sync", `s3://${sourceBucket}`, directory);
    aws("s3", "sync", directory, `s3://${destinationBucket}`);
  }

  compose(
    restored,
    [
      "run",
      "--rm",
      "--no-deps",
      "-T",
      "--entrypoint",
      "tar",
      "micropin",
      "-C",
      "/data",
      "-xf",
      "-",
    ],
    new Uint8Array(sqliteAndLocalMedia),
  );
  compose(restored, ["up", "-d", "--wait"]);
  attachStorage(restored);
  const newOrigin = `http://127.0.0.1:${port + 1}`;
  const list = pinPageSchema.parse(
    await (await read(`${newOrigin}/api/pins?tag=portrait&tag=backup`)).json(),
  );
  assert.equal(list.pins.length, 1);
  assert.equal(list.pins[0].id, pin.id);
  assert.equal(list.pins[0].note, "Preserve the portrait");
  await expectStored(pin, newOrigin, bytes);
  await read(`${newOrigin}/api/pins/${pin.id}`, {
    method: "DELETE",
    headers: { Origin: newOrigin },
  });
  if (mode === "s3") {
    const result = JSON.parse(
      aws("s3api", "list-objects-v2", "--bucket", destinationBucket).toString(),
    );
    assert.deepEqual(result.Contents ?? [], []);
  }
  console.log(
    `Compose ${mode}: upload, original and AVIF reads, restart, backup, fresh restore and delete passed`,
  );
} finally {
  if (mode === "s3") exec(["docker", "stop", rustfs], { cleanup: true });
  const down = ["down", "--volumes"];
  compose(restored, down, undefined, true);
  compose(project, down, undefined, true);
  await rm(directory, { recursive: true, force: true });
}
