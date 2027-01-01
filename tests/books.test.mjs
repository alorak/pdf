import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import * as djvu from "djvu-rs";
import { detectDocumentFormat, looksLikeDocument, pdfNameFor } from "../src/books/detect.js";
import { layoutBook, breakLines, A4 } from "../src/books/layout.js";
import { djvuToPdf } from "../src/books/djvu-to-pdf.js";
import { encodePng } from "../src/books/png.js";
import { embedPicture } from "../src/books/images.js";

const require = createRequire(import.meta.url);
const fontFile = face => readFileSync(new URL(`../node_modules/pdfjs-dist/standard_fonts/LiberationSans-${face}.ttf`, import.meta.url));
const fonts = { regular: fontFile("Regular"), bold: fontFile("Bold"), italic: fontFile("Italic"), boldItalic: fontFile("BoldItalic") };
const fixture = name => new Uint8Array(readFileSync(new URL(`./fixtures/books/${name}`, import.meta.url)));
await djvu.default(readFileSync(require.resolve("djvu-rs").replace(/djvu_rs\.js$/, "scalar/djvu_rs_bg.wasm")));

async function pdfText(bytes) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const pages = [];
  for (let number = 1; number <= doc.numPages; number++) {
    const page = await doc.getPage(number);
    const { width, height } = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    pages.push({ width, height, text: content.items.map(item => item.str).join(" "), annotations: await page.getAnnotations() });
  }
  return { doc, pages, outline: await doc.getOutline() };
}

test("file types are read from their first bytes", () => {
  const ascii = text => new TextEncoder().encode(text);
  assert.equal(detectDocumentFormat(ascii("%PDF-1.7\n"), "a.bin"), "pdf");
  assert.equal(detectDocumentFormat(ascii("AT&TFORM\0\0\0\0DJVU"), "a.pdf"), "djvu");
  const mobi = new Uint8Array(80);
  mobi.set(ascii("BOOKMOBI"), 60);
  assert.equal(detectDocumentFormat(mobi, "kitap.azw3"), "mobi");
  const epub = new Uint8Array(80);
  epub.set([0x50, 0x4b, 0x03, 0x04]);
  epub.set(ascii("mimetypeapplication/epub+zip"), 30);
  assert.equal(detectDocumentFormat(epub, "book"), "epub");
  assert.equal(detectDocumentFormat(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), "a.zip"), null);
  assert.equal(detectDocumentFormat(ascii("hello"), "notes.txt"), null);
  assert.ok(looksLikeDocument({ name: "Roman.EPUB" }));
  assert.ok(looksLikeDocument({ name: "scan.djv" }));
  assert.ok(!looksLikeDocument({ name: "photo.jpg", type: "image/jpeg" }));
  assert.equal(pdfNameFor("Kitap adı.epub"), "Kitap adı.pdf");
  assert.equal(pdfNameFor("tarama.djvu"), "tarama.pdf");
});

test("lines break at spaces and a word wider than a line is split", () => {
  const piece = (text, width) => ({ text, width, space: text === " " });
  const list = ["aa", " ", "bb", " ", "cc"].map(text => piece(text, text === " " ? 1 : 10));
  assert.deepEqual(breakLines(list, 21).map(line => line.map(p => p.text).join("")), ["aa bb", "cc"]);
});

