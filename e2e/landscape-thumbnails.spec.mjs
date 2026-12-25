import { test, expect } from "@playwright/test";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";

async function open(page, pages, isLandscape) {
  await page.goto("");
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#emptyOpenButton").click();
  await (await chooser).setFiles({ name: "slides.pdf", mimeType: "application/pdf", buffer: createPdfFixture(pages, { isLandscape }) });
  await page.locator("#confirmReplace").click();
  await expect(page.locator("#pageTotal")).toHaveText(String(pages));
}
const preview = (page, index) => page.locator(`.thumb-item[data-index="${index}"] .thumb-preview`);
/** Width by height of a preview whose page has been drawn. */
async function drawnRatio(page, index) {
  await expect(preview(page, index).locator("canvas")).toBeVisible();
  const { width, height } = await preview(page, index).boundingBox();
  return width / height;
}

test("each preview has the shape of its page, at the side and at the bottom", async ({ page }) => {
  await open(page, 4, index => index !== 1);
  for (const place of ["left", "bottom"]) {
    if (place === "bottom") {
      await page.locator("#thumbsToggle").click();
      await page.locator('[data-thumbs="bottom"]').click();
    }
    await expect.poll(() => drawnRatio(page, 0)).toBeCloseTo(16 / 9, 1);
    await expect.poll(() => drawnRatio(page, 1)).toBeLessThan(0.8);
    await expect.poll(() => drawnRatio(page, 2)).toBeCloseTo(16 / 9, 1);
  }
  // The main view still sizes a page that differs from the first one.
  await preview(page, 1).click();
  await expect(page.locator('.page-shell[data-index="1"] canvas')).toBeVisible();
  const shell = await page.locator('.page-shell[data-index="1"]').boundingBox();
  expect(shell.width / shell.height).toBeLessThan(0.8);
});

test("a long landscape PDF scrolls to the right preview", async ({ page }) => {
  await open(page, 320, () => true);
  const list = page.locator("#thumbList");
  await expect(list).toHaveClass(/virtual-thumbnails/);
  for (const place of ["left", "bottom"]) {
    if (place === "bottom") {
      await page.locator("#thumbsToggle").click();
      await page.locator('[data-thumbs="bottom"]').click();
    }
    for (const target of [160, 320, 1]) {
      await page.locator("#pageInput").fill(String(target));
      await page.locator("#pageInput").press("Enter");
      await expect(preview(page, target - 1)).toBeInViewport({ ratio: 0.9 });
      expect(await drawnRatio(page, target - 1)).toBeCloseTo(16 / 9, 1);
    }
    // Spacers and items agree, so the list does not grow or shrink while scrolling.
    const extent = () => list.evaluate((el, side) => side === "left" ? el.scrollHeight : el.scrollWidth, place);
    const atStart = await extent();
    await list.evaluate(el => { el.scrollTop = el.scrollHeight / 2; el.scrollLeft = el.scrollWidth / 2; });
    await page.waitForTimeout(300);
    expect(Math.abs(await extent() - atStart)).toBeLessThanOrEqual(2);
  }
});

test("a page number being typed survives a redraw", async ({ page }) => {
  await open(page, 4, () => false);
  await page.locator("#pageInput").fill("3");
  const zoom = await page.locator("#zoomInput").inputValue();
  await page.setViewportSize({ width: 900, height: 700 });
  await expect(page.locator("#zoomInput")).not.toHaveValue(zoom); // The page was fitted again.
  await expect(page.locator("#pageInput")).toHaveValue("3");
  await page.locator("#pageInput").press("Enter");
  await expect(page.locator('.thumb-item[data-index="2"]')).toHaveClass(/active/);
  await page.locator("#pageInput").fill("99");
  await page.locator("#pageInput").press("Enter");
  await expect(page.locator("#pageInput")).toHaveValue("4");
});

test("Control+Command+F is left to macOS, either key alone searches", async ({ page }) => {
  await open(page, 2, () => false);
  await page.keyboard.press("Control+Meta+f");
  await expect(page.locator("#searchPanel")).toBeHidden();
  await page.keyboard.press("Meta+f");
  await expect(page.locator("#searchPanel")).toBeVisible();
});
