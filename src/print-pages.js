import { t } from "./i18n.js";
import { PDFDocument } from "pdf-lib";

const PRINT_DPI = 200;
const MAX_PIXELS = 24_000_000;

/** "1-3, 8" → [1, 2, 3, 8]. Null when the text is not a valid selection. */
export function parsePageRange(text, total) {
  const parts = String(text || "").split(",").map(part => part.trim()).filter(Boolean);
  if (!parts.length) return null;
  const pages = new Set();
  for (const part of parts) {
    const match = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(part);
    if (!match) return null;
    const first = Number(match[1]);
    const last = match[2] === undefined ? first : Number(match[2]);
    if (first < 1 || last < first || last > total) return null;
    for (let page = first; page <= last; page++) pages.add(page);
  }
  return [...pages].sort((a, b) => a - b);
}

/** Render pages one after another; only the compressed images are kept. */
export async function renderPagesForPrint({ doc, pages, onProgress = () => {}, isCancelled = () => false }) {
  const canvas = document.createElement("canvas");
  const rendered = [];
  try {
    for (const [index, number] of pages.entries()) {
      if (isCancelled()) return null;
      const page = await doc.getPage(number);
      const size = page.getViewport({ scale: 1 });
      const wanted = PRINT_DPI / 72;
      const scale = Math.min(wanted, Math.sqrt(MAX_PIXELS / (size.width * size.height)));
      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const canvasContext = canvas.getContext("2d", { alpha: false });
      if (!canvasContext) throw new Error(t("Sayfa yazdırma için hazırlanamadı."));
      await page.render({ canvas, canvasContext, viewport, intent: "print" }).promise;
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!blob) throw new Error(t("Sayfa yazdırma için hazırlanamadı."));
      rendered.push({ width: size.width, height: size.height, blob });
      onProgress(index + 1, pages.length);
    }
    return isCancelled() ? null : rendered;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** Put the images on correctly sized sheets and open the browser's print dialog. */
export async function printInBrowser(rendered, container) {
  const urls = [];
  const sizes = new Map();
  const cleanUp = () => {
    container.replaceChildren();
    for (const url of urls) URL.revokeObjectURL(url);
  };
  const sheets = await Promise.all(rendered.map(async ({ width, height, blob }) => {
    const size = `${width.toFixed(2)}pt ${height.toFixed(2)}pt`;
    if (!sizes.has(size)) sizes.set(size, `sheet${sizes.size}`);
    const sheet = document.createElement("div");
    sheet.className = "print-sheet";
    sheet.style.page = sizes.get(size);
    // Slightly shorter than the paper: rounding must not push out a blank page.
    sheet.style.width = `${width}pt`;
    sheet.style.height = `${height - 0.75}pt`;
    const image = new Image();
    image.alt = "";
    image.src = URL.createObjectURL(blob);
    urls.push(image.src);
    await image.decode();
    sheet.append(image);
    return sheet;
  }));
  const style = document.createElement("style");
  const names = [...sizes];
  style.textContent = [`@page { size: ${names[0][0]}; margin: 0 }`,
    ...names.map(([size, name]) => `@page ${name} { size: ${size}; margin: 0 }`)].join("\n");
  container.replaceChildren(style, ...sheets);
  window.addEventListener("afterprint", cleanUp, { once: true });
  window.print();
}

/** The same images as a PDF, for shells that print PDF files natively. */
export async function printImagesAsPdf(rendered) {
  const output = await PDFDocument.create();
  for (const { width, height, blob } of rendered) {
    const image = await output.embedJpg(await blob.arrayBuffer());
    output.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  }
  return new Blob([await output.save()], { type: "application/pdf" });
}
