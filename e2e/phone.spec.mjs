import { test, expect } from "@playwright/test";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";

test.use({ viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

async function openPdf(page, pages, name = "Fizik Bilgili Vekil Modeller Mikroşerit Yama Anten.pdf") {
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#emptyOpenButton").tap();
  await (await chooser).setFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(createPdfFixture(pages)) });
  await expect(page.locator("#pageTotal")).toHaveText(String(pages));
}
const chooseTool = async (page, id) => {
  await page.locator("#moreButton").tap();
  await page.locator(id).tap();
};
const layers = page => page.evaluate(() => history.state?.layers ?? 0);

test("the toolbar fits a phone and every other tool is in the menu", async ({ page }) => {
  await page.goto("");
  await expect(page.locator("#moreButton")).toBeHidden();
  await openPdf(page, 120);
  for (const width of [430, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 700 });
    const result = await page.evaluate(() => {
      const bar = document.querySelector(".topbar");
      return {
        overflow: bar.scrollWidth - bar.clientWidth,
        wrong: ["menuButton", "searchToggle", "moreButton"].filter(id => {
          const box = document.getElementById(id).getBoundingClientRect();
          return box.width < 44 || box.height < 44 || box.left < 0 || box.right > innerWidth;
        }),
        name: document.getElementById("fileLabel").clientWidth > 40,
      };
    });
    expect(result, `at ${width}px`).toEqual({ overflow: 0, wrong: [], name: true });
  }
  await page.locator("#moreButton").tap();
  const tools = ["#thumbsToggle", "#fitMenuButton", "#directionButton", "#presentationButton", "#pdfInfoButton", "#printButton"];
  for (const id of tools) {
    await expect(page.locator(id)).toBeInViewport({ ratio: 1 });
    expect((await page.locator(id).boundingBox()).height).toBeGreaterThanOrEqual(44);
  }
  await page.locator("#directionButton").tap();
  await expect(page.locator("#printButton")).toBeHidden();
  await page.locator('[data-orientation="spread"]').tap();
  await expect(page.locator("#pages")).toHaveClass(/spread/);
  await expect(page.locator("#directionMenu")).toBeHidden();

  // A wider window has the tools in the toolbar again, in their old order.
  await page.setViewportSize({ width: 1200, height: 700 });
  await expect(page.locator("#moreButton")).toBeHidden();
  await expect.poll(() => page.locator(".file-group > *").evaluateAll(all => all.map(element => element.id)))
    .toEqual(["activeWorkspaceLabel", "fileLabel", "addPagesToolbar", "exportLinkedPdf", "pdfInfoButton", "printButton", "savePdfButton"]);
  await expect(page.locator("#printButton")).toBeInViewport({ ratio: 1 });
});

test("the toolbar of a tablet keeps every tool in view", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.goto("");
  await openPdf(page, 120);
  for (const width of [640, 744, 800, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => {
      const bar = document.querySelector(".topbar");
      return {
        overflow: bar.scrollWidth - bar.clientWidth,
        wrong: ["menuButton", "prevPage", "nextPage", "searchToggle", "presentationButton", "fitMenuButton", "directionButton", "thumbsToggle"]
          .filter(id => {
            const box = document.getElementById(id).getBoundingClientRect();
            return box.width < 44 || box.height < 44 || box.left < 0 || box.right > innerWidth;
          }),
      };
    }), `at ${width}px`).toEqual({ overflow: 0, wrong: [] });
  }
});

