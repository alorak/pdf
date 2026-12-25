import { test, expect } from "@playwright/test";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";

const position = page => page.locator("#viewer").evaluate(viewer => Math.round(viewer.scrollTop));

async function openAtPage(page, pages, target) {
  await page.goto("");
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#emptyOpenButton").click();
  await (await chooser).setFiles({ name: "long.pdf", mimeType: "application/pdf", buffer: Buffer.from(createPdfFixture(pages)) });
  await page.locator("#confirmReplace").click();
  await expect(page.locator("#pageTotal")).toHaveText(String(pages));
  await page.locator("#pageInput").fill(String(target));
  await page.locator("#pageInput").press("Enter");
  await page.waitForTimeout(1200); // smooth scroll and its tracking pause
  // Rest in the middle of the page, not exactly on its top edge.
  await page.locator("#viewer").evaluate(viewer => { viewer.scrollTop += 137; });
  await page.waitForTimeout(1000);
}
async function visitLibrary(page, whileOpen = async () => {}) {
  await page.locator("#menuButton").click();
  await page.locator("#openLibrary").click();
  await expect(page.locator("#libraryPage")).toBeVisible();
  await page.waitForTimeout(400);
  await whileOpen();
  await page.locator("#menuButton").click();
  await page.locator(".workspace-choice.active").click();
  await expect(page.locator("#libraryPage")).toBeHidden();
  await page.waitForTimeout(900); // longer than the debounced position save
}

for (const [kind, pages, target] of [["short", 12, 5], ["virtualized", 300, 140]]) {
  test(`returning from the library keeps the reading position (${kind} PDF)`, async ({ page }) => {
    await openAtPage(page, pages, target);
    const before = { page: await page.locator("#pageInput").inputValue(), zoom: await page.locator("#zoomInput").inputValue(), top: await position(page) };
    expect(before.page).toBe(String(target));
    for (let visit = 0; visit < 3; visit++) {
      await visitLibrary(page);
      expect(await page.locator("#pageInput").inputValue()).toBe(before.page);
      expect(await page.locator("#zoomInput").inputValue()).toBe(before.zoom);
      expect(Math.abs(await position(page) - before.top)).toBeLessThanOrEqual(2);
    }
    await expect(page.locator(".current-page canvas")).toBeVisible();
    await page.reload();
    await expect(page.locator("#pageInput")).toHaveValue(before.page);
  });
}

test("a window resized while the library is open still returns to the same page", async ({ page }) => {
  await openAtPage(page, 12, 5);
  await visitLibrary(page, () => page.setViewportSize({ width: 1000, height: 700 }));
  await expect(page.locator("#pageInput")).toHaveValue("5");
  await expect(page.locator(".current-page")).toBeInViewport();
});

test("a PDF that loads behind the library still opens at its saved page", async ({ page }) => {
  await openAtPage(page, 12, 5);
  // Hold the stored PDF back so the library opens first.
  await page.addInitScript(() => {
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function arrayBuffer() {
      await new Promise(resolve => setTimeout(resolve, 2000));
      return read.call(this);
    };
  });
  await page.reload();
  // Pointer input waits for the PDF at startup; the keyboard and native menus do not.
  await page.locator("#openLibrary").evaluate(button => button.click());
  await expect(page.locator("#pageTotal")).toHaveText("0");
  await expect(page.locator("#pageTotal")).toHaveText("12", { timeout: 15000 });
  await page.waitForTimeout(500);
  await page.locator("#menuButton").click();
  await page.locator(".workspace-choice.active").click();
  await page.waitForTimeout(1200);
  await expect(page.locator("#pageInput")).toHaveValue("5");
  await expect(page.locator(".current-page")).toBeInViewport();
});
