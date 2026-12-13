/** Fit the complete PDF page into the available stage, respecting its own rotation/aspect. */
export function presentationLayout(pageWidth, pageHeight, stageWidth, stageHeight, deviceRatio = 1) {
  if (![pageWidth, pageHeight, stageWidth, stageHeight].every(n => Number.isFinite(n) && n > 0)) return null;
  const scale = Math.min(stageWidth / pageWidth, stageHeight / pageHeight);
  const width = pageWidth * scale, height = pageHeight * scale;
  // Keep very high-DPI or unusually wide displays within a bounded raster budget.
  const ratio = Math.min(Math.max(1, Number(deviceRatio) || 1), 2.5, 4096 / Math.max(width, height),
    Math.sqrt(12_000_000 / (width * height)));
  return { width, height, scale, renderScale: scale * ratio };
}

export function presentationPageForKey(key, current, count) {
  let next;
  switch (key) {
    case "ArrowRight": case "ArrowDown": case "PageDown": case " ": next = current + 1; break;
    case "ArrowLeft": case "ArrowUp": case "PageUp": next = current - 1; break;
    case "Home": next = 1; break;
    case "End": next = count; break;
    default: return null;
  }
  return Math.min(count, Math.max(1, next));
}
