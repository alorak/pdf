import { t } from "./i18n.js";
/** Only addresses that are safe to hand to a browser or mail program. */
export function safeLinkUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

const NAMED_ACTIONS = new Set(["NextPage", "PrevPage", "FirstPage", "LastPage"]);

function areas(annotation) {
  const quads = annotation.quadPoints;
  if (!quads?.length || quads.length % 8) return [annotation.rect];
  // A link that wraps onto another line has one quadrilateral per line.
  const result = [];
  for (let start = 0; start < quads.length; start += 8) {
    const xs = [0, 2, 4, 6].map(offset => quads[start + offset]);
    const ys = [1, 3, 5, 7].map(offset => quads[start + offset]);
    result.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
  }
  return result;
}

/** Clickable areas as percentages of the page, so they fit at every zoom level. */
export function linkTargets(annotations, viewport) {
  const targets = [];
  for (const annotation of annotations || []) {
    if (annotation?.subtype !== "Link" || !Array.isArray(annotation.rect)) continue;
    const url = annotation.url ? safeLinkUrl(annotation.url) : null;
    const dest = annotation.dest || null;
    const action = NAMED_ACTIONS.has(annotation.action) ? annotation.action : null;
    if (!url && !dest && !action) continue;
    const boxes = areas(annotation).map(([x1, y1, x2, y2]) => {
      const [ax, ay] = viewport.convertToViewportPoint(x1, y1);
      const [bx, by] = viewport.convertToViewportPoint(x2, y2);
      return {
        left: 100 * Math.min(ax, bx) / viewport.width, top: 100 * Math.min(ay, by) / viewport.height,
        width: 100 * Math.abs(ax - bx) / viewport.width, height: 100 * Math.abs(ay - by) / viewport.height,
      };
    }).filter(box => box.width > 0 && box.height > 0);
    if (boxes.length) targets.push(url ? { url, boxes } : dest ? { dest, boxes } : { action, boxes });
  }
  return targets;
}

/** Page number (1-based) and optional vertical position of a PDF destination. */
export async function resolveDestination(documentPdf, dest) {
  const target = typeof dest === "string" ? await documentPdf.getDestination?.(dest) : dest;
  if (!Array.isArray(target) || (!target[0] && target[0] !== 0)) return null;
  const [ref, fit, ...args] = target;
  let page = null;
  if (typeof ref === "number") page = ref + 1;
  else if (typeof documentPdf.getPageIndex === "function") page = await documentPdf.getPageIndex(ref) + 1;
  if (!page) return null;
  const top = { XYZ: args[1], FitH: args[0], FitBH: args[0], FitR: args[3] }[fit?.name];
  return { page, top: Number.isFinite(top) ? top : null };
}

export function renderLinkLayer(targets, { onOpenUrl, onFollow }) {
  const layer = document.createElement("div");
  layer.className = "linkLayer";
  for (const target of targets) {
    target.boxes.forEach((box, index) => {
      const link = document.createElement("a");
      link.className = "pdf-link";
      for (const side of ["left", "top", "width", "height"]) link.style[side] = `${box[side]}%`;
      if (target.url) {
        link.href = target.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer nofollow";
        link.title = target.url;
        if (onOpenUrl) link.addEventListener("click", event => { event.preventDefault(); onOpenUrl(target.url); });
      } else {
        link.setAttribute("role", "link");
        link.title = t("Belgedeki yerine git");
        link.addEventListener("click", () => onFollow(target));
        link.addEventListener("keydown", event => {
          if (event.key === "Enter") { event.preventDefault(); onFollow(target); }
        });
      }
      link.setAttribute("aria-label", link.title);
      // The lines of one wrapped link are a single keyboard stop.
      link.tabIndex = index ? -1 : 0;
      layer.append(link);
    });
  }
  return layer;
}
