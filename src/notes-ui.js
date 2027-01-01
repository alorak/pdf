import { t } from "./i18n.js";
import { askText } from "./app-dialog.js";
import { readFileBytes } from "./file-bytes.js";
import { activeWorkspace, saveSelectedText, saveComment, setNoteComment, MAX_COMMENT_LENGTH, MAX_SAVED_TEXTS } from "./workspace-store.js";
import { isLinkedOnlyWorkspace, workspaceDocumentName } from "./linked-document.js";
import { exportPdfWithNotes } from "./pdf-export.js";
import { hasAnnotations } from "./pdf-annotations.js";

/**
 * Comments on selected text and on places of a page, their markers, and the
 * copy of the PDF that keeps highlights and comments as annotations.
 * `deps` are the parts of the reader that this needs; `saveFile` comes from the
 * host module, which only main.js may import.
 */
export function createNotesUi({
  ui, state, showToast, hideSelectionMenu, removeWithUndo, getWorkspaces, updateWorkspaces,
  contextSelection, contextCommentPlace, loadFile, saveFile,
}) {
  let savePdfBusy = false;

  const COMMENT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14v10H10l-4 4v-4H5z" stroke-linejoin="round"/></svg>';

  /** A marker for every comment: at its place, or at the end of the highlight it belongs to. */
  function renderPageComments(surface, notes) {
    const layer = document.createElement("div");
    layer.className = "page-comment-layer";
    for (const note of notes) {
      let point = null;
      if (note.kind === "comment") point = note.point;
      else if (note.kind === "text" && note.comment && note.rects?.length) {
        const [x, y, width] = note.rects[0];
        point = [Math.min(1, x + width), y];
      }
      if (!point) continue;
      const text = note.kind === "comment" ? note.text : note.comment;
      const marker = document.createElement("button");
      marker.type = "button";
      marker.className = "page-comment";
      marker.innerHTML = COMMENT_ICON;
      marker.style.left = `${point[0] * 100}%`;
      marker.style.top = `${point[1] * 100}%`;
      marker.title = text;
      marker.setAttribute("aria-label", t("Yorum: {0}", text));
      marker.addEventListener("click", (event) => {
        event.stopPropagation();
        void editNoteComment(note.id);
      });
      layer.append(marker);
    }
    if (layer.childElementCount) surface.append(layer);
  }

  function askComment(value = "") {
    return askText({
      eyebrow: t("YORUM"), title: value ? t("Yorumu düzenle") : t("Yorum ekle"),
      message: value ? t("Yorumu silmek için metni boşalt.") : "",
      confirmLabel: t("Kaydet"), value, maxLength: MAX_COMMENT_LENGTH, multiline: true,
    });
  }

  async function editNoteComment(noteId) {
    const note = activeWorkspace(getWorkspaces())?.notes.find((entry) => entry.id === noteId);
    if (!note || note.kind === "page") return;
    const answer = await askComment(note.kind === "comment" ? note.text : note.comment || "");
    if (answer === null) return;
    const next = setNoteComment(getWorkspaces(), noteId, answer);
    if (note.kind === "comment" && !answer.trim()) removeWithUndo(next, t("Yorum silindi."));
    else updateWorkspaces(next);
  }

  function newNoteId(prefix) {
    return typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : `${prefix}-${Date.now()}-${Math.random()}`;
  }

  /** Highlight the selected text and attach a comment to it. */
  async function commentContextText() {
    const selection = contextSelection();
    hideSelectionMenu();
    if (!selection) return;
    const comment = (await askComment())?.trim();
    if (!comment) return;
    const next = saveSelectedText(getWorkspaces(), { ...selection, comment, id: newNoteId("note"), savedAt: Date.now() });
    if (next === getWorkspaces()) {
      showToast(t("Bir çalışma alanı en fazla {0} yer imi saklayabilir.", MAX_SAVED_TEXTS));
      return;
    }
    window.getSelection()?.removeAllRanges();
    updateWorkspaces(next);
  }

  /** A comment at the place of the page that was right-clicked. */
  async function commentAtContextPoint() {
    const place = contextCommentPlace();
    hideSelectionMenu();
    if (!place || !state.doc) return;
    const text = (await askComment())?.trim();
    if (!text) return;
    const next = saveComment(getWorkspaces(), {
      id: newNoteId("comment"), page: place.page, point: place.point, text,
      fileName: workspaceDocumentName(activeWorkspace(getWorkspaces())), savedAt: Date.now(),
    });
    if (next === getWorkspaces()) {
      showToast(t("Bir çalışma alanı en fazla {0} yer imi saklayabilir.", MAX_SAVED_TEXTS));
      return;
    }
    updateWorkspaces(next);
  }

  /** The PDF as it is, with its highlights and comments as annotations every reader shows. */
  async function savePdfWithNotes() {
    const workspace = activeWorkspace(getWorkspaces());
    if (!state.doc || !workspace?.fileName || savePdfBusy) return;
    savePdfBusy = true;
    ui.savePdfButton.disabled = true;
    try {
      const file = await loadFile(workspace.id);
      if (!file) throw new Error(t("PDF bulunamadı."));
      const notes = workspace.notes.filter((note) => note.fileName === workspace.fileName);
      const { bytes } = await exportPdfWithNotes({ bytes: await readFileBytes(file), notes });
      const name = workspace.fileName.replace(/\.pdf$/i, "") + t(" (notlu)") + ".pdf";
      if (await saveFile(new Blob([bytes], { type: "application/pdf" }), name)) showToast(t("PDF vurgu ve yorumlarıyla kaydedildi."));
    } catch (error) {
      console.warn("Saving the PDF with notes failed:", error);
      showToast(error.message || String(error));
    } finally {
      savePdfBusy = false;
      updateSavePdfButton();
    }
  }

  function updateSavePdfButton() {
    const workspace = activeWorkspace(getWorkspaces());
    ui.savePdfButton.hidden = isLinkedOnlyWorkspace(workspace);
    ui.savePdfButton.disabled = savePdfBusy || ui.printButton.disabled || !workspace?.fileName
      || !hasAnnotations(workspace.notes, workspace.fileName);
    ui.savePdfButton.title = ui.savePdfButton.disabled && !savePdfBusy && workspace?.fileName
      ? t("Kaydedilecek vurgu veya yorum yok") : t("Vurgu ve yorumlarla PDF kaydet");
  }

  return {
    renderPageComments, commentContextText, commentAtContextPoint, savePdfWithNotes, updateSavePdfButton,
    isSaving: () => savePdfBusy,
  };
}
