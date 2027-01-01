/**
 * Converts books to PDF away from the page, so a long book doesn't freeze it.
 * Messages: `{ id, kind: "layout", book }` or `{ id, kind: "djvu", bytes }`;
 * answers `{ id, progress: [done, total] }`, then `{ id, pdf }` or `{ id, error }`.
 */
import { layoutBook } from "./layout.js";
import { djvuToPdf } from "./djvu-to-pdf.js";
import { embedPicture } from "./images.js";

const base = import.meta.env?.BASE_URL || "/";
let fontsPromise = null;
let djvuPromise = null;

function fonts() {
  fontsPromise ??= Promise.all(["Regular", "Bold", "Italic", "BoldItalic"].map(async (face) => {
    const response = await fetch(`${base}pdfjs-standard-fonts/LiberationSans-${face}.ttf`);
    if (!response.ok) throw new Error("font " + face);
    return new Uint8Array(await response.arrayBuffer());
  })).then(([regular, bold, italic, boldItalic]) => ({ regular, bold, italic, boldItalic }))
    .catch((error) => { fontsPromise = null; throw error; });
  return fontsPromise;
}

function djvu() {
  // The module picks its SIMD or plain build and finds it next to itself.
  djvuPromise ??= import("djvu-rs").then(async (module) => {
    await module.default();
    return module;
  }).catch((error) => { djvuPromise = null; throw error; });
  return djvuPromise;
}

async function jpeg(rgba, width, height) {
  if (typeof OffscreenCanvas !== "function" || typeof ImageData !== "function") return null;
  try {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    context.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength), width, height), 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
    return blob.type === "image/jpeg" ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

self.onmessage = async ({ data }) => {
  const { id, kind } = data || {};
  const onProgress = (done, total) => self.postMessage({ id, progress: [done, total] });
  try {
    let pdf;
    if (kind === "layout") {
      pdf = await layoutBook(data.book, { fonts: await fonts(), embedImage: embedPicture, onProgress });
    } else if (kind === "djvu") {
      const font = (await fonts()).regular;
      pdf = await djvuToPdf(await djvu(), data.bytes, { font, encodeColor: jpeg, onProgress });
    } else throw new Error("unknown job");
    self.postMessage({ id, pdf }, [pdf.buffer]);
  } catch (error) {
    self.postMessage({ id, error: { message: String(error?.message || error), name: error?.name || "Error" } });
  }
};
