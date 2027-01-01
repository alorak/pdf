/**
 * Reads an EPUB or MOBI book into plain data for layout.js: sections of
 * paragraphs, headings and pictures. Runs in the page, since it needs a DOM.
 * The book's own styles are read for bold, italic, alignment, indents and page
 * breaks only; fonts, colours and sizes stay the app's, so pages are stable.
 */
import { pictureType } from "./images.js";

export class BookError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "BookError";
    this.code = code; // "drm" | "broken" | "empty"
  }
}

const BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "body", "center", "dd", "details", "div", "dl", "dt",
  "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup",
  "li", "main", "nav", "ol", "p", "pre", "section", "summary", "table", "tbody", "thead", "tfoot", "tr", "ul",
  "caption",
]);
const SKIP_TAGS = new Set(["head", "script", "style", "template", "noscript", "audio", "video", "iframe", "object", "embed", "math", "button", "input", "select", "textarea", "rt", "rp"]);
const HEADINGS = { h1: 1, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6 };
const EXTERNAL = /^(https?:|mailto:)/i;
const MAX_INDENT = 160;

/* ---------- styles ---------- */

function cssRules(sheetTexts) {
  const rules = [];
  if (typeof CSSStyleSheet !== "function") return rules;
  for (const text of sheetTexts) {
    let sheet;
    try {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(String(text || "").replace(/@import[^;]*;/gi, ""));
    } catch { continue; }
    for (const rule of sheet.cssRules) {
      if (rule.selectorText && rule.style) rules.push(rule);
    }
  }
  return rules;
}

/** For each element, the declarations of the rules that match it, in sheet order. */
function matchRules(doc, rules) {
  const map = new Map();
  for (const rule of rules) {
    let nodes;
    try { nodes = doc.querySelectorAll(rule.selectorText); }
    catch { continue; }
    for (const node of nodes) {
      const list = map.get(node);
      if (list) list.push(rule.style);
      else map.set(node, [rule.style]);
    }
  }
  return map;
}

function declared(element, matched, property) {
  let value = "";
  for (const style of matched.get(element) || []) {
    const v = style.getPropertyValue(property);
    if (v) value = v;
  }
  const inline = element.style?.getPropertyValue?.(property);
  return (inline || value || "").trim().toLowerCase();
}

/** A CSS length in points, relative to the body size where it is in em. */
function lengthPt(value, base = 11) {
  const match = /^(-?[\d.]+)(px|pt|em|rem|%|in|cm|mm)?$/.exec(value || "");
  if (!match) return 0;
  const n = Number(match[1]);
  switch (match[2]) {
    case "px": return n * 0.75;
    case "pt": return n;
    case "em": case "rem": return n * base;
    case "%": return (n / 100) * 470;
    case "in": return n * 72;
    case "cm": return (n / 2.54) * 72;
    case "mm": return (n / 25.4) * 72;
    default: return n === 0 ? 0 : n * 0.75;
  }
}

function fontScale(value) {
  const keywords = { "xx-small": 0.6, "x-small": 0.75, small: 0.89, smaller: 0.85, medium: 1, large: 1.2, larger: 1.2, "x-large": 1.5, "xx-large": 2 };
  if (keywords[value]) return keywords[value];
  const match = /^([\d.]+)(em|rem|%)$/.exec(value || "");
  if (!match) return 1;
  const n = Number(match[1]);
  return match[2] === "%" ? n / 100 : n;
}

/* ---------- walking ---------- */

class Builder {
  constructor(doc, matched, sectionIndex, context) {
    this.doc = doc;
    this.matched = matched;
    this.section = sectionIndex;
    this.context = context;
    this.blocks = [];
    this.runs = null;
    this.style = null;
    this.ids = [];
    this.linkTasks = [];
    this.pictureTasks = [];
  }

