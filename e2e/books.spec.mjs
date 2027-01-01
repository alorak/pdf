import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { createEpub, createMobi } from "../tests/helpers/book-fixtures.mjs";

const djvuFixture = name => readFileSync(new URL(`../tests/fixtures/books/${name}`, import.meta.url));

const logs = new WeakMap();
function watch(page) {
  if (logs.has(page)) return;
  const list = [];
  logs.set(page, list);
  page.on("console", message => { if (["error", "warning"].includes(message.type())) list.push(message.type() + ": " + message.text()); });
  page.on("pageerror", error => list.push("pageerror: " + error.message));
}

/** Waits for the converted PDF; on failure tells what the page said. */
async function expectOpened(page, name) {
  try {
    await expect(page.locator("#fileLabel")).toHaveText(name, { timeout: 30_000 });
  } catch (error) {
    const toast = await page.locator("#toast").textContent().catch(() => "");
    throw new Error(`${name} did not open. Toast: ${toast}\n${(logs.get(page) || []).join("\n")}`, { cause: error });
  }
}

async function openFile(page, name, mimeType, buffer) {
  watch(page);
  await page.goto("");
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  const chooserPromise = page.waitForEvent("filechooser");
  await page.locator("#emptyOpenButton").click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name, mimeType, buffer: Buffer.from(buffer) });
}

async function search(page, word) {
  await page.locator("#searchToggle").click();
  await page.locator("#searchQuery").fill(word);
}

test("an EPUB opens as A4 pages with its chapters, links and searchable text", async ({ page }) => {
  test.setTimeout(90_000);
  await openFile(page, "deneme.epub", "application/epub+zip", createEpub());
  await expectOpened(page, "deneme.pdf");
  await expect.poll(async () => Number(await page.locator("#pageTotal").textContent()), { timeout: 30_000 }).toBeGreaterThan(2);
  await expect.poll(() => page.locator(".page-surface canvas").count(), { timeout: 15_000 }).toBeGreaterThan(0);
  const size = await page.evaluate(async () => {
    const shell = document.querySelector('.page-shell[data-index="0"] .page-surface');
    const rect = shell.getBoundingClientRect();
    return rect.height / rect.width;
  });
  expect(Math.abs(size - 841.89 / 595.28)).toBeLessThan(0.02);

  await search(page, "ZEYTINAGACI");
  await expect(page.locator("#searchResults .search-result")).toHaveCount(1);
  await page.locator("#searchQuery").fill("GIZLIMETIN");
  await expect(page.locator("#searchResults .search-result")).toHaveCount(0);
  await page.locator("#searchClose").click();

  await page.locator("#thumbOutline").click();
  await expect(page.locator("#outlineList .outline-link", { hasText: "Birinci Bölüm" })).toHaveCount(1);
  await expect(page.locator("#outlineList .outline-link", { hasText: "Son Kısım" })).toHaveCount(1);
  await page.locator("#outlineList .outline-link", { hasText: "İkinci Bölüm" }).click();
  await expect(page.locator("#pageInput")).not.toHaveValue("1");
});

test("the same EPUB opened twice gives the same PDF, so it reopens its workspace", async ({ page }) => {
  watch(page);
  await page.goto("");
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  const drop = base64 => page.evaluate(async data => {
    const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], "tekrar.epub", { type: "application/epub+zip" }));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }, base64);
  const epub = Buffer.from(createEpub({ paragraphs: 5 })).toString("base64");
  await drop(epub);
  await expectOpened(page, "tekrar.pdf");
  await expect(page.locator("#activeWorkspaceLabel")).toHaveText("W1");
  await drop(epub);
  await page.waitForTimeout(5000);
  expect(await page.evaluate(async () => {
    const { readWorkspaceData } = await import("/pdf/src/workspace-data.js");
    return (await readWorkspaceData()).state.items.filter(item => item.fileName).map(item => item.fileName);
  })).toEqual(["tekrar.pdf"]);
});

test("a MOBI book opens as a PDF with its text", async ({ page }) => {
  await openFile(page, "kitap.mobi", "application/x-mobipocket-ebook", createMobi());
  await expectOpened(page, "kitap.pdf");
  await expect.poll(async () => Number(await page.locator("#pageTotal").textContent()), { timeout: 30_000 }).toBeGreaterThan(1);
  await search(page, "KARAYEMIS");
  await expect(page.locator("#searchResults .search-result")).toHaveCount(1);
});

