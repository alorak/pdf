/**
 * Opens EPUB, MOBI (also AZW3) and DjVu files as PDFs. The PDF is what the
 * workspace stores, so highlights, comments, bookmarks, search and printing
 * work on these books exactly as on any PDF. Books come out on A4 pages in a
 * fixed font, so the same book always gives the same pages; DjVu pages keep
 * their own size. The heavy parts load only when such a file is opened.
 */
import { detectDocumentFormat, HEAD_BYTES, pdfNameFor } from "./detect.js";
import { readFileBytes } from "../file-bytes.js";

export { detectDocumentFormat, looksLikeDocument, DOCUMENT_ACCEPT, DOCUMENT_EXTENSIONS, pdfNameFor } from "./detect.js";

export class BookConversionError extends Error {
  constructor(code, cause) {
    super(code);
    this.name = "BookConversionError";
    this.code = code; // "drm" | "broken" | "empty" | "unsupported"
    this.cause = cause;
  }
}

let worker = null;
let nextJob = 1;
const jobs = new Map();

function bookWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./book-worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }) => {
    const job = jobs.get(data?.id);
    if (!job) return;
    if (data.progress) { job.onProgress?.(...data.progress); return; }
    jobs.delete(data.id);
    if (data.error) job.reject(Object.assign(new Error(data.error.message), { name: data.error.name }));
    else job.resolve(new Uint8Array(data.pdf));
  };
  worker.onerror = (event) => {
    for (const job of jobs.values()) job.reject(new Error(event.message || "worker"));
    jobs.clear();
    worker = null;
  };
  return worker;
}

function runJob(message, transfer, onProgress) {
  return new Promise((resolve, reject) => {
    const id = nextJob++;
    jobs.set(id, { resolve, reject, onProgress });
    bookWorker().postMessage({ id, ...message }, transfer);
  });
}

/** What kind of document the file is: "pdf", "epub", "mobi", "djvu" or null. */
export async function documentFormat(file) {
  const head = new Uint8Array(await file.slice(0, Math.max(HEAD_BYTES, 1024)).arrayBuffer());
  return detectDocumentFormat(head, file.name);
}

const FONT_OBFUSCATION = ["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"];

/** An EPUB from its zip entries, with the checks foliate leaves to the reader. */
async function openEpub(bytes) {
  const { unzipSync } = await import("fflate");
  let files;
  try { files = unzipSync(bytes); }
  catch (error) { throw new BookConversionError("broken", error); }
  const decoder = new TextDecoder();
  const loadText = name => (files[name] ? decoder.decode(files[name]) : null);
  if (files["META-INF/rights.xml"]) throw new BookConversionError("drm");
  const encryption = loadText("META-INF/encryption.xml");
  if (encryption) {
    const doc = new DOMParser().parseFromString(encryption, "application/xml");
    const methods = [...doc.getElementsByTagNameNS("*", "EncryptionMethod")].map(node => node.getAttribute("Algorithm"));
    if (methods.some(method => !FONT_OBFUSCATION.includes(method))) throw new BookConversionError("drm");
  }
  const loader = {
    entries: Object.keys(files).map(filename => ({ filename })),
    loadText,
    loadBlob: (name, type) => (files[name] ? new Blob([files[name]], type ? { type } : undefined) : null),
    getSize: name => files[name]?.length ?? 0,
    sha1: async text => new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text))),
  };
  const { EPUB } = await import("./vendor/foliate/epub.js");
  try { return await new EPUB(loader).init(); }
  catch (error) { throw new BookConversionError("broken", error); }
}

async function openMobi(file, bytes) {
  // The PalmDOC header says whether the text is encrypted (Kindle DRM).
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length > 86) {
    const record0 = view.getUint32(78);
    if (record0 + 14 <= bytes.length && view.getUint16(record0 + 12) !== 0) throw new BookConversionError("drm");
  }
  const [{ MOBI }, { unzlibSync }] = await Promise.all([import("./vendor/foliate/mobi.js"), import("fflate")]);
  try { return await new MOBI({ unzlib: unzlibSync }).open(file); }
  catch (error) { throw new BookConversionError("broken", error); }
}

/**
 * The file as a PDF: a PDF as it is, a book converted. `onProgress(stage, done,
 * total)` reports "reading" and "pages". Throws BookConversionError.
 */
export async function documentToPdf(file, { onProgress } = {}) {
  const format = await documentFormat(file);
  if (format === "pdf") return file;
  if (!format) throw new BookConversionError("unsupported");
  const bytes = await readFileBytes(file);
  let pdf;
  if (format === "djvu") {
    try {
      pdf = await runJob({ kind: "djvu", bytes }, [bytes.buffer], (done, total) => onProgress?.("pages", done, total));
    } catch (error) {
      throw new BookConversionError("broken", error);
    }
  } else {
    const book = format === "epub" ? await openEpub(bytes) : await openMobi(file, bytes);
    const { readBook, BookError } = await import("./dom-to-book.js");
    let data;
    try {
      data = await readBook(book, { onProgress: (done, total) => onProgress?.("reading", done, total) });
    } catch (error) {
      if (error instanceof BookError) throw new BookConversionError(error.code, error);
      throw new BookConversionError("broken", error);
    } finally {
      try { book.destroy?.(); } catch { /* nothing to free */ }
    }
    const transfer = [];
    for (const section of data.sections) {
      for (const block of section.blocks) if (block.bytes?.buffer && !transfer.includes(block.bytes.buffer)) transfer.push(block.bytes.buffer);
    }
    try {
      pdf = await runJob({ kind: "layout", book: data }, transfer, (done, total) => onProgress?.("pages", done, total));
    } catch (error) {
      throw new BookConversionError("broken", error);
    }
  }
  return new File([pdf], pdfNameFor(file.name), { type: "application/pdf", lastModified: file.lastModified || Date.now() });
}