test("a page fills the width of a phone, and thumbnails open only on request", async ({ page }) => {
  await page.goto("");
  await openPdf(page, 12);
  await expect(page.locator("#thumbsPane")).toBeHidden();
  await expect.poll(async () => (await page.locator(".page-shell").first().boundingBox()).width).toBeGreaterThan(365);
  await chooseTool(page, "#thumbsToggle");
  await page.locator('[data-thumbs="bottom"]').tap();
  await expect(page.locator("#thumbsPane")).toBeVisible();
  await page.locator('.thumb-item[data-index="2"]').tap();
  await expect(page.locator("#pageInput")).toHaveValue("3");
  // What a phone hides stays visible on a computer: backups are shared between both.
  await page.setViewportSize({ width: 1200, height: 700 });
  await expect(page.locator("#thumbsPane")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(page.locator("#thumbsPane")).toBeHidden();
  await expect(page.locator("#pageInput")).toHaveValue("3");
});

test("a phone on its side shows readable pages and no thumbnails", async ({ page }) => {
  await page.goto("");
  await openPdf(page, 12);
  await page.locator("#pageInput").fill("4");
  await page.locator("#pageInput").press("Enter");
  await page.setViewportSize({ width: 740, height: 360 });
  await expect(page.locator("#thumbsPane")).toBeHidden();
  await expect.poll(async () => (await page.locator(".page-shell.current-page").boundingBox()).width).toBeGreaterThan(600);
  await expect(page.locator("#pageInput")).toHaveValue("4");
  await page.setViewportSize({ width: 390, height: 740 });
  await expect.poll(async () => (await page.locator(".page-shell.current-page").boundingBox()).width).toBeLessThan(390);
  await expect(page.locator("#pageInput")).toHaveValue("4");
});

test("jumping in a long PDF lands exactly on the page", async ({ page }) => {
  await page.goto("");
  await openPdf(page, 600);
  await page.locator("#pageInput").fill("500");
  await page.locator("#pageInput").press("Enter");
  await expect(page.locator("#pageInput")).toHaveValue("500");
  // The position does not depend on which pages exist in the page right now.
  const error = () => page.evaluate(() => {
    const viewer = document.querySelector("#viewer"), style = getComputedStyle(document.querySelector("#pages"));
    const shell = document.querySelector('.page-shell[data-index="499"]');
    const top = shell.getBoundingClientRect().top - viewer.getBoundingClientRect().top + viewer.scrollTop;
    return Math.abs(top - parseFloat(style.paddingTop) - 499 * (shell.offsetHeight + parseFloat(style.rowGap)));
  });
  await expect.poll(error).toBeLessThan(2);
});

test("Back closes what is open on top and leaves the page only after that", async ({ page }) => {
  await page.goto("");
  await openPdf(page, 5);
  expect(await layers(page)).toBe(0);

  await page.locator("#menuButton").tap();
  await expect(page.locator("#workspaceSidebar")).toHaveClass(/is-open/);
  await page.goBack();
  await expect(page.locator("#workspaceSidebar")).not.toHaveClass(/is-open/);

  await page.locator("#searchToggle").tap();
  await page.locator("#moreButton").tap();
  await expect.poll(() => layers(page)).toBe(2);
  await page.locator("#pdfInfoButton").tap();
  await expect(page.locator("#pdfInfoDialog")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#pdfInfoDialog")).toBeHidden();
  await expect(page.locator("#searchPanel")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#searchPanel")).toBeHidden();

  // Closing with a button takes its history entry along.
  await page.locator("#menuButton").tap();
  await page.locator("#openLibrary").tap();
  await expect(page.locator("#libraryPage")).toBeVisible();
  await expect.poll(() => layers(page)).toBe(1);
  await page.goBack();
  await expect(page.locator("#libraryPage")).toBeHidden();
  await page.locator("#menuButton").tap();
  await page.locator("#closeSidebar").tap();
  await expect.poll(() => layers(page)).toBe(0);
  await expect(page.locator("#pageTotal")).toHaveText("5");

  await page.goBack();
  await expect(page).toHaveURL("about:blank");
});

test("a reload does not leave empty steps for Back", async ({ page }) => {
  await page.goto("");
  await page.locator("#menuButton").tap();
  await expect.poll(() => layers(page)).toBe(1);
  await page.reload();
  await expect.poll(() => layers(page)).toBe(0);
  await expect(page.locator("#workspaceSidebar")).not.toHaveClass(/is-open/);
  await page.goBack();
  await expect(page).toHaveURL("about:blank");
});

test("two fingers zoom for as long as they move", async ({ page }) => {
  await page.goto("");
  await openPdf(page, 5);
  const paper = page.locator("#viewer canvas").first();
  await expect(paper).toBeVisible();
  const before = (await paper.boundingBox()).width;
  // Real touches: they stay with the element they began on, which zooming replaces.
  const client = await page.context().newCDPSession(page);
  const touch = (type, spread) => client.send("Input.dispatchTouchEvent", {
    type, touchPoints: spread ? [{ x: 195 - spread, y: 350, id: 0 }, { x: 195 + spread, y: 350, id: 1 }] : [],
  });
  const pinch = async (from, to) => {
    await touch("touchStart", from);
    for (let step = 1; step <= 10; step++) await touch("touchMove", from + (to - from) * step / 10);
    await touch("touchEnd");
  };
  await pinch(50, 100);
  await expect.poll(async () => (await paper.boundingBox()).width / before).toBeGreaterThan(1.7);
  const large = (await paper.boundingBox()).width;
  await pinch(120, 60);
  await expect.poll(async () => (await paper.boundingBox()).width / large).toBeLessThan(0.65);
});

test("a selection changed by its handles can still be saved", async ({ page }) => {
  await page.goto("");
  await openPdf(page, 3);
  const text = page.locator('.page-shell[data-index="0"] .textLayer span').filter({ hasText: /\S/ }).first();
  await text.waitFor({ state: "attached" });
  const select = (length) => text.evaluate((span, length) => {
    const node = document.createTreeWalker(span, NodeFilter.SHOW_TEXT).nextNode();
    getSelection().setBaseAndExtent(node, 0, node, Math.min(length, node.length));
    return getSelection().getRangeAt(0).getBoundingClientRect().width;
  }, length);
  await select(3);
  await expect(page.locator("#saveSelection")).toBeVisible();
  const chosen = await select(8);
  await page.waitForTimeout(500);
  expect(await text.evaluate((span) => span.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true })))).toBe(false);
  await page.locator("#saveSelection").tap();
  await expect(page.locator("#selectionMenu")).toBeHidden();
  const mark = await page.locator('.page-shell[data-index="0"] .page-highlight').first().boundingBox();
  expect(Math.abs(mark.width - chosen)).toBeLessThan(6);
});