test("a DjVu scan opens at its own page size with its text layer searchable", async ({ page }) => {
  await openFile(page, "tarama.djvu", "image/vnd.djvu", djvuFixture("metinli.djvu"));
  await expectOpened(page, "tarama.pdf");
  await expect(page.locator("#pageTotal")).toHaveText("1");
  await expect.poll(() => page.locator(".page-surface canvas").count(), { timeout: 15_000 }).toBeGreaterThan(0);
  const ratio = await page.evaluate(() => {
    const rect = document.querySelector('.page-shell[data-index="0"] .page-surface').getBoundingClientRect();
    return rect.height / rect.width;
  });
  expect(Math.abs(ratio - 1100 / 850)).toBeLessThan(0.02);
  await search(page, "Merhaba");
  await expect(page.locator("#searchResults .search-result")).toHaveCount(1);
});

test("a multi-page DjVu keeps the size of each page", async ({ page }) => {
  await openFile(page, "iki.djvu", "image/vnd.djvu", djvuFixture("iki-sayfa.djvu"));
  await expectOpened(page, "iki.pdf");
  await expect(page.locator("#pageTotal")).toHaveText("2", { timeout: 30_000 });
});

test("a copy-protected EPUB or MOBI is refused with a clear message", async ({ page }) => {
  await openFile(page, "korumali.epub", "application/epub+zip", createEpub({ drm: true }));
  await expect(page.locator("#toast")).toContainText("kopya korumalı", { timeout: 20_000 });
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  await openFile(page, "korumali.azw3", "application/octet-stream", createMobi({ drm: true }));
  await expect(page.locator("#toast")).toContainText("kopya korumalı", { timeout: 20_000 });
});

test("a file that is no book is refused", async ({ page }) => {
  await openFile(page, "notlar.epub", "application/epub+zip", Buffer.from("not a zip"));
  await expect(page.locator("#toast")).toContainText("dosyası değil", { timeout: 20_000 });
});

// Runs the converter alone, without storing the result: Playwright's WebKit
// keeps no files in IndexedDB, but the desktop app's WebKit does.
test("the converter turns each format into a PDF in this browser engine", async ({ page }) => {
  test.setTimeout(90_000);
  watch(page);
  await page.goto("");
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  const files = [
    ["deneme.epub", "application/epub+zip", createEpub({ paragraphs: 10 }), /ZEYTINAGACI/],
    ["kitap.mobi", "application/x-mobipocket-ebook", createMobi(), /KARAYEMIS/],
    ["tarama.djvu", "image/vnd.djvu", djvuFixture("metinli.djvu"), /Merhaba/],
    ["renkli.djvu", "image/vnd.djvu", djvuFixture("renkli.djvu"), null],
  ];
  for (const [name, type, bytes, word] of files) {
    const base64 = await page.evaluate(async ([fileName, fileType, data]) => {
      const { documentToPdf } = await import("/pdf/src/books/convert.js");
      const input = new File([Uint8Array.from(atob(data), char => char.charCodeAt(0))], fileName, { type: fileType });
      const pdf = await documentToPdf(input);
      const out = new Uint8Array(await pdf.arrayBuffer());
      let text = "";
      for (const byte of out) text += String.fromCharCode(byte);
      return [pdf.name, btoa(text)];
    }, [name, type, Buffer.from(bytes).toString("base64")]).catch(error => {
      throw new Error(`${name}: ${error.message}\n${(logs.get(page) || []).join("\n")}`);
    });
    expect(base64[0]).toBe(name.replace(/\.\w+$/, ".pdf"));
    const doc = await pdfjs.getDocument({ data: new Uint8Array(Buffer.from(base64[1], "base64")), verbosity: 0 }).promise;
    let text = "";
    for (let number = 1; number <= doc.numPages; number++) {
      const content = await (await doc.getPage(number)).getTextContent();
      text += content.items.map(item => item.str).join(" ") + "\n";
    }
    if (word) expect(text, name).toMatch(word);
  }
});
