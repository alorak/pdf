import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";

async function openPdf(page) {
  await page.goto("");
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#emptyOpenButton").click();
  await (await chooser).setFiles({ name: "notlar.pdf", mimeType: "application/pdf", buffer: Buffer.from(createPdfFixture(2)) });
  await expect(page.locator("#pageTotal")).toHaveText("2");
}

test("comments go on selected text and on a place of the page, and the PDF keeps them", async ({ page }) => {
  await openPdf(page);
  const text = page.locator('.page-shell[data-index="0"] .textLayer span').filter({ hasText: /\S/ }).first();
  await text.waitFor({ state: "attached" });
  const box = await text.evaluate((span) => {
    const node = document.createTreeWalker(span, NodeFilter.SHOW_TEXT).nextNode();
    getSelection().setBaseAndExtent(node, 0, node, Math.min(7, node.length));
    const rect = getSelection().getRangeAt(0).getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(box.x, box.y, { button: "right" });
  await page.locator("#commentSelection").click();
  await expect(page.locator("#askDialogText")).toBeVisible();
  await page.locator("#askDialogText").fill("Önemli\ntanım");
  await page.locator("#askDialogConfirm").click();
  const first = page.locator('.page-shell[data-index="0"] .page-comment');
  await expect(first).toHaveAttribute("title", "Önemli\ntanım");
  await expect(page.locator('.page-shell[data-index="0"] .page-highlight').first()).toBeVisible();

  // A place on the second page that has no text.
  const second = page.locator('.page-shell[data-index="1"] .page-surface');
  await second.scrollIntoViewIfNeeded();
  await second.click({ button: "right", position: { x: 120, y: 300 } });
  await expect(page.locator("#commentSelection")).toBeHidden();
  await page.locator("#commentPage").click();
  await page.locator("#askDialogText").fill("Bu sayfaya bak");
  await page.locator("#askDialogConfirm").click();
  const placed = page.locator('.page-shell[data-index="1"] .page-comment');
  await expect(placed).toHaveAttribute("title", "Bu sayfaya bak");

  // Editing keeps the comment in the reload; clearing a placed comment removes it.
  await placed.click();
  await expect(page.locator("#askDialogText")).toHaveValue("Bu sayfaya bak");
  await page.locator("#askDialogText").fill("Bu sayfaya tekrar bak");
  await page.locator("#askDialogConfirm").click();
  await expect(placed).toHaveAttribute("title", "Bu sayfaya tekrar bak");
  // The reload waits until the change is stored.
  await expect.poll(() => page.evaluate(() => new Promise(resolve => {
    indexedDB.open("pdf-viewer-workspace-files-v1").onsuccess = event => {
      event.target.result.transaction("workspace-metadata").objectStore("workspace-metadata").getAll().onsuccess = got =>
        resolve(JSON.stringify(got.target.result).includes("tekrar"));
    };
  }))).toBe(true);
  await page.reload();
  await expect(page.locator("#pageTotal")).toHaveText("2");
  await expect(page.locator('.page-shell[data-index="1"] .page-comment')).toHaveAttribute("title", "Bu sayfaya tekrar bak");

  const download = page.waitForEvent("download");
  await page.locator("#savePdfButton").click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("notlar (notlu).pdf");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await readFile(await file.path())), verbosity: 0 }).promise;
  const [highlight] = await (await doc.getPage(1)).getAnnotations();
  expect(highlight).toMatchObject({ subtype: "Highlight" });
  expect(highlight.contentsObj.str).toBe("Önemli\ntanım");
  const [note] = await (await doc.getPage(2)).getAnnotations();
  expect(note).toMatchObject({ subtype: "Text" });
  expect(note.contentsObj.str).toBe("Bu sayfaya tekrar bak");

  await page.locator('.page-shell[data-index="1"] .page-comment').click();
  await page.locator("#askDialogText").fill("");
  await page.locator("#askDialogConfirm").click();
  await expect(page.locator('.page-shell[data-index="1"] .page-comment')).toHaveCount(0);
  await expect(page.locator("#toast")).toContainText("Yorum silindi.");
});
