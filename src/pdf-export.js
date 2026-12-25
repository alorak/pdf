import { readFileBytes } from "./file-bytes.js";
import { t } from "./i18n.js";
import { PDFDocument } from "pdf-lib";

/**
 * Copy original PDF page objects rather than rasterizing canvas previews.
 * Missing/replaced sources fail closed: never export a silent substitute page.
 * The result is a standalone PDF; no workspace/IndexedDB writes are performed.
 */
export async function exportLinkedPages({
  workspace, workspaces, loadFile, onProgress = () => {}, isCancelled = () => false,
}) {
  if (!workspace || workspace.fileName || workspace.mode !== "pages" ||
    !Array.isArray(workspace.linkedPages) || !workspace.linkedPages.length) {
    throw new Error(t("Dışa aktarmak için sayfa derlemesi seçmelisin."));
  }
  const sourceDocs = new Map();
  const output = await PDFDocument.create();
  const total = workspace.linkedPages.length;
  const ensureCurrent = () => {
    if (isCancelled()) throw new Error(t("PDF dışa aktarma iptal edildi."));
  };
  for (const [index, ref] of workspace.linkedPages.entries()) {
    ensureCurrent();
    const source = workspaces.find(item => item.id === ref.sourceWorkspaceId);
    if (!source || source.fileName !== ref.sourceFileName) {
      throw new Error(t("W{0} kaynak PDF değişmiş veya silinmiş. Önce kaynağı geri yükle.", ref.sourceWorkspaceId));
    }
    const key = JSON.stringify([
      ref.sourceWorkspaceId, ref.sourceFileName, ref.sourceSize, ref.sourceLastModified,
    ]);
    let doc = sourceDocs.get(key);
    if (!doc) {
      const file = await loadFile(ref.sourceWorkspaceId);
      ensureCurrent();
      if (!file || file.name !== ref.sourceFileName || file.size !== ref.sourceSize ||
        file.lastModified !== ref.sourceLastModified) {
        throw new Error(t("W{0} kaynak dosyası doğrulanamadı. Derleme değiştirilmedi.", ref.sourceWorkspaceId));
      }
      try {
        doc = await PDFDocument.load(await readFileBytes(file), {
          updateMetadata: false,
        });
      } catch (error) {
        if (/encrypted/i.test(error.message)) {
          throw new Error(t("W{0} kaynağı parola korumalı; sayfaları yeni bir PDF'e kopyalanamaz.", ref.sourceWorkspaceId));
        }
        throw new Error(t("W{0} kaynağı PDF olarak dışa aktarılamadı: {1}", ref.sourceWorkspaceId, error.message));
      }
      ensureCurrent();
      sourceDocs.set(key, doc);
    }
    if (!Number.isSafeInteger(ref.page) || ref.page < 1 || ref.page > doc.getPageCount()) {
      throw new Error(t("W{0} dosyasında {1}. sayfa bulunamadı.", ref.sourceWorkspaceId, ref.page));
    }
    const copied = await output.copyPages(doc, [ref.page - 1]);
    output.addPage(copied[0]);
    onProgress({ completed: index + 1, total });
  }
  ensureCurrent();
  const bytes = await output.save({ useObjectStreams: true });
  ensureCurrent();
  return bytes;
}
