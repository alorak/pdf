import { test, expect } from "@playwright/test";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";

async function open(page, pages) {
  await page.goto("");
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#emptyOpenButton").click();
  await (await chooser).setFiles({ name: "book.pdf", mimeType: "application/pdf", buffer: Buffer.from(createPdfFixture(pages)) });
  await expect(page.locator("#pageTotal")).toHaveText(String(pages));
  await page.locator("#directionButton").click();
  await page.locator('[data-orientation="spread"]').click();
}
const box = (page, number) => page.locator(`.page-shell[data-index="${number - 1}"]`).boundingBox();
const goTo = async (page, number) => {
  await page.locator("#pageInput").fill(String(number));
  await page.locator("#pageInput").press("Enter");
};

test("two pages share a row, fit the window and turn together", async ({ page }) => {
  await open(page, 5);
  await expect.poll(async () => { const [a, b] = [await box(page, 1), await box(page, 2)]; return a.y === b.y && b.x > a.x + a.width; }).toBe(true);
  const viewer = await page.locator("#viewer").boundingBox();
  const inside = async (...numbers) => { for (const number of numbers) { const area = await box(page, number); if (area.x < viewer.x || area.x + area.width > viewer.x + viewer.width) return false; } return true; };
  expect(await inside(1, 2)).toBe(true);
  expect((await box(page, 3)).y).toBeGreaterThan((await box(page, 1)).y);

  await expect(page.locator("#prevPage")).toBeDisabled();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#pageInput")).toHaveValue("3");
  const width = (await box(page, 3)).width;
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#pageInput")).toHaveValue("5");
  expect((await box(page, 5)).width).toBe(width); // The last page has no neighbour.
  await expect(page.locator("#nextPage")).toBeDisabled();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#pageInput")).toHaveValue("3");

  // A page on the right stays the current one.
  await goTo(page, 4);
  await page.waitForTimeout(900);
  await page.locator("#viewer").evaluate(viewer => { viewer.scrollTop += 5; });
  await page.waitForTimeout(100);
  await expect(page.locator("#pageInput")).toHaveValue("4");

  await page.locator("#fitMenuButton").click();
  await page.locator('[data-fit="width"]').click();
  expect(await inside(3, 4)).toBe(true);
  expect((await box(page, 3)).width * 2).toBeGreaterThan(viewer.width * 0.8);

  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.locator('[data-orientation="spread"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#pageInput")).toHaveValue("4");
});

test("a long PDF keeps its pairs while only the pages nearby are built", async ({ page }) => {
  await open(page, 1001);
  for (const number of [500, 1001, 2]) {
    await goTo(page, number);
    const left = number % 2 ? number : number - 1;
    await expect(page.locator(`.page-shell[data-index="${left - 1}"] canvas`)).toBeVisible();
    await expect(page.locator("#pageInput")).toHaveValue(String(number));
    const viewer = await page.locator("#viewer").boundingBox();
    const area = await box(page, left);
    expect(area.y).toBeGreaterThanOrEqual(viewer.y - 2);
    expect(area.y).toBeLessThan(viewer.y + viewer.height / 2);
    if (left < 1001) expect((await box(page, left + 1)).y).toBe(area.y);
    expect(await page.locator(".page-shell").count()).toBeLessThan(90);
  }
  // Row by row through the window, without gaps or jumps.
  await goTo(page, 301);
  await page.waitForTimeout(900); // The page chosen above stays current for a moment.
  const start = await box(page, 301);
  await page.locator("#viewer").evaluate(viewer => { viewer.scrollTop += 4000; });
  const current = async () => Number(await page.locator("#pageInput").inputValue());
  await expect.poll(current).toBeGreaterThan(303);
  const shown = await current();
  expect(shown % 2).toBe(1);
  const row = start.height + 40;
  expect(Math.abs((await box(page, shown)).y - (start.y - 4000 + row * (shown - 301) / 2))).toBeLessThan(2);
});