  flush() {
    if (this.runs && this.runs.some(run => run.br || /\S/.test(run.text))) {
      // Trim the paragraph's outer spaces; inner ones were already folded.
      const first = this.runs.find(run => !run.br);
      if (first) first.text = first.text.replace(/^\s+/, "");
      for (let i = this.runs.length - 1; i >= 0; i--) {
        if (this.runs[i].br) { this.runs.pop(); continue; }
        this.runs[i].text = this.runs[i].text.replace(/\s+$/, "");
        break;
      }
      const block = { type: "text", runs: this.runs.filter(run => run.br || run.text), ...this.style };
      if (this.ids.length) { block.ids = this.ids; this.ids = []; }
      // A list item's bullet goes on its first paragraph, also inside <li><p>.
      if (this.pendingMarker) { block.marker = this.pendingMarker; this.pendingMarker = null; }
      this.blocks.push(block);
    } else if (this.ids.length && this.runs) {
      this.blocks.push({ type: "anchor", ids: this.ids });
      this.ids = [];
    }
    this.runs = null;
  }

  begin(style) {
    this.flush();
    this.style = style;
    this.runs = [];
  }

  text(value, inline) {
    if (!this.runs) this.begin(this.defaultStyle || {});
    const folded = inline.pre ? value : value.replace(/\s+/g, " ");
    if (!folded) return;
    const last = this.runs[this.runs.length - 1];
    const text = (!last || last.br || /\s$/.test(last.text)) && !inline.pre ? folded.replace(/^ /, "") : folded;
    if (!text) return;
    if (inline.pre) {
      const lines = text.split("\n");
      lines.forEach((line, index) => {
        if (index > 0) this.runs.push({ br: true });
        if (line) this.runs.push(this.run(line, inline));
      });
      return;
    }
    if (last && !last.br && sameInline(last, inline)) last.text += text;
    else this.runs.push(this.run(text, inline));
  }

  run(text, inline) {
    const run = { text };
    if (inline.bold) run.bold = true;
    if (inline.italic) run.italic = true;
    if (inline.scale && inline.scale !== 1) run.scale = inline.scale;
    if (inline.link) { run.link = inline.link; }
    return run;
  }

  lineBreak() {
    if (!this.runs) this.begin(this.defaultStyle || {});
    this.runs.push({ br: true });
  }

  picture(element, src, alt) {
    this.flush();
    const block = { type: "image", src, alt: alt || "" };
    const width = Number.parseFloat(element.getAttribute?.("width"));
    const height = Number.parseFloat(element.getAttribute?.("height"));
    if (width > 0 && !String(element.getAttribute("width")).includes("%")) block.width = width;
    if (height > 0 && !String(element.getAttribute("height")).includes("%")) block.height = height;
    if (this.ids.length) { block.ids = this.ids; this.ids = []; }
    this.blocks.push(block);
    this.pictureTasks.push(block);
  }
}

function sameInline(run, inline) {
  return Boolean(run.bold) === Boolean(inline.bold) && Boolean(run.italic) === Boolean(inline.italic)
    && (run.scale || 1) === (inline.scale || 1) && run.link === inline.link;
}

