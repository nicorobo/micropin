import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { makePin, useBoardFixture } from "./board-fixture";

const rootTheme = "micropin-theme";
const addButton = (page: Page) => page.getByRole("button", { name: "Add pin" });
const settings = (page: Page) => page.getByRole("button", { name: "Settings" });
const tiles = (page: Page) => page.getByRole("button", { name: /^Open pin/ });
const samplePins = Array.from({ length: 7 }, (_, index) => makePin(index));

async function checkGrid(page: Page, columns: number) {
  const boxes = await tiles(page).evaluateAll((buttons) =>
    buttons.map((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return {
        x,
        y,
        width,
        height,
        radius: getComputedStyle(button).borderRadius,
      };
    }),
  );
  expect(boxes).toHaveLength(samplePins.length);
  expect(boxes.filter(({ y }) => y === boxes[0].y)).toHaveLength(columns);
  for (const [index, box] of boxes.entries()) {
    expect(box.width).toBeCloseTo(box.height, 1);
    expect(box.radius).toBe("0px");
    if (index % columns !== 0) {
      const left = boxes[index - 1];
      expect(box.x - left.x - left.width).toBeCloseTo(1, 1);
    }
    if (index >= columns) {
      const above = boxes[index - columns];
      expect(box.y - above.y - above.height).toBeCloseTo(1, 1);
    }
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth === window.innerWidth,
    ),
  ).toBe(true);
}

async function expectDialogPalette(page: Page, title: string) {
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  const palette = await dialog.evaluate((element) => {
    const computed = getComputedStyle(element);
    const sample = document.createElement("span");
    element.append(sample);
    sample.style.setProperty("color", "var(--ink)");
    sample.style.setProperty("background-color", "var(--surface)");
    const tokens = getComputedStyle(sample);
    const result = {
      text: computed.color,
      surface: computed.backgroundColor,
      themeText: tokens.color,
      themeSurface: tokens.backgroundColor,
    };
    sample.remove();
    return result;
  });
  expect(palette.text).toBe(palette.themeText);
  expect(palette.surface).toBe(palette.themeSurface);
  return palette.surface;
}

async function expectFloatingAdd(page: Page) {
  await expect(addButton(page)).toHaveCount(1);
  await expect(addButton(page)).toHaveCSS("position", "fixed");
  const box = (await addButton(page).boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeCloseTo(box.height, 1);
  const { width, height } = page.viewportSize()!;
  expect(width - box.x - box.width).toBeGreaterThanOrEqual(0);
  expect(width - box.x - box.width).toBeLessThan(40);
  expect(height - box.y - box.height).toBeGreaterThanOrEqual(0);
  expect(height - box.y - box.height).toBeLessThan(40);
}

test("changes theme across the board and both dialogs, and restores it on first render", async ({
  page,
}) => {
  await useBoardFixture(page, { pins: samplePins });
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector("main")) {
        document.documentElement.dataset.firstBoardTheme =
          document.documentElement.dataset.theme;
        observer.disconnect();
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await page.goto("/");
  await expect(tiles(page)).toHaveCount(samplePins.length);
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(root).toHaveAttribute("data-first-board-theme", "dark");
  const boardBackgrounds = [];
  const dialogSurfaces = [];

  const themeOptions = [
    ["Light", "light"],
    ["Dark", "dark"],
    ["Warm", "warm"],
    ["Nord", "nord"],
    ["Catppuccin Latte", "latte"],
    ["Catppuccin Mocha", "mocha"],
    ["Dracula", "dracula"],
    ["Gruvbox Dark", "gruvbox-dark"],
    ["Solarized Dark", "solarized-dark"],
    ["Rosé Pine", "rose-pine"],
  ];
  for (const [name, value] of themeOptions) {
    await settings(page).click();
    const option = page.getByRole("menuitemradio", { name, exact: true });
    const preview = await option
      .locator("[data-theme-preview] > span")
      .first()
      .evaluate((node) => getComputedStyle(node).backgroundColor);
    await option.click();
    await expect(root).toHaveAttribute("data-theme", value);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), rootTheme),
    ).toBe(value);
    const background = await root.evaluate(
      (node) => getComputedStyle(node).backgroundColor,
    );
    expect(background).toBe(preview);
    boardBackgrounds.push(background);

    await addButton(page).click();
    const addSurface = await expectDialogPalette(page, "Add pin");
    await page.mouse.click(1, 1);
    await expect(page.getByRole("dialog", { name: "Add pin" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(addButton(page)).toBeFocused();

    await tiles(page).first().click();
    expect(await expectDialogPalette(page, "Pin details")).toBe(addSurface);
    dialogSurfaces.push(addSurface);
    await page.keyboard.press("Escape");
    await expect(tiles(page).first()).toBeFocused();
  }
  expect(new Set(boardBackgrounds).size).toBe(themeOptions.length);
  expect(new Set(dialogSurfaces).size).toBe(themeOptions.length);

  await page.reload();
  await expect(root).toHaveAttribute("data-first-board-theme", "rose-pine");
  await settings(page).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("menuitemradio", { name: "Rosé Pine" }),
  ).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(settings(page)).toBeFocused();

  await page.evaluate((key) => localStorage.setItem(key, "unknown"), rootTheme);
  await page.reload();
  await expect(root).toHaveAttribute("data-first-board-theme", "dark");
});

