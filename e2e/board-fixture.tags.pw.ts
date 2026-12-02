import { expect, test } from "@playwright/test";
import { MAX_PIN_TAGS } from "../shared/api";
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

test.describe("bulk tagging on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("selects across pages, retries a batch, and reports each outcome", async ({
    page,
  }) => {
    const portrait = { name: "portrait", label: "Portrait" };
    const texture = { name: "texture", label: "Texture" };
    const pins = Array.from({ length: 22 }, (_, index) =>
      makePin(index, { note: `Pin ${index}`, tags: [portrait] }),
    );
    pins[0].tags.push(texture);
    pins[1].tags = [
      portrait,
      ...Array.from({ length: MAX_PIN_TAGS - 1 }, (_, index) => ({
        name: `tag ${index}`,
        label: `Tag ${index}`,
      })),
    ];
    const fixture = await useBoardFixture(page, {
      pins,
      pageSize: 16,
      failBulkTag: true,
    });
    await page.goto("/");
    const select = page.getByRole("button", {
      name: "Select pins",
      exact: true,
    });
    const selectionTile = (index: number) =>
      page.getByRole("button", {
        name: `Select pin: Pin ${index}`,
        exact: true,
      });
    await select.tap();
    await selectionTile(0).tap();
    await selectionTile(1).press("Space");
    await selectionTile(2).tap();
    await expect(selectionTile(1)).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("button", { name: "Load more" })
      .scrollIntoViewIfNeeded();
    await selectionTile(19).tap();
    await expect(
      page.getByRole("status").filter({ hasText: "4 selected" }),
    ).toBeVisible();
    expect(fixture.queries.some(({ cursor }) => cursor !== null)).toBe(true);
    const queries = fixture.queries.length;
    await page.evaluate(
      async (id) => void (await fetch(`/api/pins/${id}`, { method: "DELETE" })),
      pins[2].id,
    );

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
    expect(fixture.bulkTags).toEqual(
      Array(2).fill({
        pinIds: [pins[0].id, pins[1].id, pins[2].id, pins[19].id],
        label: "Texture",
      }),
    );
    expect(fixture.queries).toHaveLength(queries);

    const filter = page
      .getByRole("navigation", { name: "Filter by tag" })
      .getByRole("button", { name: "Texture", exact: true });
    await expect(filter).toHaveAccessibleDescription("2 pins");
    await filter.tap();
    await expect(select).toBeVisible();
    await sidebar.tap();
    await select.tap();
    await selectionTile(19).tap();
    await page.goBack();
    await expect(select).toBeVisible();
  });
});
