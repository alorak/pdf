import { test, expect } from "@playwright/test";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";

test("a narrow window shortens the file name and hides zoom, never paging, search or the view menus", async ({ page }) => {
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
    await expect(page.locator(".zoom-controls")).toBeVisible({ visible: width > 1040 });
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
