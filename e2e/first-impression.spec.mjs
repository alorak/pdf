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

test("a removed bookmark comes back with its highlights, order and later additions", async ({ page }) => {
  await page.goto("");
  await pick(page, page.locator("#emptyOpenButton"), "first.pdf", 3);
  const thumb = number => page.locator(".thumb-item").nth(number - 1);
  const menu = async (number, item) => { await thumb(number).click({ button: "right" }); await page.locator(item).click(); };
  await menu(2, "#bookmarkPage");
  await menu(1, "#bookmarkPage");
  const saved = () => page.evaluate(async () => {
    const { readWorkspaceData } = await import("/pdf/src/workspace-data.js");
    const [{ notes, bookmarkOrder }] = (await readWorkspaceData()).state.items;
    return { pages: notes.map(note => note.page), order: bookmarkOrder };
  });
  await expect.poll(saved).toEqual({ pages: [2, 1], order: expect.any(Array) });
  const before = await saved();
  await menu(2, "#bookmarkPage");
  await expect.poll(async () => (await saved()).pages).toEqual([1]);
  await page.locator("#toast button").click();
  await expect(page.locator("#toast")).toBeHidden();
  await expect.poll(saved).toEqual(before);

  await page.locator("#menuButton").click();
  await expect(page.locator(".workspace-choice small")).toHaveText("2 yer imi");
  await page.locator("#openLibrary").click();
  await expect(page.locator(".library-bookmark-badge")).toHaveText("2");
  await expect(page.locator("#libraryOrphans")).toBeHidden();
  await expect(page.locator("#integrityRefresh")).toBeHidden();
  await page.locator("#libraryMore summary").click();
  await page.locator("#integrityRefresh").click();
  await expect(page.locator("#integrityRefresh")).toBeHidden();
  await expect(page.locator("#integrityStatus")).not.toBeEmpty();
});
