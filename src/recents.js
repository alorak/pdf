import { t } from "./i18n.js";
import { workspaceDocumentName } from "./linked-document.js";

export const RECENT_OPENS_KEY = "pdf.recentOpens";
const LIMIT = 5;

export function readRecentOpens(raw) {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(id => Number.isSafeInteger(id) && id > 0) : [];
  } catch { return []; }
}

export function recordRecentOpen(ids, workspaceId) {
  return [workspaceId, ...ids.filter(id => id !== workspaceId)].slice(0, 50);
}

/** Last opened PDFs first. Only workspaces that still hold a PDF are listed. */
export function recentPdfs(state, openedIds, limit = LIMIT) {
  const byId = new Map(state.items.filter(item => item.fileName).map(item => [item.id, item]));
  return openedIds.filter(id => byId.has(id)).slice(0, limit)
    .map(id => ({ workspaceId: id, fileName: byId.get(id).fileName }));
}

/** Newest page and text bookmarks across every workspace. */
export function recentBookmarks(state, limit = LIMIT) {
  const found = [];
  for (const workspace of state.items) {
    const documentName = workspaceDocumentName(workspace);
    if (!documentName) continue;
    for (const note of workspace.notes || []) {
      if (note.fileName !== documentName || !Number.isSafeInteger(note.page) || note.page < 1) continue;
      found.push({
        workspaceId: workspace.id, documentName, page: note.page, savedAt: note.savedAt || 0,
        title: workspace.fileName || t("W{0} sayfa derlemesi", workspace.id),
        text: note.kind === "text" ? String(note.text || "").replace(/\s+/g, " ").trim() : "",
      });
    }
  }
  return found.sort((a, b) => b.savedAt - a.savedAt).slice(0, limit)
    .map(({ savedAt: _savedAt, ...bookmark }) => bookmark);
}
