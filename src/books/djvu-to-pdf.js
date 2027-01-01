import { PDFDocument, pushGraphicsState, popGraphicsState, setTextRenderingMode, setCharacterSqueeze, TextRenderingMode } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { encodePng, splitRgba } from "./png.js";

/**
 * A DjVu scan as a PDF: each page keeps its own size, drawn as a picture, with
 * the DjVu text layer (when there is one) as invisible text over the words, so
 * search, selection and highlights work as in a scanned PDF.
 */

/** Scans come at 300–600 dpi; this keeps each page picture a sensible size. */
const MAX_DPI_BILEVEL = 300;
const MAX_DPI_COLOR = 200;
const FIXED_DATE = new Date(Date.UTC(2000, 0, 1));

function invisibleWord(page, font, zone, scale, pageHeight) {
  const text = String(zone.t || "").trim();
  if (!text) return;
  const printable = [...text].map(c => (font.__face.hasGlyphForCodePoint(c.codePointAt(0)) ? c : "?")).join("");
  const height = zone.h * scale;
  const width = zone.w * scale;
  if (height <= 0 || width <= 0) return;
  const size = height * 0.9;
  const natural = font.widthOfTextAtSize(printable, size);
  const squeeze = natural > 0 ? Math.max(10, Math.min(1000, (width / natural) * 100)) : 100;
  page.pushOperators(setCharacterSqueeze(squeeze));
  page.drawText(printable, { x: zone.x * scale, y: pageHeight - (zone.y + zone.h) * scale + height * 0.2, size, font });
}

/**
 * @param {object} djvu the djvu-rs module, initialised
 * @param {Uint8Array} bytes the DjVu file
 * @param {object} options `font`: TrueType bytes for the text layer;
 *   `encodeColor(rgba, width, height)`: JPEG bytes or null (PNG is used then);
 *   `onProgress(done, total)`
 */
export async function djvuToPdf(djvu, bytes, { font: fontBytes, encodeColor, onProgress } = {}) {
  const source = djvu.WasmDocument.from_bytes(bytes);
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.registerFontkit(fontkit);
  let font = null;
  const total = source.page_count();
  try {
    for (let index = 0; index < total; index++) {
      const djvuPage = source.page(index);
      try {
        const dpi = djvuPage.dpi() || 300;
        const widthPx = djvuPage.width_at(dpi);
        const heightPx = djvuPage.height_at(dpi);
        const pageWidth = (widthPx / dpi) * 72;
        const pageHeight = (heightPx / dpi) * 72;
        const page = doc.addPage([pageWidth, pageHeight]);
        const renderDpi = Math.min(dpi, djvuPage.bg44_chunk_count() ? MAX_DPI_COLOR : MAX_DPI_BILEVEL);
        const width = djvuPage.width_at(renderDpi);
        const height = djvuPage.height_at(renderDpi);
        const rgba = djvuPage.render(renderDpi);
        const split = splitRgba(rgba, width, height);
        let image;
        const jpeg = split.channels === 3 && encodeColor ? await encodeColor(rgba, width, height) : null;
        if (jpeg) image = await doc.embedJpg(jpeg);
        else image = await doc.embedPng(encodePng(width, height, split.channels, split.pixels, { bitDepth: split.bilevel ? 1 : 8 }));
        page.drawImage(image, { x: 0, y: 0, width: pageWidth, height: pageHeight });
        const zonesJson = djvuPage.text_zones_json(renderDpi);
        const zones = zonesJson ? JSON.parse(zonesJson) : [];
        if (zones.length && fontBytes) {
          if (!font) {
            font = await doc.embedFont(fontBytes, { subset: true });
            font.__face = fontkit.create(fontBytes);
          }
          const scale = pageWidth / width;
          page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
          for (const zone of zones) invisibleWord(page, font, zone, scale, pageHeight);
          page.pushOperators(popGraphicsState());
        }
      } finally {
        djvuPage.free?.();
      }
      onProgress?.(index + 1, total);
    }
  } finally {
    source.free?.();
  }
  if (!doc.getPageCount()) throw new Error("empty");
  doc.setProducer("alpdf");
  doc.setCreator("alpdf");
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  // Plain objects (no object streams): other tools can read the info dictionary.
  return doc.save({ useObjectStreams: false });
}
