/**
 * Everything that depends on the host (browser tab or desktop shell).
 * The desktop build in alorak/alpdf replaces this module at build time.
 */

/** Hand a finished file to the user. Resolves false when the user cancels. */
export async function saveFile(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return true;
}

/** Desktop shells open web links in the user's browser; null keeps normal links. */
export const openExternalUrl = null;

/** Desktop shells print PDF files natively; null uses the browser's print dialog.
 * A shell resolves false for a file it cannot print, and the page prints it instead. */
export const printPdf = null;

/** Gives a desktop shell access to the actions behind its native menu. */
export function connectHost(_actions) {}

/** Lets a desktop shell match its window frame to "system", "light" or "dark". */
export function publishTheme(_choice) {}

/** Lets a desktop shell use the page's language ("en", "tr", …) in its menus. */
export function publishLanguage(_language) {}

/** Latest PDFs and bookmarks, for the menu bar icon of a desktop shell. */
export function publishRecents(_recents) {}
