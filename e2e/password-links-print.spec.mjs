import { test, expect } from "@playwright/test";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { createLinkedPdf, lockedPdf, unprintablePdf } from "../tests/helpers/feature-fixtures.mjs";

const PASSWORD = "gizli-parola";

async function choosePdf(page, name, buffer, trigger = () => page.keyboard.press("Control+o")) {
  const chooser = page.waitForEvent("filechooser");
  await trigger();
  await (await chooser).setFiles({ name, mimeType: "application/pdf", buffer });
}
async function start(page, name, buffer) {
  await page.goto("");
  // A click waits until the page accepts input; a key press would not.
  await choosePdf(page, name, buffer, () => page.locator("#emptyOpenButton").click());
}
const pageTotal = page => page.locator("#pageTotal");

test("a protected PDF opens with its password, asks again after a reload and never stores it", async ({ page }) => {
  await start(page, "locked.pdf", lockedPdf());
  await expect(page.locator("#askDialogTitle")).toHaveText("PDF parolasını gir");
  await expect(page.locator("#askDialogInput")).toHaveAttribute("type", "password");
  await page.locator("#askDialogInput").fill("yanlis");
  await page.keyboard.press("Enter");
  await expect(page.locator("#askDialogTitle")).toHaveText("Parola yanlış, yeniden dene");
  await page.locator("#askDialogInput").fill(PASSWORD);
  await page.locator("#askDialogConfirm").click();
  await expect(pageTotal(page)).toHaveText("2");
  await expect(page.locator("#askDialogInput")).toHaveValue("");

  // Startup blocks the pointer until the PDF is restored; the prompt must still be usable.
  await page.reload();
  await expect(page.locator("#askDialog")).toBeVisible();
  await page.locator("#askDialogCancel").click();
  await expect(page.locator("#unlockPdf")).toBeVisible();
  await expect(page.locator("#emptyHeading")).toHaveText("Bu PDF parola korumalı.");
  await page.locator("#menuButton").click();
  await page.locator("#openLibrary").click();
  await expect(page.locator("#libraryWorkspaceGrid")).toContainText("Parola korumalı");
  await page.locator("#menuButton").click();
  await page.locator(".workspace-choice.active").click(); // same as pressing "Parolayı gir"
  await page.locator("#askDialogInput").fill(PASSWORD);
  await page.keyboard.press("Enter");
  await expect(pageTotal(page)).toHaveText("2");
  await expect(page.locator("#unlockPdf")).toBeHidden();

  const stored = await page.evaluate(async () => {
    const { readWorkspaceData } = await import("/pdf/src/workspace-data.js");
    return JSON.stringify([await readWorkspaceData(), { ...localStorage }, { ...sessionStorage }]);
  });
  expect(stored).toContain("locked.pdf");
  expect(stored).not.toContain(PASSWORD);
});

test("cancelling the password of a new PDF keeps the current one", async ({ page }) => {
  await start(page, "links.pdf", createLinkedPdf());
  await expect(pageTotal(page)).toHaveText("3");
  await choosePdf(page, "locked.pdf", lockedPdf());
  await page.locator("#confirmReplace").click();
  await page.locator("#askDialogCancel").click();
  await expect(pageTotal(page)).toHaveText("3");
  await expect(page.locator("#fileLabel")).toHaveText("links.pdf");
  await page.reload();
  await expect(pageTotal(page)).toHaveText("3");
});

test("web links open safely and internal links jump to their place", async ({ page, context }) => {
  await context.route("https://example.com/**", route => route.fulfill({ body: "ok" }));
  await start(page, "links.pdf", createLinkedPdf());
  const links = page.locator('.page-shell[data-index="0"] .pdf-link');
  await expect(links).toHaveCount(4); // two lines of one web link, page 3, next page; no script link
  const web = links.first();
  await expect(web).toHaveAttribute("rel", /noopener/);
  await expect(web).toHaveAttribute("title", "https://example.com/makale?id=1");
  // The whole address is shown first; nothing opens without the confirm button.
  await web.click();
  await expect(page.locator("#askDialog")).toBeVisible();
  await expect(page.locator("#askDialogMessage")).toHaveText("https://example.com/makale?id=1");
  await page.locator("#askDialogCancel").click();
  await expect(page.locator("#askDialog")).toBeHidden();
  expect(page.context().pages()).toHaveLength(1);
  const popup = page.waitForEvent("popup");
  await web.click();
  await page.locator("#askDialogConfirm").click();
  await (await popup).waitForURL("https://example.com/makale?id=1");

  await page.locator("#fitMenuButton").click();
  await page.locator("#zoomInput").fill("150");
  await page.locator("#zoomInput").press("Enter");
  await expect(links).toHaveCount(4);
  await page.getByTitle("Belgedeki yerine git").first().click();
  await expect(page.locator("#pageInput")).toHaveValue("3");
  // The target sits at y=700 of an 842 point page, near the top of the viewer.
  await expect.poll(() => page.evaluate(() => {
    const sheet = document.querySelector('.page-shell[data-index="2"] .page-surface').getBoundingClientRect();
    const viewer = document.querySelector("#viewer").getBoundingClientRect();
    return Math.round(sheet.top + sheet.height * (842 - 700) / 842 - viewer.top);
  })).toBeLessThan(60);
});

test("printing prepares the chosen pages at their own paper size", async ({ page }) => {
  await page.addInitScript(() => { window.print = () => { window.printed = true; }; });
  await start(page, "links.pdf", createLinkedPdf());
  await expect(pageTotal(page)).toHaveText("3");
  await page.keyboard.press("Control+p");
  await page.locator("#printRange").fill("2-9");
  await page.locator("#confirmPrint").click();
  await expect(page.locator("#printStatus")).toContainText("1 ile 3 arasında");
  await page.locator("#printRange").fill("1-2");
  await page.locator("#confirmPrint").click();
  await expect.poll(() => page.evaluate(() => window.printed)).toBe(true);
  await expect(page.locator("#printDialog")).toBeHidden();

  const paper = await pdfjs.getDocument({ data: new Uint8Array(await page.pdf({ preferCSSPageSize: true })), verbosity: 0 }).promise;
  expect(paper.numPages).toBe(2);
  const sizes = [];
  for (const number of [1, 2]) {
    const view = (await paper.getPage(number)).getViewport({ scale: 1 });
    sizes.push([Math.round(view.width), Math.round(view.height)]);
  }
  expect(Math.abs(sizes[0][0] - 595) + Math.abs(sizes[0][1] - 842)).toBeLessThan(5);
  expect(Math.abs(sizes[1][0] - 842) + Math.abs(sizes[1][1] - 595)).toBeLessThan(5);

  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator("#printContainer > *")).toHaveCount(0);
  await expect(page.locator("#pageInput")).toHaveValue("1");
});

test("a PDF whose owner forbids printing is not printed", async ({ page }) => {
  await start(page, "noprint.pdf", unprintablePdf());
  await expect(pageTotal(page)).toHaveText("2");
  await page.locator("#printButton").click();
  await expect(page.locator("#toast")).toContainText("yazdırmaya izin vermemiş");
  await expect(page.locator("#printDialog")).toBeHidden();
});
