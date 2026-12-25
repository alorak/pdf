/**
 * WebKitGTK (the Linux app, GNOME Web) shows an accelerated canvas as blank once
 * its page moves, for example when the flow direction changes. Its canvases are
 * drawn in memory instead; every other browser keeps its own choice.
 */
export function isLinuxWebKit(userAgent) {
  return /Linux/.test(userAgent) && /AppleWebKit/.test(userAgent) && !/Chrom|Android/.test(userAgent);
}

const contextOptions = isLinuxWebKit(globalThis.navigator?.userAgent || "")
  ? { alpha: false, willReadFrequently: true } : { alpha: false };

export function opaqueContext(canvas) {
  return canvas.getContext("2d", contextOptions);
}