test("defaults to Dark and still changes themes when browser storage is unavailable", async ({
  page,
}) => {
  await useBoardFixture(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Storage unavailable", "SecurityError");
      },
    });
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await settings(page).click();
  await page.getByRole("menuitemradio", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("positions desktop navigation and keeps square grid dividers at responsive widths", async ({
  page,
}, testInfo) => {
  await useBoardFixture(page, { pins: samplePins });
  await page.goto("/");
  await expect(tiles(page)).toHaveCount(samplePins.length);
  const main = page.getByRole("main", { name: "Image board" });
  const sidebar = await page
    .getByRole("navigation", { name: "Filter by tag" })
    .boundingBox();
  expect(sidebar!.x + sidebar!.width).toBeLessThanOrEqual(
    (await main.boundingBox())!.x,
  );
  await expectFloatingAdd(page);
  await checkGrid(page, 6);
  await expect
    .poll(() =>
      tiles(page)
        .locator("img")
        .evaluateAll((images) =>
          images.every((image) => (image as HTMLImageElement).naturalWidth > 0),
        ),
    )
    .toBe(true);
  const screenshot = await page.screenshot({
    path: testInfo.outputPath("desktop-board-dark.png"),
  });
  const { data, info } = await sharp(screenshot)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  function pixel(x: number, y: number) {
    const start = (Math.floor(x) + Math.floor(y) * info.width) * info.channels;
    return `#${data.subarray(start, start + 3).toString("hex")}`;
  }
  const colors = await page.locator("html").evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      background: style.getPropertyValue("--background").trim(),
      divider: style.getPropertyValue("--divider").trim(),
    };
  });
  const first = (await tiles(page).first().boundingBox())!;
  const last = (await tiles(page).last().boundingBox())!;
  const columnEdge = first.x + first.width;
  const rowEdge = first.y + first.height;
  const midX = first.x + first.width / 2;
  const midY = first.y + first.height / 2;
  expect(
    [-1, 0, 1].filter(
      (offset) => pixel(columnEdge + offset, midY) === colors.divider,
    ),
  ).toHaveLength(1);
  const dividerRows = [rowEdge - 1, rowEdge, rowEdge + 1].filter(
    (y) => pixel(midX, y) === colors.divider,
  );
  expect(dividerRows).toHaveLength(1);
  expect(pixel(last.x + last.width + 2, last.y + last.height / 2)).toBe(
    colors.background,
  );
  expect(pixel(last.x + last.width + 2, dividerRows[0])).toBe(
    colors.background,
  );
  await addButton(page).click();
  await page.screenshot({ path: testInfo.outputPath("desktop-add.png") });
  await page.keyboard.press("Escape");

  for (const [width, columns] of [
    [1200, 5],
    [980, 4],
    [600, 3],
    [390, 2],
    [320, 2],
  ]) {
    await page.setViewportSize({ width, height: 844 });
    await checkGrid(page, columns);
  }
});

test("keeps Pin details open during interior clicks, scrolling, and drags across its edge", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 410 });
  await useBoardFixture(page, { pins: samplePins });
  await page.goto("/");
  await tiles(page).first().click();
  const dialog = page.getByRole("dialog", { name: "Pin details" });
  await expect(dialog).toBeVisible();
  const box = (await dialog.boundingBox())!;
  const outside = 1;
  const inside = box.x + 8;
  const y = box.y + box.height / 2;

  await page.mouse.click(inside, y);
  await expect(dialog).toBeVisible();
  expect(
    await dialog.evaluate((node) => node.scrollHeight > node.clientHeight),
  ).toBe(true);
  await page.mouse.move(box.x + box.width - 3, y);
  await page.mouse.wheel(0, 150);
  await expect
    .poll(() => dialog.evaluate((node) => node.scrollTop))
    .toBeGreaterThan(0);
  await page.mouse.click(box.x + box.width - 3, y);
  await expect(dialog).toBeVisible();

  for (const [from, to] of [
    [inside, outside],
    [outside, inside],
  ]) {
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 4 });
    await page.mouse.up();
    await expect(dialog).toBeVisible();
  }
  await page.mouse.click(outside, y);
  await expect(dialog).toBeHidden();
  await expect(tiles(page).first()).toBeFocused();
});

