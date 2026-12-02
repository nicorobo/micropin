import { expect, test, type Page } from "@playwright/test";
import { samplePin } from "../shared/fixtures";
import { imageBytes, makePin, useBoardFixture } from "./board-fixture";

const spotify = samplePin.sourceUrl!;
const tileButton = (page: Page) =>
  page.getByRole("button", { name: /^Open pin/ });

async function paste(page: Page, url: string, selector = "body") {
  return page.locator(selector).evaluate((element, url) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", url);
    return element.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, url);
}

async function dropImages(page: Page, names: string[]) {
  const bytes = [...(await imageBytes(0, "original"))];
  return page.getByRole("main", { name: "Image board" }).evaluate(
    (node, { names, bytes }) => {
      const dataTransfer = new DataTransfer();
      for (const name of names)
        dataTransfer.items.add(
          new File([new Uint8Array(bytes)], name, { type: "image/jpeg" }),
        );
      node.dispatchEvent(
        new DragEvent("dragover", {
          dataTransfer,
          bubbles: true,
          cancelable: true,
        }),
      );
      return node.dispatchEvent(
        new DragEvent("drop", {
          dataTransfer,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { names, bytes },
  );
}

test("uploads a batch independently and reuses a failed save key", async ({
  page,
}) => {
  const fixture = await useBoardFixture(page, { failUpload: "retry.jpg" });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Your board is empty" }),
  ).toBeVisible();

  expect(await dropImages(page, ["retry.jpg", "saved.jpg"])).toBe(false);
  await expect(
    page.getByRole("button", { name: "Open pin: saved.jpg" }),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText(
    "Storage is temporarily unavailable.",
  );
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(tileButton(page)).toHaveCount(2);
  expect(fixture.attempts.map(({ filename }) => filename)).toEqual([
    "retry.jpg",
    "saved.jpg",
    "retry.jpg",
  ]);
  expect(fixture.attempts[0].key).toBe(fixture.attempts[2].key);
  expect(fixture.attempts[0].key).not.toBe(fixture.attempts[1].key);

  await page.getByRole("button", { name: "Add pin" }).click();
  const add = page.getByRole("dialog", { name: "Add pin" });
  await expect(add.getByLabel("Link URL")).toBeFocused();
  const pick = page.waitForEvent("filechooser");
  await add.getByRole("button", { name: "Choose files" }).click();
  await (
    await pick
  ).setFiles({
    name: "chosen.jpg",
    mimeType: "image/jpeg",
    buffer: await imageBytes(1, "original"),
  });
  await expect(
    page.getByRole("button", { name: "Open pin: chosen.jpg" }),
  ).toBeVisible();
  await expect(add).toHaveCount(0);
});

test("pastes a link, preselects Spotify artwork, and recovers an expired preview", async ({
  page,
}) => {
  const fixture = await useBoardFixture(page, { failCandidate: true });
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Add pin" });
  await trigger.focus();
  expect(await paste(page, spotify, 'button[aria-label="Add pin"]')).toBe(
    false,
  );

  const add = page.getByRole("dialog", { name: "Add pin" });
  await expect(add.getByRole("heading", { name: "Album cover" })).toBeVisible();
  await expect(add.getByRole("radio", { name: /^Image 1/ })).toBeChecked();
  await expect(
    add.getByRole("link", { name: "Open in Spotify" }),
  ).toHaveAttribute("href", spotify);
  await add.getByRole("button", { name: "Save pin" }).click();
  await expect(add.getByRole("alert")).toHaveText(
    "This preview expired. Inspect the link again.",
  );
  await expect(add.getByRole("button", { name: "Save pin" })).toBeDisabled();
  await add.getByRole("button", { name: "Preview again" }).click();
  await expect(add.getByRole("radio", { name: /^Image 1/ })).toBeChecked();
  await add.getByRole("button", { name: "Save pin" }).click();
  await expect(add).toHaveCount(0);
  expect(fixture.inspectionRequests).toEqual([spotify, spotify]);
  expect(fixture.attempts[0].key).not.toBe(fixture.attempts[1].key);
  await expect(trigger).toBeFocused();
  await expect(
    page.getByRole("link", { name: "Open pin link in new tab" }),
  ).toHaveAttribute("href", spotify);
  expect(
    fixture.requestedImages.every((path) => !path.endsWith("/original")),
  ).toBe(true);
});

test("reveals a tile link on hover or keyboard focus and opens it in a new tab", async ({
  page,
  context,
}) => {
  const sourceUrl = "https://example.com/reference";
  await useBoardFixture(page, {
    pins: [makePin(0, { sourceUrl }), makePin(1)],
  });
  await context.route(sourceUrl, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<title>Reference</title>",
    }),
  );
  await page.goto("/");

  const grid = page.getByRole("list", { name: "Saved pins" });
  const tiles = grid.getByRole("listitem");
  const link = tiles
    .first()
    .getByRole("link", { name: "Open pin link in new tab" });
  await expect(tiles.nth(1).getByRole("link")).toHaveCount(0);
  await expect(link).toHaveCSS("opacity", "0");
  await tiles.first().hover();
  await expect(link).toHaveCSS("opacity", "1");
  await tiles.nth(1).hover();
  await expect(link).toHaveCSS("opacity", "0");

  await tileButton(page).first().focus();
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS("opacity", "1");

  await tiles.first().hover();
  const popup = page.waitForEvent("popup");
  await link.click();
  const opened = await popup;
  await expect(opened).toHaveURL(sourceUrl);
  await expect(opened).toHaveTitle("Reference");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("selects a page candidate by keyboard, remembers the save key, and attaches a file when import fails", async ({
  page,
}) => {
  const fixture = await useBoardFixture(page, { failCandidate: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Add pin" }).click();
  const add = page.getByRole("dialog", { name: "Add pin" });
  const url = add.getByRole("textbox", { name: "Link URL" });
  expect(await paste(page, fixture.candidateUrl, "#pin-link")).toBe(true);
  await url.fill(fixture.candidateUrl);
  await url.press("Enter");
  await expect(
    add.getByRole("heading", { name: "Design article" }),
  ).toBeVisible();
  const save = add.getByRole("button", { name: "Save pin" });
  const first = add.getByRole("radio", { name: /^Image 1/ });
  const second = add.getByRole("radio", { name: /^Image 2/ });
  await expect(save).toBeDisabled();
  await expect(first).not.toBeChecked();
  await first.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await expect(second).toBeChecked();
  await save.click();
  await expect(add.getByRole("alert")).toHaveText(
    "Storage is temporarily unavailable.",
  );
  await save.click();
  await expect(add).toHaveCount(0);
  expect(fixture.attempts[0]).toEqual(fixture.attempts[1]);

  await page.getByRole("button", { name: "Add pin" }).click();
  const source = "https://example.com/unavailable";
  await url.fill(source);
  await url.press("Enter");
  await expect(add.getByRole("alert")).toHaveText("This page is unavailable.");
  const pick = page.waitForEvent("filechooser");
  await add.getByRole("button", { name: "Attach an image" }).click();
  await (
    await pick
  ).setFiles({
    name: "fallback.jpg",
    mimeType: "image/jpeg",
    buffer: await imageBytes(2, "original"),
  });
  await expect(
    page.getByRole("button", { name: "Open pin: fallback.jpg" }),
  ).toBeVisible();
  expect(fixture.attempts.at(-1)).toMatchObject({
    filename: "fallback.jpg",
    sourceUrl: source,
  });
  await page.getByRole("button", { name: "Open pin: fallback.jpg" }).click();
  await expect(
    page.getByRole("dialog").getByRole("link", { name: "Open source" }),
  ).toHaveAttribute("href", source);
});

test("scrolls through AND-filtered pages, lazy-loads thumbnails, and restores filters from history", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 510 });
  const pins = Array.from({ length: 82 }, (_, index) => makePin(index));
  pins[0].tags.push({ name: "nature", label: "Nature" });
  pins[80].tags = [];
  const fixture = await useBoardFixture(page, { pins, pageSize: 60 });
  await page.goto("/");
  await expect(tileButton(page)).toHaveCount(60);
  const first = await tileButton(page).first().boundingBox();
  expect(first!.width).toBeCloseTo(first!.height, 0);
  await expect(tileButton(page).first()).toHaveAccessibleName(
    "Open pin: Poster in clay and blue",
  );
  const firstThumb = pins[0].media.thumbnails[0].url;
  const distantThumb = pins[59].media.thumbnails[0].url;
  await expect
    .poll(() => fixture.requestedImages.includes(firstThumb))
    .toBe(true);
  expect(fixture.requestedImages).not.toContain(distantThumb);
  await tileButton(page).nth(59).scrollIntoViewIfNeeded();
  await expect
    .poll(() => fixture.requestedImages.includes(distantThumb))
    .toBe(true);
  expect(
    fixture.requestedImages.every((path) => /\/(320|640)$/.test(path)),
  ).toBe(true);

  const toggle = page.getByRole("button", { name: "Toggle sidebar" });
  const album = page.getByRole("button", { name: "Album Art", exact: true });
  const portrait = page.getByRole("button", { name: "Portrait", exact: true });
  await toggle.click();
  await expect(
    page.getByRole("button", { name: "All pins", exact: true }),
  ).toHaveAccessibleDescription("82 pins");
  await expect(album).toHaveAccessibleDescription("81 pins");
  await expect(portrait).toHaveAccessibleDescription("65 pins");
  await album.click();
  await portrait.click();
  await toggle.click();
  await expect
    .poll(() => new URL(page.url()).searchParams.getAll("tag"))
    .toEqual(["album art", "portrait"]);
  await expect(tileButton(page)).toHaveCount(60);
  const load = page.getByRole("button", { name: "Load more" });
  await load.scrollIntoViewIfNeeded();
  await expect(tileButton(page)).toHaveCount(65);
  expect(fixture.queries).toContainEqual({
    cursor: "60",
    tags: ["album art", "portrait"],
  });
  await toggle.click();
  await expect(album).toHaveAccessibleDescription("81 pins");
  await expect(
    page.getByRole("button", { name: "Clear filters", exact: true }),
  ).toHaveAccessibleDescription("82 pins");
  const nature = page.getByRole("button", { name: "Nature", exact: true });
  await expect(nature).toHaveAccessibleDescription("1 pin");
  await nature.click();
  await expect(
    page.getByRole("heading", { name: "No pins match these tags" }),
  ).toBeVisible();
  await page.goBack();
  await expect(portrait).toHaveAttribute("aria-pressed", "true");
  await expect(nature).toHaveAttribute("aria-pressed", "false");
  await page
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  expect(new URL(page.url()).searchParams.getAll("tag")).toEqual([]);
});

test("keeps draft note and tags after a failed save, shows the original, and restores keyboard focus", async ({
  page,
}) => {
  const fixture = await useBoardFixture(page, {
    pins: [makePin(2), makePin(1)],
    failUpdate: true,
    failDelete: true,
  });
  await page.goto("/");
  const first = page.getByRole("button", { name: "Open pin: Night signal" });
  await first.focus();
  await page.keyboard.press("Enter");
  const detail = page.getByRole("dialog", { name: "Pin details" });
  const preview = detail.locator("img");
  await expect(preview).toBeVisible();
  await expect
    .poll(() =>
      preview.evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBe(800);
  expect((await preview.boundingBox())!.width).toBeLessThan(800);
  await detail.getByRole("button", { name: "Original size" }).click();
  await expect(
    detail.getByRole("region", { name: "Original image" }),
  ).toBeVisible();
  expect((await preview.boundingBox())!.width).toBe(800);
  expect((await preview.boundingBox())!.height).toBe(1200);
  expect(
    fixture.requestedImages.some((path) => path.endsWith("/original")),
  ).toBe(true);
  await expect(
    detail.getByRole("link", { name: "Open in Spotify" }),
  ).toHaveAttribute("href", spotify);

  const tag = detail.getByRole("searchbox", { name: "Search tags" });
  await tag.fill("Desk layout");
  await tag.press("Enter");
  await expect(detail.getByRole("alert")).toHaveText(
    "Try saving your changes again.",
  );
  const note = detail.getByRole("textbox", { name: "Note" });
  await note.fill("Draft note preserved");
  expect(await paste(page, "https://example.com/in-note", "#pin-note")).toBe(
    true,
  );
  await expect(note).toHaveValue("Draft note preserved");
  await expect(
    detail.getByRole("button", { name: "Remove tag Desk layout" }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "Retry save" }).click();
  await expect(detail.getByRole("status")).toHaveText("Changes saved.");
  expect(fixture.updates.map(({ data }) => data)).toEqual([
    { tagChanges: { add: ["Desk layout"], remove: [] } },
    {
      note: "Draft note preserved",
      tagChanges: { add: ["Desk layout"], remove: [] },
    },
  ]);
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  const edited = page.getByRole("button", {
    name: "Open pin: Draft note preserved",
  });
  await expect(edited).toBeFocused();
  const deskLayout = page.getByRole("button", {
    name: "Desk layout",
    exact: true,
  });
  await expect(deskLayout).toHaveAccessibleDescription("1 pin");
  await edited.press("Enter");
  await expect(note).toHaveValue("Draft note preserved");
  await expect(
    detail.getByRole("button", { name: "Remove tag Desk layout" }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "Delete pin" }).click();
  await expect(
    detail.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await detail.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    detail.getByRole("button", { name: "Delete pin", exact: true }),
  ).toBeFocused();
  await detail.getByRole("button", { name: "Delete pin", exact: true }).click();
  await detail.getByRole("button", { name: "Delete permanently" }).click();
  await expect(detail.getByRole("alert")).toHaveText(
    "Cleanup is temporarily unavailable.",
  );
  await detail.getByRole("button", { name: "Delete permanently" }).click();
  await expect(edited).toHaveCount(0);
  await expect(deskLayout).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "All pins", exact: true }),
  ).toHaveAccessibleDescription("1 pin");
  await expect(page.getByRole("button", { name: "Add pin" })).toBeFocused();
});

test("coalesces edits during a PATCH and keeps the draft and focused input through acknowledgements", async ({
  page,
}) => {
  const firstSave = Promise.withResolvers<void>();
  const secondSave = Promise.withResolvers<void>();
  const pin = makePin(1);
  const fixture = await useBoardFixture(page, {
    pins: [pin],
    beforeUpdate: async (_, attempt) => {
      if (attempt === 1) await firstSave.promise;
      if (attempt === 2) await secondSave.promise;
    },
  });
  await page.clock.install();
  await page.goto("/");
  await tileButton(page).click();
  const queries = fixture.queries.length;
  const detail = page.getByRole("dialog", { name: "Pin details" });
  const note = detail.getByRole("textbox", { name: "Note" });
  const removed = detail.getByRole("button", { name: "Remove tag Album Art" });
  try {
    await note.fill("First note");
    await page.clock.fastForward(400);
    await expect
      .poll(() => fixture.updates)
      .toEqual([{ id: pin.id, data: { note: "First note" } }]);
    await expect(detail.getByRole("status")).toHaveText("Saving…");
    await expect(
      detail.getByRole("searchbox", { name: "Search tags" }),
    ).toBeEnabled();
    await note.fill("Second note");
    await removed.click();
    await note.fill("Latest note");
    await page.clock.fastForward(400);
    expect(fixture.updates).toHaveLength(1);

    firstSave.resolve();
    await expect
      .poll(() => fixture.updates)
      .toEqual([
        { id: pin.id, data: { note: "First note" } },
        {
          id: pin.id,
          data: {
            note: "Latest note",
            tagChanges: { add: [], remove: ["album art"] },
          },
        },
      ]);
    await expect(note).toHaveValue("Latest note");
    await expect(note).toBeFocused();
    await expect(removed).toHaveCount(0);
    secondSave.resolve();
    await expect(detail.getByRole("status")).toHaveText("Changes saved.");
    await expect(note).toBeFocused();
    expect(fixture.queries).toHaveLength(queries);
  } finally {
    firstSave.resolve();
    secondSave.resolve();
  }

  await page.reload();
  await page.getByRole("button", { name: "Open pin: Latest note" }).click();
  await expect(note).toHaveValue("Latest note");
  await expect(removed).toHaveCount(0);
  await expect(
    detail.getByRole("button", { name: "Remove tag Portrait" }),
  ).toBeVisible();
});

test("uses the refreshed pin when reopening a saved editor and editing again", async ({
  page,
}) => {
  const pin = makePin(1);
  const fixture = await useBoardFixture(page, { pins: [pin] });
  await page.clock.install();
  await page.goto("/");
  await tileButton(page).click();
  const detail = page.getByRole("dialog", { name: "Pin details" });
  const note = detail.getByRole("textbox", { name: "Note" });
  await note.fill("Saved here");
  await page.clock.fastForward(400);
  await expect(detail.getByRole("status")).toHaveText("Changes saved.");
  await detail.getByRole("button", { name: "Close", exact: true }).click();

  const updated = await page.evaluate(async (id) => {
    const response = await fetch(`/api/pins/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        note: "Saved elsewhere",
        tags: ["Portrait", "New reference"],
      }),
    });
    return response.ok;
  }, pin.id);
  expect(updated).toBe(true);
  await page.getByRole("button", { name: "Portrait", exact: true }).click();
  await page
    .getByRole("button", { name: "Open pin: Saved elsewhere", exact: true })
    .click();
  await expect(note).toHaveValue("Saved elsewhere");
  const newestTag = detail.getByRole("button", {
    name: "Remove tag New reference",
  });
  await newestTag.click();
  await expect
    .poll(() => fixture.updates.at(-1))
    .toEqual({
      id: pin.id,
      data: { tagChanges: { add: [], remove: ["new reference"] } },
    });
  await expect(note).toHaveValue("Saved elsewhere");
});

test("flushes a note on backdrop dismissal and saves independently while another pin is open", async ({
  page,
}) => {
  const save = Promise.withResolvers<void>();
  const first = makePin(0);
  const second = makePin(1);
  const fixture = await useBoardFixture(page, {
    pins: [first, second],
    beforeUpdate: async ({ id }) => {
      if (id === first.id) await save.promise;
    },
  });
  await page.clock.install();
  await page.goto("/");
  const origin = page.getByRole("button", { name: `Open pin: ${first.note}` });
  await origin.click();
  const detail = page.getByRole("dialog", { name: "Pin details" });
  const note = detail.getByRole("textbox", { name: "Note" });
  try {
    await note.fill("Flushed on the backdrop");
    expect(fixture.updates).toHaveLength(0);
    await page.mouse.click(5, 5);
    await expect(detail).toHaveCount(0);
    await expect(origin).toBeFocused();
    await expect
      .poll(() => fixture.updates)
      .toEqual([{ id: first.id, data: { note: "Flushed on the backdrop" } }]);
    await origin.press("Enter");
    await expect(note).toHaveValue("Flushed on the backdrop");
    await expect(detail.getByRole("status")).toHaveText("Saving…");
    await detail.getByRole("button", { name: "Close" }).click();
    await page
      .getByRole("button", { name: `Open pin: ${second.note}` })
      .click();
    await note.fill("Edited another pin");
    await page.clock.fastForward(400);
    await expect(detail.getByRole("status")).toHaveText("Changes saved.");
    save.resolve();
    await expect(page.locator(`[data-pin-id="${first.id}"]`)).toHaveAttribute(
      "aria-label",
      "Open pin: Flushed on the backdrop",
    );
    await expect(note).toHaveValue("Edited another pin");
    await expect(note).toBeFocused();
  } finally {
    save.resolve();
  }
  await note.press("Escape");
  await expect(detail).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Open pin: Edited another pin" }),
  ).toBeFocused();
});

test("reopens an unsaved draft and retries it from the board after a closed save fails", async ({
  page,
}) => {
  const pin = makePin(0);
  const fixture = await useBoardFixture(page, {
    pins: [pin],
    failUpdate: true,
  });
  await page.goto("/");
  const tile = page.getByRole("button", { name: `Open pin: ${pin.note}` });
  const detail = page.getByRole("dialog", { name: "Pin details" });
  const note = detail.getByRole("textbox", { name: "Note" });
  await tile.click();
  await note.fill("Retry after closing");
  await detail.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Try saving your changes again.",
  );
  await expect(tile).toBeFocused();
  await tile.press("Enter");
  await expect(note).toHaveValue("Retry after closing");
  await expect(
    detail.getByRole("button", { name: "Retry save" }),
  ).toBeVisible();
  await note.fill("Retry the newer draft");
  await note.press("Escape");
  expect(fixture.updates).toHaveLength(1);
  await page.getByRole("button", { name: "Retry save" }).click();
  await expect(
    page.getByRole("button", { name: "Open pin: Retry the newer draft" }),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(fixture.updates).toEqual([
    { id: pin.id, data: { note: "Retry after closing" } },
    { id: pin.id, data: { note: "Retry the newer draft" } },
  ]);
  await page.reload();
  await page
    .getByRole("button", { name: "Open pin: Retry the newer draft" })
    .click();
  await expect(note).toHaveValue("Retry the newer draft");
});

test("returns focus to Add pin when the restored tile stops matching its filter", async ({
  page,
}) => {
  const save = Promise.withResolvers<void>();
  const fixture = await useBoardFixture(page, {
    pins: [makePin(0), makePin(1)],
    beforeUpdate: () => save.promise,
  });
  await page.goto("/?tag=portrait");
  const tile = page.getByRole("button", { name: "Open pin: Arch study" });
  await tile.click();
  const detail = page.getByRole("dialog", { name: "Pin details" });
  try {
    await detail.getByRole("button", { name: "Remove tag Portrait" }).click();
    await expect.poll(() => fixture.updates).toHaveLength(1);
    await detail.getByRole("button", { name: "Close" }).click();
    await expect(tile).toBeFocused();
    save.resolve();
    await expect(tile).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "No pins match these tags" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^portrait$/i }),
    ).toHaveAccessibleDescription("0 pins");
    await expect(page.getByRole("button", { name: "Add pin" })).toBeFocused();
  } finally {
    save.resolve();
  }
});

test("waits for the in-flight PATCH before deleting and drops any queued edits", async ({
  page,
}) => {
  const save = Promise.withResolvers<void>();
  const pin = makePin(1);
  const fixture = await useBoardFixture(page, {
    pins: [pin],
    beforeUpdate: () => save.promise,
  });
  await page.goto("/");
  await tileButton(page).click();
  const detail = page.getByRole("dialog", { name: "Pin details" });
  const note = detail.getByRole("textbox", { name: "Note" });
  try {
    await note.fill("In-flight note");
    await expect.poll(() => fixture.updates).toHaveLength(1);
    await note.fill("Queued note");
    await detail.getByRole("button", { name: "Remove tag Album Art" }).click();
    await detail
      .getByRole("button", { name: "Delete pin", exact: true })
      .click();
    await detail.getByRole("button", { name: "Delete permanently" }).click();
    await expect(detail.getByRole("status")).toHaveText("Deleting…");
    await expect(note).toBeDisabled();
    expect(fixture.deletions).toHaveLength(0);
    save.resolve();
    await expect(detail).toHaveCount(0);
    await expect(tileButton(page)).toHaveCount(0);
    expect(fixture.deletions).toEqual([pin.id]);
    expect(fixture.updates).toEqual([
      { id: pin.id, data: { note: "In-flight note" } },
    ]);
  } finally {
    save.resolve();
  }
});

test("captures the desktop board and detail at their normal dimensions", async ({
  page,
}, testInfo) => {
  await useBoardFixture(page, {
    pins: Array.from({ length: 12 }, (_, index) => makePin(index)),
  });
  await page.goto("/");
  await expect(tileButton(page)).toHaveCount(12);
  await expect
    .poll(() =>
      page
        .locator("main img")
        .evaluateAll((images) =>
          images.every((image) => (image as HTMLImageElement).naturalWidth > 0),
        ),
    )
    .toBe(true);
  await page.screenshot({ path: testInfo.outputPath("desktop-board.png") });
  await page.getByRole("button", { name: "Open pin: Night signal" }).click();
  const detail = page.getByRole("dialog", { name: "Pin details" });
  await expect
    .poll(() =>
      detail
        .locator("img")
        .evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBe(800);
  await page.screenshot({ path: testInfo.outputPath("desktop-detail.png") });
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });

  test("uses two square columns and supports editing in detail", async ({
    page,
  }, testInfo) => {
    await useBoardFixture(page, {
      pins: Array.from({ length: 8 }, (_, index) => makePin(index)),
    });
    await page.goto("/");
    await expect(tileButton(page)).toHaveCount(8);
    const [first, second, third] = await Promise.all(
      [0, 1, 2].map((index) => tileButton(page).nth(index).boundingBox()),
    );
    expect(first!.width).toBeCloseTo(first!.height, 0);
    expect(first!.y).toBeCloseTo(second!.y, 0);
    expect(third!.x).toBeCloseTo(first!.x, 0);
    expect(third!.y).toBeGreaterThan(first!.y);
    await expect
      .poll(() =>
        tileButton(page)
          .first()
          .locator("img")
          .evaluate((img) => (img as HTMLImageElement).currentSrc),
      )
      .toMatch(/\/640$/);
    await page.screenshot({ path: testInfo.outputPath("mobile-board.png") });
    await tileButton(page).first().tap();
    const detail = page.getByRole("dialog", { name: "Pin details" });
    const note = detail.getByRole("textbox", { name: "Note" });
    await expect(note).toHaveValue("Poster in clay and blue");
    await expect
      .poll(() =>
        detail
          .locator("img")
          .evaluate((img) => (img as HTMLImageElement).naturalWidth),
      )
      .toBe(800);
    await page.screenshot({ path: testInfo.outputPath("mobile-detail.png") });
    await note.fill("Edited on phone");
    await expect(detail.getByRole("status")).toHaveText("Changes saved.");
    await detail.getByRole("button", { name: "Close" }).tap();
    await expect(
      page.getByRole("button", { name: "Open pin: Edited on phone" }),
    ).toBeVisible();
  });
});