function walk(builder, node, inline, block) {
  if (node.nodeType === 3 || node.nodeType === 4) {
    builder.defaultStyle = block.style;
    builder.text(node.data, inline);
    return;
  }
  if (node.nodeType !== 1) return;
  const element = node;
  const tag = (element.localName || "").toLowerCase();
  if (SKIP_TAGS.has(tag)) return;
  if (element.hasAttribute("hidden")) return;
  const epubType = element.getAttributeNS?.("http://www.idpf.org/2007/ops", "type") || element.getAttribute("epub:type") || "";
  if (/\bpagebreak\b/.test(epubType)) return;
  const matched = builder.matched;
  const display = declared(element, matched, "display");
  if (display === "none" || declared(element, matched, "visibility") === "hidden") return;

  const id = element.getAttribute("id") || (tag === "a" ? element.getAttribute("name") : "");
  const isBlock = BLOCK_TAGS.has(tag) || ["block", "list-item", "table-row", "flex"].includes(display);
  // A block's id marks where the block starts, not the text before it.
  if (id && isBlock && display !== "inline" && display !== "inline-block") builder.flush();
  if (id) builder.ids.push(id);

  if (tag === "br") { builder.defaultStyle = block.style; builder.lineBreak(); return; }
  if (tag === "hr") { builder.flush(); builder.blocks.push({ type: "rule", ...(builder.ids.length ? { ids: builder.ids.splice(0) } : {}) }); return; }
  if (tag === "img" || tag === "image") {
    const src = element.getAttribute("src") || element.getAttributeNS?.("http://www.w3.org/1999/xlink", "href") || element.getAttribute("href");
    // Small pictures in a line (decorations, glyphs) add nothing readable.
    if (src && !(tag === "img" && inlinePicture(element))) builder.picture(element, src, element.getAttribute("alt"));
    return;
  }
  if (tag === "svg") {
    for (const image of element.querySelectorAll("image")) walk(builder, image, inline, block);
    return;
  }

  const nextInline = { ...inline };
  const weight = declared(element, matched, "font-weight");
  if (["b", "strong", "th"].includes(tag) || weight === "bold" || weight === "bolder" || Number(weight) >= 600) nextInline.bold = true;
  if (weight === "normal" || (Number(weight) && Number(weight) < 600)) nextInline.bold = false;
  const fontStyle = declared(element, matched, "font-style");
  if (["i", "em", "cite", "var", "dfn"].includes(tag) || fontStyle === "italic" || fontStyle === "oblique") nextInline.italic = true;
  if (fontStyle === "normal") nextInline.italic = false;
  if (["sup", "sub", "small"].includes(tag)) nextInline.scale = (inline.scale || 1) * 0.8;
  const size = declared(element, matched, "font-size");
  if (size && !HEADINGS[tag]) nextInline.scale = Math.max(0.6, Math.min(1.6, (nextInline.scale || 1) * fontScale(size)));
  if (tag === "pre" || tag === "code" && inline.pre) nextInline.pre = true;
  if (tag === "a" && element.getAttribute("href")) {
    const link = { href: element.getAttribute("href") };
    builder.linkTasks.push(link);
    nextInline.link = link;
  }

  if (!isBlock || display === "inline" || display === "inline-block") {
    for (const child of element.childNodes) walk(builder, child, nextInline, block);
    return;
  }

  // A new block: its own style, nested indents add up.
  const blockStyle = { ...block.style };
  delete blockStyle.marker;
  delete blockStyle.heading;
  delete blockStyle.firstIndent;
  let indent = block.indent;
  if (tag === "blockquote") indent += 22;
  if (tag === "dd") indent += 22;
  if (tag === "ul" || tag === "ol") indent += 18;
  const margin = lengthPt(declared(element, matched, "margin-left")) + lengthPt(declared(element, matched, "padding-left"));
  if (margin > 0 && tag !== "ul" && tag !== "ol") indent += Math.min(margin, 60);
  indent = Math.min(indent, MAX_INDENT);
  if (indent) blockStyle.indent = indent; else delete blockStyle.indent;
  const align = declared(element, matched, "text-align");
  if (tag === "center") blockStyle.align = "center";
  else if (["center", "right"].includes(align)) blockStyle.align = align;
  else if (["left", "justify", "start"].includes(align)) delete blockStyle.align;
  const textIndent = lengthPt(declared(element, matched, "text-indent"));
  if (textIndent > 0) blockStyle.firstIndent = Math.min(textIndent, 40);
  if (HEADINGS[tag]) blockStyle.heading = HEADINGS[tag];
  if (tag === "pre") blockStyle.code = true;
  if (tag === "figcaption" || tag === "caption") { blockStyle.align = "center"; }
  const breakBefore = declared(element, matched, "page-break-before") || declared(element, matched, "break-before");
  if (["always", "page", "left", "right", "recto", "verso"].includes(breakBefore) && builder.blocks.length) {
    builder.flush();
    builder.blocks.push({ type: "pagebreak" });
  }

  const next = { style: blockStyle, indent, list: block.list };
  if (tag === "ul" || tag === "ol") {
    const start = Number.parseInt(element.getAttribute("start"), 10);
    next.list = { ordered: tag === "ol", counter: Number.isFinite(start) ? start - 1 : 0 };
  }
  if (tag === "li") {
    const list = block.list || { ordered: false, counter: 0 };
    list.counter++;
    const type = declared(element, matched, "list-style-type") || declared(element.parentElement || element, matched, "list-style-type");
    builder.flush();
    builder.pendingMarker = type === "none" ? null : list.ordered ? list.counter + "." : "•";
    if (!blockStyle.indent) blockStyle.indent = 18;
  }
  if (tag === "tr") {
    builder.begin(blockStyle);
    let first = true;
    for (const cell of element.children) {
      if (!first) builder.text("   ", { ...nextInline, pre: true });
      first = false;
      for (const child of cell.childNodes) walk(builder, child, { ...nextInline, ...(cell.localName === "th" ? { bold: true } : {}) }, next);
    }
    builder.flush();
    return;
  }
  builder.begin(blockStyle);
  for (const child of element.childNodes) walk(builder, child, nextInline, next);
  builder.flush();
  if (tag === "li") builder.pendingMarker = null;
  // Text after a nested block starts a paragraph in the outer block's style.
  builder.defaultStyle = block.style;
}

