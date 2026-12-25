import { test, expect } from "@playwright/test";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";

// Stand in for the desktop shell by replacing the same module it replaces.
async function openWithHost(page) {
  await page.route("**/pdf/src/platform.js*", route => route.fulfill({
    contentType: "text/javascript",
    body: `export const saveFile = async (blob, name) => { window.saved = { name, size: blob.size }; return window.allowSave !== false; };
      export const connectHost = actions => { window.host = actions; };
      export const publishRecents = recents => { window.recents = recents; };`,
  }));
  await page.goto("");
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
}
const openExternal = (page, name, pages) => page.evaluate(async ([fileName, base64]) => {
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  await window.host.openExternalPdf(new File([bytes], fileName, { type: "application/pdf" }));
}, [name, Buffer.from(createPdfFixture(pages, { prefix: name.replace(/\W/g, " ").toUpperCase() })).toString("base64")]);
const label = page => page.locator("#activeWorkspaceLabel");

test("a PDF opened by the system never replaces an existing one", async ({ page }) => {
  await openWithHost(page);
  await openExternal(page, "first.pdf", 3);
  await expect(page.locator("#pageTotal")).toHaveText("3");
  await expect(label(page)).toHaveText("W1");
  await openExternal(page, "second.pdf", 4);
  await expect(page.locator("#pageTotal")).toHaveText("4");
  await expect(label(page)).toHaveText("W2");
  await openExternal(page, "first.pdf", 3);
  await expect(page.locator("#pageTotal")).toHaveText("3");
  await expect(label(page)).toHaveText("W1");
  expect(await page.evaluate(async () => {
    const { readWorkspaceData } = await import("/pdf/src/workspace-data.js");
    return (await readWorkspaceData()).state.items.map(item => item.fileName);
  })).toEqual(["first.pdf", "second.pdf"]);
});

test("recent PDFs and bookmarks are published and lead back to their page", async ({ page }) => {
  await openWithHost(page);
  await openExternal(page, "first.pdf", 3);
  await expect(page.locator("#pageTotal")).toHaveText("3");
  await page.locator("#pageInput").fill("3");
  await page.locator("#pageInput").press("Enter");
  // The menu closes while the reader is still scrolling to the page.
  await expect(async () => {
    await page.locator('.page-shell[data-index="2"]').click({ button: "right", position: { x: 20, y: 200 } });
    await page.locator("#bookmarkPage").click({ timeout: 500 });
  }).toPass();
  await openExternal(page, "second.pdf", 4);
  await expect(page.locator("#pageTotal")).toHaveText("4");
  await expect.poll(() => page.evaluate(() => window.recents)).toEqual({
    pdfs: [{ workspaceId: 2, fileName: "second.pdf" }, { workspaceId: 1, fileName: "first.pdf" }],
    bookmarks: [{ workspaceId: 1, documentName: "first.pdf", page: 3, title: "first.pdf", text: "" }],
  });
  await page.evaluate(() => window.host.openBookmark(window.recents.bookmarks[0]));
  await expect(label(page)).toHaveText("W1");
  await expect(page.locator("#pageInput")).toHaveValue("3");
  await page.evaluate(() => window.host.openRecentPdf({ workspaceId: 2 }));
  await expect(page.locator("#pageTotal")).toHaveText("4");
});

test("a cancelled save is not reported as a finished backup", async ({ page }) => {
  await openWithHost(page);
  await page.evaluate(() => { window.allowSave = false; window.host.backup(); });
  await expect(page.locator("#backupStatus")).toHaveText("Yedekleme iptal edildi.");
});
