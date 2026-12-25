import { test, expect } from "@playwright/test";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";

async function openPdf(page, pages) {
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#emptyOpenButton").click();
  await (await chooser).setFiles({ name: "pages.pdf", mimeType: "application/pdf", buffer: Buffer.from(createPdfFixture(pages)) });
  await page.locator("#confirmReplace").click();
}

test("a narrow window shortens the file name and never hides paging, search or the view menus", async ({ page }) => {
  await page.goto("");
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#emptyOpenButton").click();
  await (await chooser).setFiles({
    name: "Fizik Bilgili Vekil Modeller Mikroşerit Yama Anten (1).pdf",
    mimeType: "application/pdf", buffer: Buffer.from(createPdfFixture(120)),
  });
  await page.locator("#confirmReplace").click();
  await expect(page.locator("#pageTotal")).toHaveText("120");
  // The desktop app on macOS also keeps room for the window buttons.
  await page.addStyleTag({ content: ".brand { padding-left: 72px; }" });

  for (const width of [1400, 1200, 1041, 1040, 870, 761, 760, 670, 640]) {
    await page.setViewportSize({ width, height: 700 });
    const result = await page.evaluate(() => {
      const bar = document.querySelector(".topbar");
      return {
        overflow: bar.scrollWidth - bar.clientWidth,
        outside: ["menuButton", "prevPage", "nextPage", "searchToggle", "presentationButton", "fitMenuButton", "directionButton", "thumbsToggle"]
          .filter(id => {
            const box = document.getElementById(id).getBoundingClientRect();
            return !box.width || box.left < 0 || box.right > window.innerWidth;
          }),
      };
    });
    expect(result, `at ${width}px`).toEqual({ overflow: 0, outside: [] });
  }
  await page.setViewportSize({ width: 870, height: 700 });
  expect(await page.locator("#fileLabel").evaluate(label => label.clientWidth)).toBeGreaterThan(100);
});

test("the logo and the file name keep the normal pointer", async ({ page }) => {
  await page.goto("");
  for (const target of [".brand-title", ".brand-dot", "#activeWorkspaceLabel", "#fileLabel", ".sidebar-section-heading"]) {
    await expect(page.locator(target)).toHaveCSS("cursor", "default");
  }
  for (const target of [".brand", ".file-group", "#workspaceSidebar"]) {
    await expect(page.locator(target)).toHaveCSS("user-select", "none");
  }
  await expect(page.locator("#menuButton")).toHaveCSS("cursor", "pointer");
});

test("the page field is ready for a new number and highlights itself, not the text", async ({ page }) => {
  await page.goto("");
  await openPdf(page, 12);
  await expect(page.locator("#pageTotal")).toHaveText("12");
  await page.locator("#pageInput").click();
  expect(await page.evaluate(() => getComputedStyle(document.querySelector("#pageInput"), "::selection").backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await expect(page.locator("#pageInput")).toHaveValue("7");
  await expect(page.locator("#pageInput")).not.toBeFocused();
});

test("all zoom controls are in the fit menu, which stays open for the buttons and the slider", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 700 });
  await page.goto("");
  await openPdf(page, 3);
  await expect(page.locator("#pageTotal")).toHaveText("3");
  await expect(page.locator("#zoomInput")).toBeHidden();
  const menu = page.locator("#fitMenu"), input = page.locator("#zoomInput"), row = page.locator("#customZoom");
  await page.locator("#fitMenuButton").click();
  await expect(row).not.toHaveClass(/is-selected/);
  await page.locator("#zoomRange").fill("100");
  await expect(input).toHaveValue("100");
  await page.locator("#zoomIn").click();
  expect(Number(await input.inputValue())).toBeGreaterThan(100);
  await page.locator("#zoomOut").click();
  await expect(input).toHaveValue("100");
  await expect(menu).toBeVisible();
  await expect(row).toHaveClass(/is-selected/);
  await input.click();
  await page.keyboard.type("135");
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(page.locator("#zoomInput")).toHaveValue("135");
  await page.locator("#fitMenuButton").click();
  await expect(row).toHaveClass(/is-selected/);
  await expect(input).toBeFocused();
  await page.keyboard.type("5");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(page.locator("#zoomInput")).toHaveValue("135");
  await page.locator("#fitMenuButton").click();
  await input.fill("");
  await page.keyboard.press("Enter");
  await expect(page.locator("#zoomInput")).toHaveValue("135");
  await page.locator("#fitMenuButton").click();
  await page.locator('[data-fit="page"]').click();
  await page.locator("#fitMenuButton").click();
  await expect(row).not.toHaveClass(/is-selected/);
});
