import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, degrees } from "pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { exportPdfWithNotes } from "../src/pdf-export.js";

/** One page for each rotation, with a crop box that does not start at zero. */
async function rotatedPdf() {
  const doc = await PDFDocument.create();
  for (const angle of [0, 90, 180, 270]) {
    const page = doc.addPage([600, 800]);
    page.setCropBox(50, 100, 500, 600);
    page.setRotation(degrees(angle));
  }
  return doc.save();
}

const highlight = (page, rect) => ({ id: `h${page}`, kind: "text", text: "metin", page, fileName: "a.pdf", savedAt: 1, rects: [rect] });

test("highlights land where they were made on pages of every rotation", async () => {
  const rect = [0.1, 0.2, 0.3, 0.05];
  const notes = [1, 2, 3, 4].map(page => highlight(page, rect));
  notes[0].comment = "önemli";
  const { bytes, added } = await exportPdfWithNotes({ bytes: await rotatedPdf(), notes });
  assert.equal(added, 4);
  const doc = await pdfjs.getDocument({ data: bytes, verbosity: 0 }).promise;
  for (let number = 1; number <= 4; number++) {
    const page = await doc.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    const [annotation] = await page.getAnnotations();
    assert.equal(annotation.subtype, "Highlight");
    const [x1, y1, x2, y2] = annotation.rect;
    const [ax, ay] = viewport.convertToViewportPoint(x1, y1);
    const [bx, by] = viewport.convertToViewportPoint(x2, y2);
    const shown = [Math.min(ax, bx) / viewport.width, Math.min(ay, by) / viewport.height,
      Math.abs(bx - ax) / viewport.width, Math.abs(by - ay) / viewport.height];
    shown.forEach((value, index) => assert.ok(Math.abs(value - rect[index]) < 0.002, `page ${number}: ${shown} vs ${rect}`));
    assert.equal(annotation.quadPoints.length, 8);
    if (number === 1) assert.equal(annotation.contentsObj.str, "önemli");
  }
});

test("a placed comment becomes a sticky note at its place, and bookmarks add nothing", async () => {
  const notes = [
    { id: "c", kind: "comment", text: "Buraya bak", page: 1, fileName: "a.pdf", savedAt: 1, rects: [], point: [0.5, 0.25] },
    { id: "p", kind: "page", text: "", page: 1, fileName: "a.pdf", savedAt: 1, rects: [] },
    { id: "far", kind: "comment", text: "yok", page: 9, fileName: "a.pdf", savedAt: 1, rects: [], point: [0.5, 0.5] },
  ];
  const { bytes, added } = await exportPdfWithNotes({ bytes: await rotatedPdf(), notes });
  assert.equal(added, 1);
  const page = await (await pdfjs.getDocument({ data: bytes, verbosity: 0 }).promise).getPage(1);
  const [annotation] = await page.getAnnotations();
  assert.equal(annotation.subtype, "Text");
  assert.equal(annotation.contentsObj.str, "Buraya bak");
  const [x, y] = page.getViewport({ scale: 1 }).convertToViewportPoint(annotation.rect[0], annotation.rect[3]);
  assert.ok(Math.abs(x / 500 - 0.5) < 0.002 && Math.abs(y / 600 - 0.25) < 0.002);
});

test("a protected PDF is refused with a clear message", async () => {
  const { lockedPdf } = await import("./helpers/feature-fixtures.mjs");
  await assert.rejects(exportPdfWithNotes({ bytes: lockedPdf(), notes: [] }), /Parola korumalı/);
});
