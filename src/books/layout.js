import { PDFDocument, PDFName, PDFNumber, PDFString, PDFHexString, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";

/**
 * Lays a reflowable book out on A4 pages as a PDF, so it reads, marks, prints
 * and searches like any PDF. The book comes as plain data:
 * sections of blocks, each block a paragraph, a heading, a picture or a rule
 * (dom-to-book.js reads them from EPUB and MOBI).
 * Fonts and sizes are fixed, so the same book always gives the same pages and
 * saved highlights stay on their text.
 */

export const A4 = { width: 595.28, height: 841.89 };
const MARGIN = { top: 62, bottom: 66, left: 62, right: 62 };
const BODY_SIZE = 11;
const LINE_HEIGHT = 1.42;
const HEADING_SIZES = { 1: 20, 2: 17, 3: 15, 4: 13, 5: 12, 6: 11 };
const TEXT = rgb(0.1, 0.1, 0.1);
const LINK = rgb(0.05, 0.3, 0.65);
const MUTED = rgb(0.45, 0.45, 0.45);
const RULE = rgb(0.7, 0.7, 0.7);
const CODE_BACKGROUND = rgb(0.95, 0.95, 0.95);
/** Fixed, so the same book gives byte-identical PDFs and a second open finds the first. */
const FIXED_DATE = new Date(Date.UTC(2000, 0, 1));

const EXTERNAL_LINK = /^(https?:|mailto:)/i;

/** Characters that never print: soft hyphens, zero-width marks, byte order marks. */
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;

function cleanText(text) {
  return text.replace(INVISIBLE, "").replace(/[\t\r\n\f\v]/g, " ");
}

class Fonts {
  constructor(doc, embedded, faces) {
    this.embedded = embedded;
    this.faces = faces;
  }

  pick(run) {
    if (run.bold && run.italic) return this.embedded.boldItalic;
    if (run.bold) return this.embedded.bold;
    if (run.italic) return this.embedded.italic;
    return this.embedded.regular;
  }

  /** The text with characters the font has no glyph for replaced. */
  printable(text) {
    const face = this.faces.regular;
    let out = "";
    for (const character of text) {
      const code = character.codePointAt(0);
      if (code === 0xa0) out += " ";
      else if (code < 0x20) out += " ";
      else if (face.hasGlyphForCodePoint(code)) out += character;
      else if (/\p{M}/u.test(character)) continue;
      else out += "?";
    }
    return out;
  }
}

async function embedFonts(doc, fontBytes) {
  doc.registerFontkit(fontkit);
  const embedded = {};
  const faces = {};
  for (const key of ["regular", "bold", "italic", "boldItalic"]) {
    embedded[key] = await doc.embedFont(fontBytes[key], { subset: true });
    faces[key] = fontkit.create(fontBytes[key] instanceof Uint8Array ? fontBytes[key] : new Uint8Array(fontBytes[key]));
  }
  return new Fonts(doc, embedded, faces);
}

/** Split runs into words and spaces that keep their style. */
function pieces(runs, fonts, size) {
  const out = [];
  for (const run of runs) {
    if (run.br) { out.push({ br: true }); continue; }
    const text = fonts.printable(cleanText(run.text || ""));
    if (!text) continue;
    const font = fonts.pick(run);
    const runSize = size * (run.scale || 1);
    for (const part of text.split(/( +)/)) {
      if (!part) continue;
      const space = part.startsWith(" ");
      out.push({
        text: space ? " " : part, space, run, font, size: runSize,
        width: font.widthOfTextAtSize(space ? " " : part, runSize),
      });
    }
  }
  return out;
}

/** Break a word that is wider than a whole line into parts that fit. */
function splitWide(piece, maxWidth) {
  const parts = [];
  let current = "";
  for (const character of piece.text) {
    const next = current + character;
    if (current && piece.font.widthOfTextAtSize(next, piece.size) > maxWidth) {
      parts.push(current);
      current = character;
    } else current = next;
  }
  if (current) parts.push(current);
  return parts.map(text => ({ ...piece, text, width: piece.font.widthOfTextAtSize(text, piece.size) }));
}

/** Lines of pieces, each no wider than `width` (the first one `firstWidth`). */
export function breakLines(list, width, firstWidth = width) {
  const lines = [];
  let line = [];
  let used = 0;
  const limit = () => (lines.length ? width : firstWidth);
  const finish = () => {
    while (line.length && line[line.length - 1].space) line.pop();
    lines.push(line);
    line = [];
    used = 0;
  };
  for (const piece of list) {
    if (piece.br) { finish(); continue; }
    if (piece.space) {
      if (!line.length) continue;
      line.push(piece);
      used += piece.width;
      continue;
    }
    if (used + piece.width > limit() && line.length) finish();
    if (piece.width > limit()) {
      const parts = splitWide(piece, limit());
      for (const part of parts.slice(0, -1)) { line.push(part); finish(); }
      const last = parts[parts.length - 1];
      line.push(last);
      used = last.width;
      continue;
    }
    line.push(piece);
    used += piece.width;
  }
  if (line.length) finish();
  return lines;
}

function lineWidth(line) {
  return line.reduce((sum, piece) => sum + piece.width, 0);
}

/** Consecutive pieces of one style drawn with one text operator. */
function segments(line) {
  const out = [];
  for (const piece of line) {
    const last = out[out.length - 1];
    if (last && last.run === piece.run && last.font === piece.font && last.size === piece.size) {
      last.text += piece.text;
      last.width += piece.width;
    } else out.push({ text: piece.text, width: piece.width, run: piece.run, font: piece.font, size: piece.size });
  }
  return out;
}

class Layout {
  constructor(doc, fonts, images) {
    this.doc = doc;
    this.fonts = fonts;
    this.images = images;
    this.page = null;
    this.pageIndex = -1;
    this.y = 0;
    this.positions = new Map();
    this.links = [];
    this.pendingAnchors = [];
    this.contentWidth = A4.width - MARGIN.left - MARGIN.right;
    this.top = A4.height - MARGIN.top;
  }

  newPage() {
    this.page = this.doc.addPage([A4.width, A4.height]);
    this.pageIndex++;
    this.y = this.top;
    this.pageHasContent = false;
  }

  ensurePage() {
    if (!this.page) this.newPage();
  }

  /** Make room for `height`; a new page when it doesn't fit below. */
  room(height) {
    this.ensurePage();
    if (this.pageHasContent && this.y - height < MARGIN.bottom) this.newPage();
  }

  mark(section, ids) {
    for (const id of ids || []) {
      const key = section + "#" + id;
      if (!this.positions.has(key)) this.positions.set(key, { pageIndex: this.pageIndex, y: Math.min(this.top, this.y + 4) });
    }
  }

  startSection(section, blocks) {
    if (this.page && this.pageHasContent) this.newPage();
    this.ensurePage();
    this.mark(section, [""]);
    this.section = section;
    // A picture alone in its section is a cover or a plate: fill the page.
    this.soloPicture = blocks.length === 1 && blocks[0].type === "image";
  }

  async block(block, previousSpaceAfter) {
    const section = this.section;
    if (block.type === "anchor") { this.ensurePage(); this.mark(section, block.ids); return 0; }
    if (block.type === "pagebreak") { if (this.pageHasContent) this.newPage(); this.mark(section, block.ids); return 0; }
    if (block.type === "rule") {
      this.room(18);
      this.mark(section, block.ids);
      const y = this.y - 9;
      this.page.drawLine({ start: { x: MARGIN.left + this.contentWidth * 0.3, y }, end: { x: MARGIN.left + this.contentWidth * 0.7, y }, thickness: 0.6, color: RULE });
      this.y -= 18;
      this.pageHasContent = true;
      return 6;
    }
    if (block.type === "image") return this.picture(block, previousSpaceAfter);
    return this.paragraph(block, previousSpaceAfter);
  }

  async picture(block, previousSpaceAfter) {
    const image = await this.images(block);
    if (!image) {
      if (block.alt) return this.paragraph({ type: "text", align: "center", runs: [{ text: "[" + block.alt + "]", italic: true }] }, previousSpaceAfter);
      return 0;
    }
    const maxHeight = this.top - MARGIN.bottom;
    let width = block.width ? Math.min(block.width * 0.75, this.contentWidth) : Math.min(image.width * 0.75, this.contentWidth);
    if (this.soloPicture) width = this.contentWidth;
    let height = width * image.height / image.width;
    if (height > maxHeight) { height = maxHeight; width = height * image.width / image.height; }
    const before = this.pageHasContent ? Math.max(previousSpaceAfter, 6) : 0;
    this.room(height + before);
    if (this.pageHasContent) this.y -= before;
    this.mark(this.section, block.ids);
    let y = this.y - height;
    if (this.soloPicture) y = MARGIN.bottom + (maxHeight - height) / 2;
    this.page.drawImage(image, { x: MARGIN.left + (this.contentWidth - width) / 2, y, width, height });
    this.y = y;
    this.pageHasContent = true;
    return 8;
  }

  paragraph(block, previousSpaceAfter) {
    const heading = block.heading ? HEADING_SIZES[block.heading] || BODY_SIZE : 0;
    const size = (heading || BODY_SIZE) * (block.scale || 1);
    const runs = heading ? block.runs.map(run => ({ ...run, bold: true })) : block.runs;
    const list = pieces(runs, this.fonts, size);
    if (!list.some(piece => !piece.space && !piece.br)) {
      this.ensurePage();
      this.mark(this.section, block.ids);
      return 0;
    }
    const indent = Math.min(block.indent || 0, this.contentWidth / 2);
    const width = this.contentWidth - indent - (block.indentRight || 0);
    const firstIndent = block.firstIndent || 0;
    const lines = breakLines(list, width, width - firstIndent);
    const lineGap = size * LINE_HEIGHT;
    const spaceBefore = Math.max(previousSpaceAfter, heading ? size * 0.9 : (block.spaceBefore ?? 0));
    // A heading keeps two lines of what follows with it.
    const keep = heading ? lineGap + BODY_SIZE * LINE_HEIGHT * 2 : lineGap * Math.min(lines.length, 2);
    if (this.pageHasContent && this.y - spaceBefore - keep < MARGIN.bottom) this.newPage();
    this.ensurePage();
    if (this.pageHasContent) this.y -= spaceBefore;
    this.mark(this.section, block.ids);
    if (block.code) {
      const height = Math.min(lines.length * lineGap, this.y - MARGIN.bottom) + 6;
      this.page.drawRectangle({ x: MARGIN.left + indent - 4, y: this.y - height, width: width + 8, height, color: CODE_BACKGROUND });
    }
    lines.forEach((line, index) => {
      const lineTall = Math.max(lineGap, ...line.map(piece => piece.size * LINE_HEIGHT));
      if (this.y - lineTall < MARGIN.bottom) this.newPage();
      const baseline = this.y - lineTall * 0.78;
      const start = index === 0 ? firstIndent : 0;
      const free = width - start - lineWidth(line);
      let x = MARGIN.left + indent + start;
      if (block.align === "center") x += free / 2;
      else if (block.align === "right") x += free;
      if (index === 0 && block.marker) {
        const font = this.fonts.embedded.regular;
        const marker = this.fonts.printable(block.marker);
        const markerWidth = font.widthOfTextAtSize(marker, size);
        this.page.drawText(marker, { x: MARGIN.left + indent - markerWidth - 5, y: baseline, size, font, color: TEXT });
      }
      for (const segment of segments(line)) {
        const { href, target } = segment.run;
        const linked = Boolean(href || target);
        this.page.drawText(segment.text, {
          x, y: baseline, size: segment.size, font: segment.font,
          color: linked ? LINK : (block.muted ? MUTED : TEXT),
        });
        if (linked) {
          this.links.push({
            pageIndex: this.pageIndex, section: this.section, href, target,
            rect: [x, baseline - segment.size * 0.25, x + segment.width, baseline + segment.size * 0.85],
          });
        }
        x += segment.width;
      }
      this.y -= lineTall;
      this.pageHasContent = true;
    });
    return heading ? size * 0.5 : (block.spaceAfter ?? size * 0.5);
  }
}

function destination(doc, positions, target) {
  if (!target) return null;
  const position = positions.get(target.section + "#" + (target.id || "")) || positions.get(target.section + "#");
  if (!position) return null;
  const page = doc.getPage(position.pageIndex);
  return doc.context.obj([page.ref, PDFName.of("XYZ"), PDFNumber.of(0), PDFNumber.of(Math.round(position.y)), null]);
}

function addLinks(doc, layout) {
  for (const link of layout.links) {
    const page = doc.getPage(link.pageIndex);
    const base = { Type: "Annot", Subtype: "Link", Rect: link.rect, Border: [0, 0, 0] };
    let annotation = null;
    if (link.href && EXTERNAL_LINK.test(link.href)) {
      annotation = doc.context.obj({ ...base, A: { Type: "Action", S: "URI", URI: PDFString.of(link.href) } });
    } else if (link.target) {
      const dest = destination(doc, layout.positions, link.target);
      if (dest) annotation = doc.context.obj({ ...base, Dest: dest });
    }
    if (!annotation) continue;
    const ref = doc.context.register(annotation);
    const annots = page.node.Annots();
    if (annots) annots.push(ref);
    else page.node.set(PDFName.of("Annots"), doc.context.obj([ref]));
  }
}

/** The table of contents as the PDF outline, so the viewer lists the chapters. */
function addOutline(doc, positions, toc) {
  const build = (items, parentRef) => {
    const entries = [];
    for (const item of items || []) {
      const dest = destination(doc, positions, item.target);
      const children = item.children?.length ? item.children : [];
      if (!dest && !children.length) continue;
      entries.push({ item, dest, ref: doc.context.nextRef(), children });
    }
    entries.forEach((entry, index) => {
      const dict = {
        Title: PDFHexString.fromText(String(entry.item.label || "").trim() || "—"),
        Parent: parentRef,
      };
      if (entry.dest) dict.Dest = entry.dest;
      if (index > 0) dict.Prev = entries[index - 1].ref;
      if (index < entries.length - 1) dict.Next = entries[index + 1].ref;
      const kids = build(entry.children, entry.ref);
      if (kids.length) {
        dict.First = kids[0].ref;
        dict.Last = kids[kids.length - 1].ref;
        dict.Count = PDFNumber.of(-kids.length);
      }
      doc.context.assign(entry.ref, doc.context.obj(dict));
    });
    return entries;
  };
  const rootRef = doc.context.nextRef();
  const top = build(toc, rootRef);
  if (!top.length) return;
  doc.context.assign(rootRef, doc.context.obj({
    Type: "Outlines", First: top[0].ref, Last: top[top.length - 1].ref, Count: PDFNumber.of(top.length),
  }));
  doc.catalog.set(PDFName.of("Outlines"), rootRef);
}

function addPageNumbers(doc, fonts) {
  const font = fonts.embedded.regular;
  const pages = doc.getPages();
  pages.forEach((page, index) => {
    const label = String(index + 1);
    const width = font.widthOfTextAtSize(label, 9);
    page.drawText(label, { x: (A4.width - width) / 2, y: MARGIN.bottom / 2 - 3, size: 9, font, color: MUTED });
  });
}

/**
 * @param {object} book `{ title, author, language, sections: [{ blocks }], toc }`
 * @param {object} options `fonts`: regular, bold, italic, boldItalic TrueType bytes;
 *   `embedImage(doc, block)`: an embedded pdf-lib image or null;
 *   `onProgress(done, total)`.
 * @returns {Promise<Uint8Array>}
 */
export async function layoutBook(book, { fonts: fontBytes, embedImage, onProgress } = {}) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonts = await embedFonts(doc, fontBytes);
  const imageCache = new Map();
  const images = async (block) => {
    if (!embedImage) return null;
    const key = block.key ?? block;
    if (!imageCache.has(key)) {
      try { imageCache.set(key, await embedImage(doc, block)); }
      catch (error) { console.warn("Book picture skipped:", error); imageCache.set(key, null); }
    }
    return imageCache.get(key);
  };
  const layout = new Layout(doc, fonts, images);
  const sections = book.sections || [];
  for (let index = 0; index < sections.length; index++) {
    const blocks = sections[index].blocks || [];
    layout.startSection(index, blocks);
    let spaceAfter = 0;
    for (const block of blocks) spaceAfter = await layout.block(block, spaceAfter);
    onProgress?.(index + 1, sections.length);
  }
  if (!doc.getPageCount()) layout.newPage();
  addLinks(doc, layout);
  addOutline(doc, layout.positions, book.toc);
  addPageNumbers(doc, fonts);
  if (book.title) doc.setTitle(String(book.title), { showInWindowTitleBar: false });
  if (book.author) doc.setAuthor(String(book.author));
  if (book.language) doc.setLanguage(String(book.language));
  doc.setProducer("alpdf");
  doc.setCreator("alpdf");
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  // Plain objects (no object streams): other tools can read the info dictionary.
  return doc.save({ useObjectStreams: false });
}
