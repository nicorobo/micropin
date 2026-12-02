import { expect, test } from "@playwright/test";
import { imageBytes, makePin, useBoardFixture } from "./board-fixture";

test("adds uploads and imported images without reloading the pin pages", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 500 });
  const pins = Array.from({ length: 13 }, (_, index) =>
    makePin(index, { note: `Existing pin ${index + 1}` }),
  );
  const fixture = await useBoardFixture(page, { pins, pageSize: 10 });
  await page.goto("/");

  const originalLastPin = page.getByRole("button", {
    name: "Open pin: Existing pin 13",
  });
  await page
    .getByRole("button", { name: "Load more" })
    .scrollIntoViewIfNeeded();
  await expect(originalLastPin).toBeVisible();
  expect(fixture.queries.some(({ cursor }) => cursor !== null)).toBe(true);
  const queryCount = fixture.queries.length;

  const addPin = page.getByRole("button", { name: "Add pin", exact: true });
  const dialog = page.getByRole("dialog", { name: "Add pin" });
  await addPin.click();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "new-upload.jpg",
    mimeType: "image/jpeg",
    buffer: await imageBytes(0, "original"),
  });
  await expect(
    page.getByRole("button", { name: "Open pin: new-upload.jpg" }),
  ).toBeVisible();
  await expect(originalLastPin).toBeVisible();

  await addPin.click();
  await dialog
    .getByRole("textbox", { name: "Link URL" })
    .fill("https://open.spotify.com/album/test");
  await dialog.getByRole("button", { name: "Preview link" }).click();
  await dialog.getByRole("button", { name: "Save pin" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /^Open pin/ })).toHaveCount(15);
  await expect(originalLastPin).toBeVisible();
  expect(fixture.queries).toHaveLength(queryCount);
});
