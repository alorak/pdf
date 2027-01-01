import { t } from "./i18n.js";
import { isLinkedOnlyWorkspace } from "./linked-document.js";
import { rememberedPassword } from "./pdf-open.js";
import { exportLinkedPages } from "./pdf-export.js";
import { parsePageRange, renderPagesForPrint, printInBrowser, printImagesAsPdf } from "./print-pages.js";

/**
 * Printing: the original PDF goes to a desktop shell that prints natively, and
 * everything else is rendered page by page for the browser's print dialog.
 * `deps` are the parts of the reader that printing needs.
 */
export function createPrinting({ ui, state, pdfjs, printPdf, showToast, canPrint, activeWorkspace, workspaceItems, loadFile }) {
  let printJob = null;

  /** Owners can forbid printing; other PDF readers respect that as well. */
  async function printingAllowed(doc) {
    const documents = doc.sourceOf
      ? new Set(Array.from({ length: doc.numPages }, (_, index) => doc.sourceOf(index + 1).documentPdf)) : [doc];
    for (const documentPdf of documents) {
      const permissions = await documentPdf.getPermissions?.();
      // Null means unrestricted; PDF.js returns the granted flags as a Set.
      if (permissions && !new Set(permissions).has(pdfjs.PermissionFlag.PRINT)) return false;
    }
    return true;
  }

  /** The untouched PDF for native printing, or null when pages have to be rendered. */
  async function printableSource(workspace) {
    if (workspace.fileName && !workspace.linkedPages?.length) {
      const file = await loadFile(workspace.id);
      return file && { blob: file, name: workspace.fileName, password: rememberedPassword(file) };
    }
    if (!isLinkedOnlyWorkspace(workspace)) return null;
    try {
      const bytes = await exportLinkedPages({ workspace, workspaces: workspaceItems(), loadFile });
      return { blob: new Blob([bytes], { type: "application/pdf" }), name: workspace.name, password: null };
    } catch (error) {
      console.warn("Compilation is printed from rendered pages:", error);
      return null;
    }
  }

  async function startPrint() {
    if (!canPrint() || printJob || document.querySelector("dialog[open]")) return;
    const doc = state.doc;
    const job = printJob = { doc, cancelled: false };
    try {
      if (!await printingAllowed(doc)) {
        showToast(t("Bu PDF'in sahibi yazdırmaya izin vermemiş."));
        return;
      }
      if (printPdf) {
        const source = await printableSource(activeWorkspace());
        if (doc !== state.doc) return;
        // A shell that cannot print this file itself answers false.
        if (source && await printPdf(source) !== false) return;
      }
      if (doc === state.doc) await openPrintDialog(job);
    } catch (error) {
      console.warn("Printing failed:", error);
      showToast(t("Yazdırılamadı: {0}", error?.message || error));
    } finally { printJob = null; }
  }

  /** Resolves once the pages were handed to the printer or the dialog was closed. */
  function openPrintDialog(job) {
    const choose = value => { ui.printForm.elements.printPages.value = value; };
    ui.printAllLabel.textContent = t("Tümü ({0} sayfa)", state.pageCount);
    ui.printCurrentLabel.textContent = t("Bu sayfa ({0})", state.current);
    ui.printRange.value = "";
    ui.printStatus.textContent = "";
    ui.printProgress.hidden = true;
    ui.printOptions.disabled = false;
    ui.confirmPrint.disabled = false;
    // Hundreds of pages take a while to prepare, so do not suggest them by default.
    choose(state.pageCount > 100 ? "current" : "all");
    ui.printRange.onfocus = () => choose("range");
    return new Promise((resolve, reject) => {
      ui.printDialog.onclose = () => { job.cancelled = true; resolve(); };
      ui.cancelPrint.onclick = () => ui.printDialog.close();
      ui.printForm.onsubmit = async event => {
        event.preventDefault();
        const choice = ui.printForm.elements.printPages.value;
        const pages = choice === "current" ? [state.current]
          : parsePageRange(choice === "all" ? `1-${state.pageCount}` : ui.printRange.value, state.pageCount);
        if (!pages) {
          ui.printStatus.textContent = t("1 ile {0} arasında sayfa yaz. Örnek: 1-5, 8", state.pageCount);
          ui.printRange.focus();
          return;
        }
        ui.printOptions.disabled = true;
        ui.confirmPrint.disabled = true;
        ui.printProgress.max = pages.length;
        ui.printProgress.value = 0;
        ui.printProgress.hidden = false;
        try {
          const rendered = await renderPagesForPrint({
            doc: job.doc, pages, isCancelled: () => job.cancelled || job.doc !== state.doc,
            onProgress(done, total) {
              ui.printProgress.value = done;
              ui.printStatus.textContent = t("Hazırlanıyor: {0}/{1} sayfa", done, total);
            },
          });
          if (!rendered) { ui.printDialog.close(); return; }
          const workspace = activeWorkspace();
          ui.printDialog.onclose = null;
          ui.printDialog.close();
          const handed = printPdf ? await printPdf({ blob: await printImagesAsPdf(rendered), name: workspace.fileName || workspace.name, password: null }) : false;
          if (handed === false) await printInBrowser(rendered, ui.printContainer);
          resolve();
        } catch (error) {
          ui.printDialog.onclose = null;
          ui.printDialog.close();
          reject(error);
        }
      };
      ui.printDialog.showModal();
    });
  }

  return { startPrint };
}