function inlinePicture(element) {
  const height = Number.parseFloat(element.getAttribute("height"));
  return Number.isFinite(height) && height > 0 && height <= 24 && !String(element.getAttribute("height")).includes("%");
}

/* ---------- reading the book ---------- */

async function blobText(url) {
  const response = await fetch(url);
  return response.text();
}

async function parseSection(book, section) {
  const url = await section.load();
  if (!url) return null;
  const response = await fetch(url);
  const text = await response.text();
  const type = response.headers.get("content-type") || "";
  const parser = new DOMParser();
  let doc = null;
  if (/xml/.test(type)) {
    doc = parser.parseFromString(text, type.includes("svg") ? "image/svg+xml" : "application/xhtml+xml");
    if (doc.querySelector("parsererror")) doc = null;
  }
  if (!doc) doc = parser.parseFromString(text, "text/html");
  return doc;
}

async function sectionStyles(doc) {
  const texts = [];
  for (const node of doc.querySelectorAll("link[rel~='stylesheet'][href], style")) {
    if (node.localName === "style") texts.push(node.textContent || "");
    else {
      const href = node.getAttribute("href");
      if (/^blob:/.test(href)) { try { texts.push(await blobText(href)); } catch { /* no styles */ } }
    }
  }
  return texts;
}

/** A picture as JPEG or PNG bytes; other formats are drawn into a canvas first. */
async function pictureBytes(src) {
  if (!/^(blob:|data:)/.test(src)) return null;
  const blob = await (await fetch(src)).blob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const type = pictureType(bytes);
  if (type !== "other") return bytes;
  if (typeof createImageBitmap !== "function") return null;
  let bitmap;
  try {
    const typed = blob.type ? blob : new Blob([bytes], { type: /<svg/i.test(new TextDecoder().decode(bytes.subarray(0, 512))) ? "image/svg+xml" : "" });
    bitmap = await createImageBitmap(typed);
  } catch {
    // SVG files need an <img> to be decoded in some engines.
    bitmap = await new Promise((resolve) => {
      const image = new Image();
      const url = URL.createObjectURL(new Blob([bytes], { type: "image/svg+xml" }));
      image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      image.src = url;
    });
    if (!bitmap) return null;
  }
  const width = Math.max(1, Math.min(bitmap.width || 600, 1600));
  const height = Math.max(1, Math.round((bitmap.height || 800) * width / (bitmap.width || 600)));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  return png ? new Uint8Array(await png.arrayBuffer()) : null;
}

/** The section and element id a link or table of contents entry points at. */
async function resolveTarget(book, sectionIndex, href, docs, idOf) {
  if (!href) return null;
  let path = href;
  if (book.sections[sectionIndex]?.resolveHref && !/^(filepos:|kindle:)/.test(href)) {
    if (href.startsWith("#")) return { section: sectionIndex, id: decodeURIComponent(href.slice(1)) };
    path = book.sections[sectionIndex].resolveHref(href);
  }
  let resolved;
  try { resolved = await book.resolveHref(path); }
  catch { return null; }
  if (!resolved || !(resolved.index >= 0)) return null;
  const doc = docs[resolved.index];
  let id = "";
  if (doc && resolved.anchor) {
    try {
      const element = resolved.anchor(doc);
      if (element && typeof element === "object") id = idOf(element);
    } catch { /* section start */ }
  }
  return { section: resolved.index, id };
}

