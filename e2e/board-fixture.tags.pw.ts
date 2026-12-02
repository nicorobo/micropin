import { expect, test } from "@playwright/test";
import { makePin, useBoardFixture } from "./board-fixture";

test("picks an existing tag immediately and finds normalized matches by keyboard", async ({
  page,
}) => {
  const target = makePin(0, { note: "Target", tags: [] });
  const other = makePin(1, {
    tags: [
      { name: "album art", label: "Album Art" },
      { name: "design", label: "Design" },
    ],
  });
  const fixture = await useBoardFixture(page, { pins: [target, other] });
  await page.goto("/");
  const tile = page.getByRole("button", { name: "Open pin: Target" });
  await tile.click();

  const detail = page.getByRole("dialog", { name: "Pin details" });
  const search = detail.getByRole("searchbox", { name: "Search tags" });
  await expect(search).toBeVisible();
  await detail
    .getByRole("button", { name: "Design", exact: true })
    .press("Enter");
  await expect(search).toBeFocused();
  await expect(
    detail.getByRole("button", { name: "Remove tag Design" }),
  ).toBeVisible();

  await expect(
    detail.getByRole("button", { name: "Design", exact: true }),
  ).toHaveCount(0);
  await search.fill("  ALBUM   art ");
  await expect(
    detail.getByRole("button", { name: "Album Art", exact: true }),
  ).toBeVisible();
  await expect(detail.getByRole("button", { name: /^Create/ })).toHaveCount(0);
  await search.press("Enter");
  await expect(search).toHaveValue("");
  await expect(detail.getByRole("status")).toHaveText("Changes saved.");
  expect(fixture.updates.map(({ data }) => data.tagChanges?.add)).toEqual([
    ["Design"],
    ["Album Art"],
  ]);

  await search.press("Escape");
  await expect(detail).toBeHidden();
  await expect(tile).toBeFocused();
  await page.reload();
  await tile.click();
  await expect(
    detail.getByRole("button", { name: "Remove tag Design" }),
  ).toBeVisible();
  await expect(
    detail.getByRole("button", { name: "Remove tag Album Art" }),
  ).toBeVisible();
});

test("preserves queued detail tag edits when bulk tagging the same pin", async ({
  page,
}) => {
  const firstSave = Promise.withResolvers<void>();
  const target = makePin(0, { note: "Target", tags: [] });
  const other = makePin(1, { tags: [{ name: "texture", label: "Texture" }] });
  const fixture = await useBoardFixture(page, {
    pins: [target, other],
    beforeUpdate: async (_, attempt) => {
      if (attempt === 1) await firstSave.promise;
    },
  });
  try {
    await page.goto("/");
    const tile = page.getByRole("button", { name: "Open pin: Target" });
    await tile.click();
    const detail = page.getByRole("dialog", { name: "Pin details" });
    for (const name of ["Sketch", "Reference"]) {
      const search = detail.getByRole("searchbox", { name: "Search tags" });
      await search.fill(name);
      await search.press("Enter");
      await expect(
        detail.getByRole("button", { name: `Remove tag ${name}` }),
      ).toBeVisible();
    }
    await detail.getByRole("button", { name: "Close", exact: true }).click();
    await expect.poll(() => fixture.updates.length).toBe(1);
    const nav = page.getByRole("navigation", { name: "Filter by tag" });
    const add = nav.getByRole("button", {
      name: "Add Texture to selected pins",
      exact: true,
    });
    await expect(add).toHaveCount(0);
    await page
      .getByRole("button", { name: "Select pins", exact: true })
      .click();
    await expect(add).toBeDisabled();
    await page.getByRole("button", { name: "Select pin: Target" }).click();
    await add.press("Enter");
    await expect(nav.getByRole("status")).toHaveText("Adding “Texture”…");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(fixture.bulkTags).toHaveLength(0);
    firstSave.resolve();
    await expect(nav.getByRole("status")).toHaveText("Added to 1 pin.");
    await expect(add).toBeDisabled();
    await expect(add).toBeFocused();

    await page.getByRole("button", { name: "Done", exact: true }).click();
    await tile.click();
    for (const name of ["Sketch", "Reference", "Texture"])
      await expect(
        detail.getByRole("button", { name: `Remove tag ${name}` }),
      ).toBeVisible();
    await expect(detail.getByRole("status")).toHaveText("Changes saved.");
    expect(fixture.updates[1]?.data.tagChanges).toEqual({
      add: ["Reference"],
      remove: [],
    });
  } finally {
    firstSave.resolve();
  }
});

test("clears a delayed bulk-tag failure when the selection changes", async ({
  page,
}) => {
  const oldPin = makePin(0, {
    note: "Old selection",
    tags: [{ name: "portrait", label: "Portrait" }],
  });
  const newPin = makePin(1, {
    note: "New selection",
    tags: [{ name: "texture", label: "Texture" }],
  });
  const fixture = await useBoardFixture(page, { pins: [oldPin, newPin] });
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  await page.route(
    "**/api/pins/bulk-tag",
    async (route) => {
      started.resolve();
      await finish.promise;
      await route.fulfill({
        status: 503,
        json: {
          error: { code: "storage_unavailable", message: "Try again." },
        },
      });
    },
    { times: 1 },
  );

  try {
    await page.goto("/");
    const select = page.getByRole("button", {
      name: "Select pins",
      exact: true,
    });
    const sidebar = page.getByRole("navigation", { name: "Filter by tag" });
    await select.click();
    await page
      .getByRole("button", { name: "Select pin: Old selection" })
      .click();
    await sidebar
      .getByRole("button", { name: "Add Texture to selected pins" })
      .click();
    await started.promise;

    await sidebar.getByRole("button", { name: "Texture", exact: true }).click();
    await select.click();
    await page
      .getByRole("button", { name: "Select pin: New selection" })
      .click();
    const add = sidebar.getByRole("button", {
      name: "Add Portrait to selected pins",
    });
    await expect(add).toBeDisabled();
    finish.resolve();

    await expect(add).toBeEnabled();
    await expect(
      sidebar.getByRole("button", { name: "Retry tag" }),
    ).toHaveCount(0);
    await add.click();
    await expect(sidebar.getByRole("status")).toHaveText("Added to 1 pin.");
    expect(fixture.bulkTags).toEqual([
      { pinIds: [newPin.id], label: "Portrait" },
    ]);
  } finally {
    finish.resolve();
  }
});