test("scrolls the sidebar as one pane with Settings open on a short screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1040, height: 320 });
  const tags = Array.from({ length: 10 }, (_, index) => ({
    name: `collection ${index}`,
    label: `Collection ${index}`,
  }));
  await useBoardFixture(page, {
    pins: [makePin(0, { tags }), ...samplePins.slice(1)],
  });
  await page.goto("/");
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  const brand = sidebar.getByText("Micropin", { exact: true });
  const menu = page.getByRole("menu", { name: "Theme" });
  const lastTag = sidebar.getByRole("button", { name: "Collection 9" });
  const sidebarScroll = () => sidebar.evaluate((node) => node.scrollTop);
  const boardScroll = () => page.evaluate(() => window.scrollY);

  await settings(page).click();
  await expect(menu).toBeInViewport();
  const brandY = (await brand.boundingBox())!.y;

  await page.mouse.move(100, 300);
  await page.mouse.wheel(0, 1000);
  await expect(lastTag).toBeInViewport();
  expect(await sidebarScroll()).toBeGreaterThan(0);
  await expect(menu).not.toBeInViewport();
  expect((await brand.boundingBox())!.y).toBe(brandY);
  expect(await boardScroll()).toBe(0);

  const scrolledSidebar = await sidebarScroll();
  await page.mouse.move(400, 280);
  await page.mouse.wheel(0, 150);
  await expect.poll(boardScroll).toBeGreaterThan(0);
  expect(await sidebarScroll()).toBe(scrolledSidebar);
  expect((await brand.boundingBox())!.y).toBe(brandY);
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test("overlays a scrollable sidebar and keeps the keyboard, touch, and history controls usable", async ({
    page,
  }, testInfo) => {
    const tags = Array.from({ length: 20 }, (_, index) => ({
      name: `collection ${index}`,
      label: `Collection ${index}`,
    }));
    await useBoardFixture(page, {
      pins: [makePin(0, { tags }), ...samplePins.slice(1)],
    });
    await page.goto("/");
    await expect(tiles(page)).toHaveCount(samplePins.length);
    const toggle = page.getByRole("button", { name: "Toggle sidebar" });
    const navigation = page.getByRole("navigation", { name: "Filter by tag" });
    const main = page.getByRole("main", { name: "Image board" });
    const boardBefore = await main.boundingBox();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(navigation).toBeHidden();
    await expectFloatingAdd(page);
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(navigation).toBeVisible();
    expect(await main.boundingBox()).toEqual(boardBefore);
    const finalTag = navigation.getByRole("button", { name: "Collection 19" });
    await finalTag.scrollIntoViewIfNeeded();
    await expect(finalTag).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.screenshot({
      path: testInfo.outputPath("phone-sidebar-dark.png"),
    });

    await settings(page).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(settings(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toBeFocused();

    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const album = navigation.getByRole("button", { name: "Album Art" });
    await album.tap();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("tag"))
      .toBe("album art");
    await expect(tiles(page)).toHaveCount(6);
    await page.goBack();
    await expect(tiles(page)).toHaveCount(7);
    await page.goForward();
    await expect(tiles(page)).toHaveCount(6);
    if ((await toggle.getAttribute("aria-expanded")) === "true")
      await toggle.tap();

    await addButton(page).tap();
    await expectDialogPalette(page, "Add pin");
    await page.screenshot({ path: testInfo.outputPath("phone-add.png") });
    await page.getByRole("button", { name: "Close" }).tap();
    await tiles(page).first().tap();
    await expectDialogPalette(page, "Pin details");
    const detailImage = page
      .getByRole("dialog", { name: "Pin details" })
      .getByRole("img");
    await detailImage.evaluate((image) => (image as HTMLImageElement).decode());
    await page.screenshot({ path: testInfo.outputPath("phone-details.png") });
    await page.touchscreen.tap(1, 1);
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(tiles(page).first()).toBeFocused();

    await page.setViewportSize({ width: 320, height: 700 });
    await expectFloatingAdd(page);
    await toggle.tap();
    await expect(settings(page)).toBeInViewport();
    await settings(page).tap();
    const warm = page.getByRole("menuitemradio", { name: "Warm" });
    await expect(warm).toBeInViewport();
    await warm.tap();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "warm");
    await page.screenshot({
      path: testInfo.outputPath("narrow-sidebar-warm.png"),
    });
    await toggle.tap();
    await addButton(page).tap();
    await expectDialogPalette(page, "Add pin");
    await page.screenshot({ path: testInfo.outputPath("narrow-add.png") });
    await page.getByRole("button", { name: "Close" }).tap();
    await tiles(page).first().tap();
    await expectDialogPalette(page, "Pin details");
    await detailImage.evaluate((image) => (image as HTMLImageElement).decode());
    await page.screenshot({ path: testInfo.outputPath("narrow-details.png") });
  });
});
