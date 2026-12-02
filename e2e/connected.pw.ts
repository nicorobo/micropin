import { expect, test, type APIRequestContext } from "@playwright/test";
import sharp from "sharp";
import {
  bulkTagSchema,
  DEFAULT_PAGE_SIZE,
  MAX_PIN_TAGS,
  pinPageSchema,
} from "../shared/api";

test.beforeEach(async ({ request }) => {
  expect((await request.post("/__test/reset")).status()).toBe(204);
});

async function uploadPortraits(
  request: APIRequestContext,
  origin: string,
  count: number,
) {
  const buffer = await sharp({
    create: { width: 440, height: 660, channels: 3, background: "#762f36" },
  })
    .jpeg()
    .toBuffer();
  for (let index = 0; index < count; index++) {
    const response = await request.post("/api/pins", {
      headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
      multipart: {
        file: { name: "portrait.jpg", mimeType: "image/jpeg", buffer },
      },
    });
    expect(response.status()).toBe(201);
  }
}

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
    await uploadPortraits(request, baseURL!, DEFAULT_PAGE_SIZE + 4);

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
    await expect(tiles).toHaveCount(DEFAULT_PAGE_SIZE);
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
    await expect(tiles).toHaveCount(DEFAULT_PAGE_SIZE + 4);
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

  test("selects across real cursor pages after a deletion and retries a bulk tag", async ({
    page,
    request,
    baseURL,
  }) => {
    const count = DEFAULT_PAGE_SIZE + 2;
    await uploadPortraits(request, baseURL!, count);
    const { pins } = pinPageSchema.parse(
      await (
        await request.get("/api/pins", { params: { limit: count } })
      ).json(),
    );
    const selectedPins = [
      { index: 0, tags: ["Portrait", "Texture"] },
      {
        index: 1,
        tags: [
          "Portrait",
          ...Array.from(
            { length: MAX_PIN_TAGS - 1 },
            (_, index) => `Tag ${index}`,
          ),
        ],
      },
      { index: 2, tags: ["Portrait"] },
      { index: DEFAULT_PAGE_SIZE, tags: ["Portrait"] },
    ].map(({ index, tags }) => ({
      id: pins[index].id,
      note: `Pin ${index}`,
      tags,
    }));
    const [alreadyTagged, atLimit, missing, toTag] = selectedPins;
    const headers = { Origin: baseURL! };
    for (const { id, note, tags } of selectedPins) {
      const response = await request.patch(`/api/pins/${id}`, {
        headers,
        data: { note, tags },
      });
      expect(response.ok()).toBe(true);
    }

    const cursors: (string | null)[] = [];
    const batches: ReturnType<typeof bulkTagSchema.parse>[] = [];
    page.on("request", (outgoing) => {
      const url = new URL(outgoing.url());
      if (url.pathname === "/api/pins" && outgoing.method() === "GET") {
        cursors.push(url.searchParams.get("cursor"));
      }
      if (url.pathname === "/api/pins/bulk-tag") {
        batches.push(bulkTagSchema.parse(outgoing.postDataJSON()));
      }
    });
    await page.route(
      "**/api/pins/bulk-tag",
      (route) =>
        route.fulfill({
          status: 503,
          json: {
            error: {
              code: "storage_unavailable",
              message: "Try applying this tag again.",
            },
          },
        }),
      { times: 1 },
    );
    await page.goto("/");

    const select = page.getByRole("button", {
      name: "Select pins",
      exact: true,
    });
    const selectionTile = (note: string) =>
      page.getByRole("button", { name: `Select pin: ${note}`, exact: true });
    await select.tap();
    await selectionTile(alreadyTagged.note).tap();
    await selectionTile(atLimit.note).press("Space");
    await selectionTile(missing.note).tap();
    await expect(selectionTile(atLimit.note)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(cursors).toEqual([null]);

    // Deleting from the first page must not skip the first pin on the next page.
    expect(
      (await request.delete(`/api/pins/${missing.id}`, { headers })).status(),
    ).toBe(204);
    await page
      .getByRole("button", { name: "Load more" })
      .scrollIntoViewIfNeeded();
    await selectionTile(toTag.note).tap();
    await expect(
      page.getByRole("status").filter({ hasText: "4 selected" }),
    ).toBeVisible();
    expect(cursors).toEqual([null, expect.any(String)]);
    const requestsBeforeBatch = cursors.length;

    const sidebar = page.getByRole("button", { name: "Toggle sidebar" });
    await sidebar.tap();
    const nav = page.getByRole("navigation", { name: "Filter by tag" });
    const choose = nav.getByRole("button", {
      name: "Add tag to selected pins",
      exact: true,
    });
    await choose.tap();
    const bulk = page.getByRole("dialog", { name: "Add tag to selected pins" });
    const search = bulk.getByRole("searchbox", { name: "Search tags" });
    await expect(search).toBeFocused();
    await expect(
      bulk.getByRole("button", { name: "Portrait On all selected pins" }),
    ).toBeDisabled();
    await search.fill("texture");
    await expect(
      bulk.getByRole("button", { name: "Texture On 1 of 4 selected pins" }),
    ).toBeVisible();
    await bulk.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(choose).toBeFocused();

    await nav
      .getByRole("button", {
        name: "Add Texture to selected pins",
        exact: true,
      })
      .tap();
    await expect(nav.getByRole("alert")).toHaveText(
      "Try applying this tag again.",
    );
    await nav.getByRole("button", { name: "Retry tag" }).tap();
    await expect(
      page.getByRole("status").filter({ hasText: "Added to 1 pin." }),
    ).toHaveText(
      "Added to 1 pin. 1 already had this tag. 1 at the tag limit. 1 no longer available.",
    );
    await expect(
      page.getByRole("status").filter({ hasText: "3 selected" }),
    ).toBeVisible();
    const batch = {
      pinIds: selectedPins.map(({ id }) => id),
      label: "Texture",
    };
    expect(batches).toEqual([batch, batch]);
    expect(cursors).toHaveLength(requestsBeforeBatch);
    const tagged = pinPageSchema.parse(
      await (await request.get("/api/pins?tag=texture")).json(),
    );
    expect(tagged.pins.map(({ id }) => id)).toEqual([
      alreadyTagged.id,
      toTag.id,
    ]);

    const filter = nav.getByRole("button", { name: "Texture", exact: true });
    await expect(filter).toHaveAccessibleDescription("2 pins");
    await filter.tap();
    await expect(select).toBeVisible();
    await sidebar.tap();
    await select.tap();
    await selectionTile(toTag.note).tap();
    await page.goBack();
    await expect(select).toBeVisible();
  });
});
