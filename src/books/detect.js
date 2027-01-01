/**
 * What kind of document a file holds, read from its first bytes. The name only
 * breaks a tie, since a file from another app may carry any name or type.
 */
const ascii = (bytes, start, length) => String.fromCharCode(...bytes.subarray(start, start + length));

/** The first bytes a format check needs. */
export const HEAD_BYTES = 128;

/** @returns {"pdf"|"epub"|"mobi"|"djvu"|null} */
export function detectDocumentFormat(head, name = "") {
  const bytes = head instanceof Uint8Array ? head : new Uint8Array(head);
  const lower = String(name).toLowerCase();
  if (ascii(bytes, 0, 1024).includes("%PDF-")) return "pdf";
  if (ascii(bytes, 0, 8) === "AT&TFORM") return "djvu";
  if (bytes.length >= 68 && ["BOOKMOBI", "TEXtREAd"].includes(ascii(bytes, 60, 8))) return "mobi";
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    // An EPUB stores its media type first, uncompressed; some tools don't.
    if (ascii(bytes, 30, 8) === "mimetype" && ascii(bytes, 38, 20).startsWith("application/epub+zip")) return "epub";
    if (lower.endsWith(".epub")) return "epub";
  }
  if (lower.endsWith(".pdf")) return "pdf";
  return null;
}

/** File name endings the open dialogs accept. */
export const DOCUMENT_EXTENSIONS = ["pdf", "epub", "mobi", "azw3", "azw", "prc", "djvu", "djv"];
export const DOCUMENT_ACCEPT = ".pdf,application/pdf,.epub,application/epub+zip,.mobi,.azw3,.azw,.prc,application/x-mobipocket-ebook,.djvu,.djv,image/vnd.djvu";

/** Whether a name or type looks like a document this app opens. */
export function looksLikeDocument(file) {
  const name = String(file?.name || "").toLowerCase();
  const type = String(file?.type || "");
  return DOCUMENT_EXTENSIONS.some(ext => name.endsWith("." + ext))
    || ["application/pdf", "application/epub+zip", "application/x-mobipocket-ebook", "image/vnd.djvu", "image/x-djvu"].includes(type);
}

/** The PDF name that stands for a converted book: "Kitap.epub" -> "Kitap.pdf". */
export function pdfNameFor(name) {
  const base = String(name || "").replace(/\.(epub|mobi|azw3?|prc|djvu?)$/i, "");
  return (base || "document") + ".pdf";
}
