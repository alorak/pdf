import { test, expect } from "@playwright/test";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";

const pick = async (page, button, name, pages) => {
  const chooser = page.waitForEvent("filechooser");
  await button.click();
  await (await chooser).setFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(createPdfFixture(pages)) });
};

test("a first visit shows no technical notice and no page count", async ({ page }) => {
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => {
    window.toasts = [];
    new MutationObserver(() => window.toasts.push(document.querySelector("#toast").textContent))
      .observe(document.querySelector("#toast"), { childList: true, characterData: true, subtree: true });
  }));
  await page.goto("");
  await expect(page.locator("body")).not.toHaveCSS("pointer-events", "none");
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.toasts)).toEqual([]);
  await expect(page.locator("#pageInput")).toHaveValue("");
  await expect(page.locator("#pageTotal")).toHaveText("—");
  await expect(page.locator("#workspaceSidebar")).toHaveCSS("box-shadow", "none");
});

test("only replacing a PDF asks first, and the library offers one new workspace", async ({ page }) => {
  await page.goto("");
  await pick(page, page.locator("#emptyOpenButton"), "first.pdf", 2);
  await expect(page.locator("#pageTotal")).toHaveText("2");
  await expect(page.locator("#replaceDialog")).toBeHidden();

  await page.locator("#menuButton").click();
  await pick(page, page.locator(".workspace-open").first(), "second.pdf", 3);
  await expect(page.locator("#replaceDialog")).toBeVisible();
  await expect(page.locator("#pageTotal")).toHaveText("2");
  await page.locator("#confirmReplace").click();
  await expect(page.locator("#pageTotal")).toHaveText("3");

  await page.locator("#menuButton").click();
  await page.locator("#openLibrary").click();
  await expect(page.locator("#librarySummary")).toHaveText(/^1 PDF · /);
  await expect(page.locator(".library-workspace-card")).toHaveCount(2);
  await page.locator(".library-workspace-card.is-uncreated button").click();
  await expect(page.locator("#activeWorkspaceLabel")).toHaveText("W2");
});
