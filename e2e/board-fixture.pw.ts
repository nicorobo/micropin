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
  expect(await paste(page, spotify, "header button")).toBe(false);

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
    page.getByRole("link", { name: "Open in Spotify" }),
  ).toHaveAttribute("href", spotify);
  expect(
    fixture.requestedImages.every((path) => !path.endsWith("/original")),
  ).toBe(true);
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

  await page.getByRole("button", { name: "Album Art", exact: true }).click();
  await page.getByRole("button", { name: "Portrait", exact: true }).click();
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
  await page.getByRole("button", { name: "Nature", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "No pins match these tags" }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("button", { name: "Portrait", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: "Nature", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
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

  const note = detail.getByRole("textbox", { name: "Note" });
  await note.fill("Draft note preserved");
  expect(await paste(page, "https://example.com/in-note", "#pin-note")).toBe(
    true,
  );
  const tag = detail.getByRole("textbox", { name: "Add a tag" });
  await tag.fill("Desk layout");
  await tag.press("Enter");
  await detail.getByRole("button", { name: "Save changes" }).click();
  await expect(detail.getByRole("alert")).toHaveText(
    "Try saving your changes again.",
  );
  await expect(note).toHaveValue("Draft note preserved");
  await expect(
    detail.getByRole("button", { name: "Remove tag Desk layout" }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "Save changes" }).click();
  await expect(detail.getByRole("status")).toHaveText("Changes saved.");
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  const edited = page.getByRole("button", {
    name: "Open pin: Draft note preserved",
  });
  await expect(edited).toBeFocused();
  await edited.press("Enter");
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
  await expect(page.getByRole("button", { name: "Add pin" })).toBeFocused();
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
    await detail.getByRole("button", { name: "Save changes" }).tap();
    await expect(detail.getByRole("status")).toHaveText("Changes saved.");
    await detail.getByRole("button", { name: "Close" }).tap();
    await expect(
      page.getByRole("button", { name: "Open pin: Edited on phone" }),
    ).toBeVisible();
  });
});