const longText = "Çığ düştü, şöyle ölçülü bir öğün. ".repeat(80);
const book = {
  title: "Deneme Kitabı", author: "Yazar Adı", language: "tr",
  toc: [
    { label: "Birinci bölüm", target: { section: 0 }, children: [{ label: "Alt başlık", target: { section: 0, id: "alt" } }] },
    { label: "İkinci bölüm", target: { section: 1 } },
  ],
  sections: [
    { blocks: [
      { type: "text", heading: 1, runs: [{ text: "Birinci Bölüm" }] },
      { type: "text", runs: [{ text: longText }, { text: "kalın", bold: true }, { text: " iç bağlantı", target: { section: 0, id: "alt" } }, { text: " dış bağlantı", href: "https://example.com/" }] },
      { type: "text", heading: 2, runs: [{ text: "Alt başlık" }], ids: ["alt"] },
      { type: "text", marker: "•", indent: 18, runs: [{ text: "Madde" }] },
      { type: "rule" },
      { type: "text", runs: [{ text: "中 ?" }] },
      { type: "image", bytes: encodePng(2, 2, 1, new Uint8Array([0, 255, 255, 0])), key: 1 },
    ] },
    { blocks: Array.from({ length: 40 }, (_, index) => ({ type: "text", runs: [{ text: `Paragraf ${index} ${longText.slice(0, 400)}` }] })) },
  ],
};

test("a book is laid out on A4 pages with its text, chapters and links", async () => {
  const bytes = await layoutBook(book, { fonts, embedImage: embedPicture });
  const { doc, pages, outline } = await pdfText(bytes);
  assert.ok(doc.numPages >= 3, "the second chapter runs over several pages");
  for (const page of pages) {
    assert.ok(Math.abs(page.width - A4.width) < 1 && Math.abs(page.height - A4.height) < 1, "A4");
  }
  assert.match(pages[0].text, /Birinci Bölüm/);
  assert.match(pages[0].text, /şöyle ölçülü/, "Turkish letters survive");
  assert.doesNotMatch(pages[0].text, /中/, "a letter the font lacks is replaced");
  assert.ok(pages.findIndex(page => /İkinci|Paragraf 0/.test(page.text)) >= 1, "each chapter starts on a new page");
  assert.deepEqual(outline.map(item => item.title), ["Birinci bölüm", "İkinci bölüm"]);
  assert.deepEqual(outline[0].items.map(item => item.title), ["Alt başlık"]);
  const links = pages.flatMap(page => page.annotations).filter(annotation => annotation.subtype === "Link");
  assert.ok(links.some(link => link.url === "https://example.com/"));
  assert.ok(links.some(link => Array.isArray(link.dest)));
  const info = await doc.getMetadata();
  assert.equal(info.info.Title, "Deneme Kitabı");
  assert.equal(info.info.Author, "Yazar Adı");
});

test("the same book always gives the same PDF, so saved highlights stay in place", async () => {
  const first = await layoutBook(book, { fonts, embedImage: embedPicture });
  const second = await layoutBook(book, { fonts, embedImage: embedPicture });
  assert.deepEqual(Buffer.from(first), Buffer.from(second));
});

test("a DjVu page keeps its size and its text layer becomes searchable text", async () => {
  const { pages } = await pdfText(await djvuToPdf(djvu, fixture("metinli.djvu"), { font: fonts.regular }));
  assert.equal(pages.length, 1);
  assert.equal(Math.round(pages[0].width), 612); // 850 px at 100 dpi
  assert.equal(Math.round(pages[0].height), 792);
  assert.match(pages[0].text, /Merhaba/);
  assert.match(pages[0].text, /dünyası/);
});

test("DjVu bundles with pages of different sizes, and colour pages, convert", async () => {
  const { pages } = await pdfText(await djvuToPdf(djvu, fixture("iki-sayfa.djvu"), { font: fonts.regular }));
  assert.deepEqual(pages.map(page => [Math.round(page.width), Math.round(page.height)]), [[288, 432], [432, 288]]);
  const color = await pdfText(await djvuToPdf(djvu, fixture("renkli.djvu"), { font: fonts.regular }));
  assert.equal(color.pages.length, 1);
  assert.equal(Math.round(color.pages[0].width), 288);
});

test("something that is not DjVu is refused", async () => {
  await assert.rejects(djvuToPdf(djvu, new TextEncoder().encode("AT&TFORM broken"), { font: fonts.regular }));
});
