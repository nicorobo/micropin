import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { pinPageSchema } from "../shared/api";

test("uploads, edits, filters, and reads saved provider artwork through Micropin", async ({
  page,
  request,
}, testInfo) => {
  const uploaded = await sharp({
    create: { width: 750, height: 1040, channels: 3, background: "#9e572d" },
  })
    .png()
    .toBuffer();

  await page.goto("/");
  const tiles = page.getByRole("button", { name: /^Open pin/ });
  await page.getByRole("main", { name: "Image board" }).evaluate(
    (board, bytes) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([new Uint8Array(bytes)], "portrait.png", {
          type: "image/png",
        }),
      );
      board.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
        }),
      );
    },
    [...uploaded],
  );
  await expect(tiles).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "All pins", exact: true }),
  ).toHaveAccessibleDescription("1 pin");
  await tiles.first().click();
  const detail = page.getByRole("dialog", { name: "Pin details" });
  await detail
    .getByRole("textbox", { name: "Note" })
    .fill("Warm portrait for the moodboard");
  for (const tag of ["Portrait", "Reference"]) {
    await detail.getByRole("searchbox", { name: "Search tags" }).fill(tag);
    await detail.getByRole("button", { name: `Create “${tag}”` }).click();
  }
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await expect
    .poll(async () => {
      const list = pinPageSchema.parse(
        await (await request.get("/api/pins")).json(),
      );
      const pin = list.pins[0];
      return (
        pin && { note: pin.note, tags: pin.tags.map(({ label }) => label) }
      );
    })
    .toEqual({
      note: "Warm portrait for the moodboard",
      tags: ["Portrait", "Reference"],
    });

  const importLink = async (source: string, pick = false) => {
    await page.getByRole("button", { name: "Add pin" }).click();
    const dialog = page.getByRole("dialog", { name: "Add pin" });
    await dialog.getByRole("textbox", { name: "Link URL" }).fill(source);
    await dialog.getByRole("button", { name: "Preview link" }).click();
    if (pick) {
      const choices = dialog.getByRole("radio", { name: /^Image [0-9]+/ });
      await expect(choices).toHaveCount(2);
      await choices.nth(1).check();
    }
    await dialog.getByRole("button", { name: "Save pin" }).click();
    await expect(dialog).toBeHidden();
  };
  const album = "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy";
  const track = "https://open.spotify.com/track/3n3Ppam7vgaVa1iaRUc9Lp";
  await importLink(album);
  await importLink(track);
  await importLink("https://fixture.bandcamp.com/album/release");
  await importLink("https://fixture.bandcamp.com/track/song");
  await importLink("https://catalog.example/archive", true);
  await expect(tiles).toHaveCount(6);

  await page.getByRole("button", { name: "Portrait", exact: true }).click();
  await page.getByRole("button", { name: "Reference", exact: true }).click();
  await expect(tiles).toHaveCount(1);
  await page.reload();
  await expect(tiles).toHaveCount(1);
  const clearFilters = page.getByRole("button", { name: "Clear filters" });
  await expect(clearFilters).toHaveAccessibleDescription("6 pins");
  await clearFilters.click();
  await expect(tiles).toHaveCount(6);

  await page.getByRole("button", { name: "Select pins", exact: true }).click();
  const selectable = page.getByRole("button", { name: /^Select pin \d+/ });
  await selectable.nth(0).click();
  await selectable.nth(1).click();
  await page
    .getByRole("navigation", { name: "Filter by tag" })
    .getByRole("button", { name: "Add tag to selected pins", exact: true })
    .click();
  const bulk = page.getByRole("dialog", { name: "Add tag to selected pins" });
  await bulk.getByRole("button", { name: "Portrait", exact: true }).click();
  await bulk.getByRole("button", { name: "Apply to 2 pins" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Added to 2 pins." }),
  ).toBeVisible();
  const tagged = pinPageSchema.parse(
    await (await request.get("/api/pins?tag=portrait")).json(),
  );
  expect(tagged.pins).toHaveLength(3);
  await page.getByRole("button", { name: "Done", exact: true }).click();

  expect((await request.post("/__test/spotify/offline")).status()).toBe(204);
  const list = pinPageSchema.parse(
    await (await request.get("/api/pins")).json(),
  );
  const spotify = list.pins.filter((pin) => pin.provider === "spotify");
  expect(spotify.map((pin) => pin.sourceUrl).sort()).toEqual([album, track]);
  for (const pin of spotify) {
    const original = await request.get(pin.media.original.url);
    expect(original.ok()).toBe(true);
    expect(original.headers()["content-type"]).toBe("image/jpeg");
    expect(await sharp(await original.body()).metadata()).toMatchObject({
      width: 800,
      height: 1100,
    });
    for (const thumbnail of pin.media.thumbnails) {
      const image = await request.get(thumbnail.url);
      expect(image.ok()).toBe(true);
      expect(image.headers()["content-type"]).toBe("image/avif");
      expect(await sharp(await image.body()).metadata()).toMatchObject({
        compression: "av1",
        height: thumbnail.size,
      });
    }
  }

  const saved = spotify[0];
  const thumbnailLoaded = page.waitForResponse(
    (response) =>
      saved.media.thumbnails.some(
        ({ url }) => new URL(response.url()).pathname === url,
      ) && response.ok(),
  );
  await page.reload();
  await thumbnailLoaded;
  const savedTile = tiles.nth(list.pins.findIndex(({ id }) => id === saved.id));
  const originalLoaded = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === saved.media.original.url &&
      response.ok(),
  );
  await savedTile.click();
  await originalLoaded;
  await expect(
    detail.getByRole("link", { name: "Open in Spotify" }),
  ).toHaveAttribute("href", saved.sourceUrl!);
  await detail.getByRole("button", { name: "Original size" }).click();
  await page.screenshot({
    path: testInfo.outputPath("saved-spotify-original.png"),
  });
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test("scrolls into real cursor pages and downloads originals only when opened", async ({
    page,
    request,
    baseURL,
  }, testInfo) => {
    const bytes = await sharp({
      create: { width: 440, height: 660, channels: 3, background: "#762f36" },
    })
      .jpeg()
      .toBuffer();
    for (let index = 0; index < 28; index++) {
      const response = await request.post("/api/pins", {
        headers: { Origin: baseURL!, "Idempotency-Key": crypto.randomUUID() },
        multipart: {
          file: { name: "portrait.jpg", mimeType: "image/jpeg", buffer: bytes },
        },
      });
      expect(response.status()).toBe(201);
    }

    const requests: string[] = [];
    page.on("request", (item) => requests.push(new URL(item.url()).pathname));
    const firstAvif = page.waitForResponse(
      (response) =>
        /\/api\/media\/[^/]+\/(320|640)$/.test(
          new URL(response.url()).pathname,
        ) && response.headers()["content-type"] === "image/avif",
    );
    await page.goto("/");
    await firstAvif;
    const tiles = page.getByRole("button", { name: /^Open pin/ });
    await expect(tiles).toHaveCount(24);
    await expect(tiles.last().locator("img")).toHaveAttribute(
      "loading",
      "lazy",
    );
    expect(requests.some((path) => path.endsWith("/original"))).toBe(false);
    const cursorRequest = page.waitForRequest((item) => {
      const url = new URL(item.url());
      return url.pathname === "/api/pins" && url.searchParams.has("cursor");
    });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await cursorRequest;
    await expect.poll(() => tiles.count()).toBeGreaterThan(24);
    await page.screenshot({
      path: testInfo.outputPath("phone-paginated-board.png"),
    });

    const original = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith("/original") && response.ok(),
    );
    await tiles.last().tap();
    expect((await original).headers()["content-type"]).toMatch(
      /^image\/(jpeg|png)$/,
    );
    await expect(
      page.getByRole("dialog", { name: "Pin details" }),
    ).toBeVisible();
  });
});