function bookTitle(book) {
  const title = book.metadata?.title;
  if (typeof title === "string") return title;
  if (title && typeof title === "object") return Object.values(title)[0] || "";
  return "";
}

function bookAuthor(book) {
  const authors = book.metadata?.author;
  const list = Array.isArray(authors) ? authors : authors ? [authors] : [];
  return list.map(author => {
    if (typeof author === "string") return author;
    const name = author?.name;
    return typeof name === "string" ? name : name && typeof name === "object" ? Object.values(name)[0] : "";
  }).filter(Boolean).join(", ");
}

/**
 * @param {object} book a foliate-js book (EPUB or MOBI)
 * @returns {Promise<{title, author, language, sections, toc}>} data for layoutBook,
 *   picture blocks carrying `bytes`, links resolved to `{ href }` or `{ target }`.
 */
export async function readBook(book, { onProgress } = {}) {
  const docs = [];
  const sections = [];
  const builders = [];
  const total = book.sections.length;
  for (let index = 0; index < total; index++) {
    const section = book.sections[index];
    let doc = null;
    try { doc = await parseSection(book, section); }
    catch (error) { console.warn("Book section skipped:", error); }
    docs.push(doc);
    const body = doc?.body || doc?.documentElement;
    if (!body) { sections.push({ blocks: [] }); builders.push(null); continue; }
    const matched = matchRules(doc, cssRules(await sectionStyles(doc)));
    const builder = new Builder(doc, matched, index);
    walk(builder, body, {}, { style: {}, indent: 0 });
    builder.flush();
    builders.push(builder);
    sections.push({ blocks: builder.blocks });
    onProgress?.(index + 1, total);
  }
  // Pictures.
  let pictureKey = 0;
  const bySource = new Map();
  for (const builder of builders) {
    for (const block of builder?.pictureTasks || []) {
      if (!bySource.has(block.src)) {
        let bytes = null;
        try { bytes = await pictureBytes(block.src); } catch (error) { console.warn("Book picture skipped:", error); }
        bySource.set(block.src, { bytes, key: pictureKey++ });
      }
      const picture = bySource.get(block.src);
      block.bytes = picture.bytes;
      block.key = picture.key;
      delete block.src;
    }
  }
  // Links and the table of contents point at sections and element ids.
  const idOf = (element) => {
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      const id = node.getAttribute("id") || node.getAttribute("name");
      if (id) return id;
    }
    return "";
  };
  for (let index = 0; index < builders.length; index++) {
    for (const link of builders[index]?.linkTasks || []) {
      const href = link.href;
      if (EXTERNAL.test(href)) continue;
      link.target = await resolveTarget(book, index, href, docs, idOf);
      delete link.href;
    }
  }
  const toc = [];
  const convert = async (items, out) => {
    for (const item of items || []) {
      const entry = { label: item.label || "", children: [] };
      entry.target = await resolveTarget(book, -1, item.href, docs, idOf);
      await convert(item.subitems, entry.children);
      out.push(entry);
    }
  };
  await convert(book.toc, toc);
  // Runs carry link objects; flatten them to plain fields the worker can copy.
  for (const section of sections) {
    for (const block of section.blocks) {
      for (const run of block.runs || []) {
        if (!run.link) continue;
        if (run.link.href && EXTERNAL.test(run.link.href)) run.href = run.link.href;
        else if (run.link.target) run.target = run.link.target;
        delete run.link;
      }
    }
  }
  const nonEmpty = sections.some(section => section.blocks.some(block => block.type === "image" ? block.bytes : block.type === "text"));
  if (!nonEmpty) throw new BookError("empty");
  const language = book.metadata?.language;
  return {
    title: bookTitle(book), author: bookAuthor(book),
    language: Array.isArray(language) ? language[0] : language || "",
    sections, toc,
  };
}
