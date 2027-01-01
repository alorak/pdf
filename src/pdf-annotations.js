import { PDFHexString, PDFString } from "pdf-lib";

/**
 * Highlights and comments become standard PDF annotations, so every PDF reader
 * shows them. Positions are stored as fractions of the page as it is shown,
 * which includes the page's own rotation; they are turned back into PDF points
 * with the inverse of the transform PDF.js uses for a page view.
 */

const HIGHLIGHT_COLOR = [1, 0.82, 0.23];
const COMMENT_COLOR = [1, 0.82, 0.23];

function normalizedRect([a, b, c, d]) {
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

/** The box PDF.js shows: the crop box inside the media box, with the page rotation. */
export function pageView(page) {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  const m = normalizedRect([media.x, media.y, media.x + media.width, media.y + media.height]);
  const c = normalizedRect([crop.x, crop.y, crop.x + crop.width, crop.y + crop.height]);
  const view = [Math.max(m[0], c[0]), Math.max(m[1], c[1]), Math.min(m[2], c[2]), Math.min(m[3], c[3])];
  const box = view[2] > view[0] && view[3] > view[1] ? view : m;
  let rotate = page.getRotation().angle % 360;
  if (rotate < 0) rotate += 360;
  if (rotate % 90) rotate = 0;
  return { box, rotate };
}

/** A point given as fractions of the shown page, in PDF user space. */
export function viewPointToPdf({ box: [x0, y0, x1, y1], rotate }, fx, fy) {
  const width = x1 - x0;
  const height = y1 - y0;
  const vx = fx * (rotate % 180 ? height : width);
  const vy = fy * (rotate % 180 ? width : height);
  switch (rotate) {
    case 90: return [x0 + vy, y0 + vx];
    case 180: return [x1 - vx, y0 + vy];
    case 270: return [x1 - vy, y1 - vx];
    default: return [x0 + vx, y1 - vy];
  }
}

const round = value => Math.round(value * 100) / 100;

/** Corners of each highlighted line in the order readers expect: top left, top right, bottom left, bottom right. */
export function highlightQuads(view, rects) {
  return rects.map(([x, y, width, height]) => [
    viewPointToPdf(view, x, y), viewPointToPdf(view, x + width, y),
    viewPointToPdf(view, x, y + height), viewPointToPdf(view, x + width, y + height),
  ].map(point => point.map(round)));
}

function bounds(points) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function pdfDate(time) {
  const date = new Date(Number.isFinite(time) && time > 0 ? time : Date.now());
  const pad = value => String(value).padStart(2, "0");
  return `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`
    + `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

function appearance(doc, rect, operators) {
  const stream = doc.context.stream(operators, {
    Type: "XObject", Subtype: "Form", BBox: rect,
    Resources: { ExtGState: { GS: { Type: "ExtGState", BM: "Multiply", ca: 0.6 } } },
  });
  return doc.context.register(stream);
}

function addHighlight(doc, page, view, note, author) {
  const quads = highlightQuads(view, note.rects);
  if (!quads.length) return false;
  const rect = bounds(quads.flat());
  const paths = quads.map(([a, b, c, d]) => `${a[0]} ${a[1]} m ${b[0]} ${b[1]} l ${d[0]} ${d[1]} l ${c[0]} ${c[1]} l h`).join(" ");
  const annotation = doc.context.obj({
    Type: "Annot", Subtype: "Highlight", F: 4, Rect: rect,
    QuadPoints: quads.flat(2), C: HIGHLIGHT_COLOR, CA: 0.6,
    Contents: PDFHexString.fromText(note.comment || note.text || ""),
    M: PDFString.of(pdfDate(note.savedAt)), NM: PDFHexString.fromText(note.id || ""),
    ...(author ? { T: PDFHexString.fromText(author) } : {}),
    AP: { N: appearance(doc, rect, `/GS gs ${HIGHLIGHT_COLOR.join(" ")} rg ${paths} f`) },
  });
  page.node.addAnnot(doc.context.register(annotation));
  return true;
}

function addComment(doc, page, view, note, author) {
  const [x, y] = viewPointToPdf(view, note.point[0], note.point[1]).map(round);
  // A sticky note icon of 20 points whose top left corner sits where the comment was placed.
  const rect = [x, y - 20, x + 20, y];
  const annotation = doc.context.obj({
    Type: "Annot", Subtype: "Text", F: 28, Rect: rect, Name: "Comment", Open: false,
    C: COMMENT_COLOR, Contents: PDFHexString.fromText(note.text || ""),
    M: PDFString.of(pdfDate(note.savedAt)), NM: PDFHexString.fromText(note.id || ""),
    ...(author ? { T: PDFHexString.fromText(author) } : {}),
  });
  page.node.addAnnot(doc.context.register(annotation));
  return true;
}

/**
 * Add the notes of one page of a loaded pdf-lib document. `notes` are workspace
 * notes of that page; page bookmarks have no place on the page and are skipped.
 * Returns how many annotations were added.
 */
export function annotatePage(doc, pageIndex, notes, { author = "" } = {}) {
  const page = doc.getPage(pageIndex);
  const view = pageView(page);
  let added = 0;
  for (const note of notes) {
    if (note.kind === "text" && note.rects?.length) added += addHighlight(doc, page, view, note, author);
    else if (note.kind === "comment" && Array.isArray(note.point) && note.text) added += addComment(doc, page, view, note, author);
  }
  return added;
}

/** Whether a workspace holds anything that becomes an annotation. */
export function hasAnnotations(notes, fileName) {
  return (notes || []).some(note => note.fileName === fileName
    && ((note.kind === "text" && note.rects?.length) || (note.kind === "comment" && note.text)));
}

