import { t } from "./i18n.js";
export const WORKSPACE_STORAGE_KEY = "pdf-viewer-workspaces-v1";
export const MAX_WORKSPACES = 20; // per bag
export const MAX_WORKSPACE_BAGS = 20;
export const MAIN_BAG_ID = 0;
const MAIN_BAG = Object.freeze({ id: MAIN_BAG_ID, name: t("Ana çalışma çantası") });

export function workspaceBags(state) {
  return [MAIN_BAG, ...(state.bags || [])];
}

export function workspaceBagId(item) {
  return item?.bagId ?? MAIN_BAG_ID;
}

export function activeWorkspaceBagId(state) {
  return workspaceBagId(activeWorkspace(state));
}

export function workspacesInBag(state, bagId = activeWorkspaceBagId(state)) {
  return state.items.filter(item => workspaceBagId(item) === bagId);
}

/** Bag IDs and workspace IDs are never recycled. The main bag is implicit for legacy data. */
export function addWorkspaceBag(state, name) {
  const trimmed = String(name || "").trim().slice(0, 60);
  if (!trimmed || workspaceBags(state).length >= MAX_WORKSPACE_BAGS) return state;
  const id = state.nextId;
  const next = { ...state, bags: [...(state.bags || []), { id, name: trimmed }] };
  // Keep the current reader active until the user explicitly opens a workspace.
  return { ...addWorkspace(next, id), activeId: state.activeId };
}

export function renameWorkspaceBag(state, id, name) {
  const trimmed = String(name || "").trim().slice(0, 60);
  if (!trimmed || id === MAIN_BAG_ID || !state.bags?.some(bag => bag.id === id)) return state;
  return { ...state, bags: state.bags.map(bag => bag.id === id ? { ...bag, name: trimmed } : bag) };
}
/** Move metadata only: PDF keys, notes, view state and source references retain their identity. */
export function moveWorkspaceToBag(state, workspaceId, targetBagId) {
  const item = state.items.find(entry => entry.id === workspaceId);
  if (!item || workspaceBagId(item) === targetBagId
    || !workspaceBags(state).some(bag => bag.id === targetBagId)
    || workspacesInBag(state, targetBagId).length >= MAX_WORKSPACES) return state;
  const sourceBagId = workspaceBagId(item);
  const moved = { ...item };
  if (targetBagId === MAIN_BAG_ID) delete moved.bagId;
  else moved.bagId = targetBagId;
  let next = { ...state, items: state.items.map(entry => entry.id === workspaceId ? moved : entry) };
  // Keep every bag navigable without reusing the moved workspace's ID.
  if (!workspacesInBag(next, sourceBagId).length) {
    next = { ...addWorkspace(next, sourceBagId), activeId: state.activeId };
  }
  return next;
}

/** Preview the exact deletion scope and surviving links that would lose their source. */
export function workspaceBagDeletionPlan(state, bagId) {
  if (bagId === MAIN_BAG_ID || !state.bags?.some(bag => bag.id === bagId)) return null;
  const items = workspacesInBag(state, bagId);
  const ids = new Set(items.map(item => item.id));
  const externalLinks = state.items.filter(item => !ids.has(item.id)).flatMap(item =>
    (item.linkedPages || []).filter(link => ids.has(link.sourceWorkspaceId))
      .map(link => ({ workspaceId: item.id, sourceWorkspaceId: link.sourceWorkspaceId, page: link.page })));
  return { workspaceIds: [...ids], pdfCount: items.filter(item => item.fileName).length,
    noteCount: items.reduce((sum, item) => sum + item.notes.length, 0), externalLinks };
}

/** Preserve surviving workspace metadata, even when it contains stale source links. */
export function removeWorkspaceBag(state, bagId) {
  const plan = workspaceBagDeletionPlan(state, bagId);
  if (!plan) return state;
  const ids = new Set(plan.workspaceIds);
  const items = state.items.filter(item => !ids.has(item.id));
  const bags = state.bags.filter(bag => bag.id !== bagId);
  const next = { ...state, items };
  if (bags.length) next.bags = bags;
  else delete next.bags;
  // A valid state always has a main workspace. Repair a missing one defensively.
  if (!workspacesInBag(next, MAIN_BAG_ID).length) {
    const repaired = addWorkspace(next, MAIN_BAG_ID);
    return { ...repaired, activeId: ids.has(state.activeId) ? repaired.activeId : state.activeId };
  }
  if (ids.has(state.activeId)) next.activeId = workspacesInBag(next, MAIN_BAG_ID)[0].id;
  return next;
}

export const MAX_LINKED_PAGES = 100;
export const MAX_SAVED_TEXTS = 100;
export const MAX_TEXT_LENGTH = 10000;
export const MAX_HIGHLIGHT_RECTS = 240;
export const MAX_COMMENT_LENGTH = 2000;
export const DEFAULT_WORKSPACE_VIEW = Object.freeze({
  fit: "page",
  orientation: "vertical",
  thumbPosition: "left",
  thumbsVisible: true,
});

function normalizeWorkspaceView(value) {
  return {
    fit: ["width", "height", "page"].includes(value?.fit) ? value.fit : DEFAULT_WORKSPACE_VIEW.fit,
    orientation: ["vertical", "horizontal", "spread"].includes(value?.orientation) ? value.orientation : DEFAULT_WORKSPACE_VIEW.orientation,
    thumbPosition: ["left", "bottom"].includes(value?.thumbPosition) ? value.thumbPosition : DEFAULT_WORKSPACE_VIEW.thumbPosition,
    thumbsVisible: typeof value?.thumbsVisible === "boolean" ? value.thumbsVisible : DEFAULT_WORKSPACE_VIEW.thumbsVisible,
  };
}

function normalizeLinkedPages(value, workspaceId) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const entries = [];
  for (const item of value.slice(0, MAX_LINKED_PAGES * 2)) {
    const sourceWorkspaceId = item?.sourceWorkspaceId;
    const page = item?.page;
    if (!Number.isSafeInteger(sourceWorkspaceId) || sourceWorkspaceId < 1 || sourceWorkspaceId === workspaceId
      || !Number.isSafeInteger(page) || page < 1
      || typeof item.sourceFileName !== "string" || !item.sourceFileName.trim()
      || !Number.isFinite(item.sourceSize) || item.sourceSize < 0
      || !Number.isFinite(item.sourceLastModified) || item.sourceLastModified < 0) continue;
    const sourceFileName = item.sourceFileName.slice(0, 255);
    const id = JSON.stringify([sourceWorkspaceId, sourceFileName, item.sourceSize, item.sourceLastModified, page]);
    if (seen.has(id)) continue;
    seen.add(id);
    entries.push({ id, sourceWorkspaceId, sourceFileName, sourceSize: item.sourceSize,
      sourceLastModified: item.sourceLastModified, page });
    if (entries.length === MAX_LINKED_PAGES) break;
  }
  return entries;
}

export function parseLinkedPageSelection(input, pageCount) {
  if (!Number.isSafeInteger(pageCount) || pageCount < 1) throw new Error(t("Kaynak PDF açılamıyor."));
  const raw = String(input || "").trim();
  if (!raw || raw.length > 300) throw new Error(t("Sayfaları 1,3-5 şeklinde gir."));
  const segments = raw.split(",").map((part) => part.trim());
  if (segments.length > MAX_LINKED_PAGES) throw new Error(t("Çok fazla sayfa seçildi."));
  const pages = new Set();
  for (const part of segments) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!match) throw new Error(t("Sayfa biçimi geçersiz. Örnek: 1,3-5"));
    const from = Number(match[1]);
    const to = match[2] ? Number(match[2]) : from;
    if (!Number.isSafeInteger(from) || from < 1 || !Number.isSafeInteger(to)
      || to < from || to > pageCount) throw new Error(t("Sayfa aralığı 1-{0} olmalı.", pageCount));
    if (to - from + 1 > MAX_LINKED_PAGES) throw new Error(t("Bir seferde en fazla 100 sayfa seçebilirsin."));
    for (let page = from; page <= to; page++) {
      pages.add(page);
      if (pages.size > MAX_LINKED_PAGES) throw new Error(t("Bir çalışma alanı en fazla 100 bağlantılı sayfa tutabilir."));
    }
  }
  return [...pages];
}

export function cleanHighlightRects(rects) {
  if (!Array.isArray(rects)) return [];
  return rects.slice(0, MAX_HIGHLIGHT_RECTS)
    .filter((rect) => Array.isArray(rect) && rect.length === 4
      && rect.every((value) => typeof value === "number" && Number.isFinite(value))
      && rect[0] >= 0 && rect[1] >= 0 && rect[2] > 0 && rect[3] > 0
      && rect[0] + rect[2] <= 1.001 && rect[1] + rect[3] <= 1.001)
    .map((rect) => rect.map((value) => Math.round(value * 100000) / 100000));
}

/** Where a comment sits, as fractions of the shown page. */
export function cleanCommentPoint(point) {
  if (!Array.isArray(point) || point.length !== 2
    || !point.every((value) => typeof value === "number" && value >= 0 && value <= 1)) return null;
  return point.map((value) => Math.round(value * 100000) / 100000);
}

export function initialWorkspaces() {
  return {
    activeId: 1,
    nextId: 2,
    items: [{ id: 1, name: "Workspace 1", mode: "empty", fileName: "", notes: [], bookmarkOrder: [], linkedPages: [], lastPage: 1, view: { ...DEFAULT_WORKSPACE_VIEW } }],
  };
}

export function readWorkspaces(serialized) {
  try {
    const parsed = JSON.parse(serialized);
    if (!parsed || !Array.isArray(parsed.items)) return initialWorkspaces();
    const bags = [];
    const bagIds = new Set([MAIN_BAG_ID]);
    for (const bag of Array.isArray(parsed.bags) ? parsed.bags.slice(0, MAX_WORKSPACE_BAGS - 1) : []) {
      if (!Number.isSafeInteger(bag?.id) || bag.id < 1 || bagIds.has(bag.id)
        || typeof bag.name !== "string" || !bag.name.trim()) continue;
      bagIds.add(bag.id);
      bags.push({ id: bag.id, name: bag.name.trim().slice(0, 60) });
    }
    const seen = new Set();
    const counts = new Map();
    const items = [];
    for (const item of parsed.items.slice(0, MAX_WORKSPACES * bagIds.size)) {
      if (!Number.isSafeInteger(item?.id) || item.id < 1 || seen.has(item.id)) continue;
      const bagId = workspaceBagId(item);
      if (!bagIds.has(bagId) || (counts.get(bagId) || 0) >= MAX_WORKSPACES) continue;
      counts.set(bagId, (counts.get(bagId) || 0) + 1);
      seen.add(item.id);
      const notes = Array.isArray(item.notes) ? item.notes.slice(-MAX_SAVED_TEXTS)
        .filter((note) => note && (note.kind === "page"
          ? Number.isSafeInteger(note.page) && note.page > 0
          : note.kind === "comment"
            ? Number.isSafeInteger(note.page) && note.page > 0 && cleanCommentPoint(note.point) && typeof note.text === "string" && note.text.trim()
            : typeof note.text === "string" && note.text.trim()))
        .map((note, index) => {
          const kind = note.kind === "page" || note.kind === "comment" ? note.kind : "text";
          const comment = kind === "text" && typeof note.comment === "string" ? note.comment.trim().slice(0, MAX_COMMENT_LENGTH) : "";
          return {
            id: typeof note.id === "string" ? note.id : `legacy-${item.id}-${index}`,
            kind,
            text: kind === "page" ? "" : note.text.slice(0, kind === "comment" ? MAX_COMMENT_LENGTH : MAX_TEXT_LENGTH),
            page: Number.isSafeInteger(note.page) && note.page > 0 ? note.page : null,
            fileName: typeof note.fileName === "string" ? note.fileName.slice(0, 255) : "",
            savedAt: Number.isFinite(note.savedAt) ? note.savedAt : 0,
            rects: kind === "text" ? cleanHighlightRects(note.rects) : [],
            ...(comment ? { comment } : {}),
            ...(kind === "comment" ? { point: cleanCommentPoint(note.point) } : {}),
          };
        }) : [];
      items.push({
        id: item.id,
        ...(bagId !== MAIN_BAG_ID ? { bagId } : {}),
        name: typeof item.name === "string" && item.name.trim() ? item.name.slice(0, 60) : `Workspace ${item.id}`,
        fileName: typeof item.fileName === "string" ? item.fileName.slice(0, 255) : "",
        notes,
        linkedPages: normalizeLinkedPages(item.linkedPages, item.id),
        lastPage: Number.isSafeInteger(item.lastPage) && item.lastPage >= 1
          ? Math.min(item.lastPage, 10000000) : 1,
        mode: item.mode === "pages" || item.mode === "pdf" ? item.mode
          : item.fileName ? "pdf" : item.linkedPages?.length ? "pages" : "empty",
        view: normalizeWorkspaceView(item.view),
        bookmarkOrder: Array.isArray(item.bookmarkOrder)
          ? [...new Set(item.bookmarkOrder.filter((page) => Number.isSafeInteger(page) && page > 0))].slice(0, MAX_SAVED_TEXTS)
          : [],
      });
    }
    if (!items.length) return initialWorkspaces();
    const maxId = Math.max(...items.map((item) => item.id), ...bags.map(bag => bag.id));
    return {
      ...(bags.length ? { bags } : {}),
      activeId: items.some((item) => item.id === parsed.activeId) ? parsed.activeId : items[0].id,
      nextId: Math.max(maxId + 1, Number.isSafeInteger(parsed.nextId) ? parsed.nextId : 1),
      items,
    };
  } catch {
    return initialWorkspaces();
  }
}

export function activeWorkspace(state) {
  return state.items.find((item) => item.id === state.activeId);
}

export function addWorkspace(state, bagId = activeWorkspaceBagId(state)) {
  if (!workspaceBags(state).some(bag => bag.id === bagId)
    || workspacesInBag(state, bagId).length >= MAX_WORKSPACES) return state;
  const id = state.nextId;
  return {
    ...state,
    activeId: id,
    nextId: id + 1,
    items: [...state.items, { id, ...(bagId !== MAIN_BAG_ID ? { bagId } : {}), name: `Workspace ${id}`, mode: "empty", fileName: "", notes: [], bookmarkOrder: [], linkedPages: [], lastPage: 1, view: { ...DEFAULT_WORKSPACE_VIEW } }],
  };
}

function isBlankWorkspace(item) {
  return Boolean(item) && !item.fileName && item.mode !== "pages" && !item.notes?.length && !item.linkedPages?.length;
}

/**
 * Where a PDF opened from outside goes: never into a workspace that holds
 * something. The active workspace if it is blank, then a blank or new one in the
 * active bag, then in another bag, and last a new bag named `newBagName`.
 * Returns null only when every bag is full.
 */
export function workspaceForIncomingPdf(state, newBagName) {
  const current = activeWorkspace(state);
  if (isBlankWorkspace(current)) return { state, workspaceId: current.id };
  const activeBag = activeWorkspaceBagId(state);
  const bags = [activeBag, ...workspaceBags(state).map(bag => bag.id).filter(id => id !== activeBag)];
  for (const bagId of bags) {
    const blank = workspacesInBag(state, bagId).find(isBlankWorkspace);
    if (blank) return { state, workspaceId: blank.id };
    const next = addWorkspace(state, bagId);
    if (next !== state) return { state: { ...next, activeId: state.activeId }, workspaceId: next.activeId };
  }
  const names = new Set(workspaceBags(state).map(bag => bag.name));
  let name = newBagName;
  for (let number = 2; names.has(name); number += 1) name = `${newBagName} ${number}`;
  const id = state.nextId;
  const next = addWorkspaceBag(state, name);
  if (next === state) return null;
  return { state: next, workspaceId: next.items.find(item => workspaceBagId(item) === id).id };
}

export function addLinkedWorkspacePages(state, source) {
  const target = activeWorkspace(state);
  const origin = state.items.find((item) => item.id === source?.sourceWorkspaceId);
  // A workspace is either a PDF reader or a referenced-page reader.
  // Legacy mixed data remains readable, but cannot add further references.
  if (!target || target.fileName || target.mode === "pdf" || !origin || origin.id === target.id || !origin.fileName
    || origin.fileName !== source.sourceFileName) return state;
  const pages = Array.isArray(source.pages) ? source.pages : [];
  const incoming = normalizeLinkedPages(pages.map((page) => ({
    ...source, page,
  })), target.id);
  if (!incoming.length) return state;
  const current = target.linkedPages || [];
  const existing = new Set(current.map((ref) => ref.id));
  const unique = incoming.filter((ref) => !existing.has(ref.id));
  // Never silently import a partial page selection when the cap is exceeded.
  if (!unique.length || current.length + unique.length > MAX_LINKED_PAGES) return state;
  return replaceActive(state, (workspace) => ({
    ...workspace, mode: "pages", linkedPages: [...current, ...unique],
  }));
}

export function removeLinkedWorkspacePage(state, referenceId) {
  const workspace = activeWorkspace(state);
  const current = workspace?.linkedPages || [];
  const removedIndex = current.findIndex((ref) => ref.id === referenceId);
  if (removedIndex < 0) return state;
  const removedPage = removedIndex + 1;
  return replaceActive(state, (item) => {
    const remaining = current.filter((ref) => ref.id !== referenceId);
    if (item.fileName) return { ...item, linkedPages: remaining };
    // The virtual PDF's page numbers are contiguous. Keep annotations attached
    // to the correct surviving page rather than silently shifting targets.
    const notes = item.notes
      .filter((note) => !(note.fileName === "@workspace-linked-pages" && note.page === removedPage))
      .map((note) => note.fileName === "@workspace-linked-pages" && note.page > removedPage
        ? { ...note, page: note.page - 1 } : note);
    const bookmarkOrder = (item.bookmarkOrder || [])
      .filter((page) => page !== removedPage)
      .map((page) => page > removedPage ? page - 1 : page);
    return { ...item, linkedPages: remaining, notes, bookmarkOrder,
      lastPage: Math.max(1, item.lastPage > removedPage ? item.lastPage - 1
        : Math.min(item.lastPage || 1, remaining.length || 1)) };
  });
}

/** Reorder page-only workspace sources without changing the note-to-page association. */
export function reorderLinkedWorkspacePage(state, sourcePage, targetPage, after = false) {
  const item = activeWorkspace(state);
  if (!item || item.fileName || item.mode !== "pages") return state;
  const length = item.linkedPages?.length || 0;
  if (![sourcePage, targetPage].every(n => Number.isSafeInteger(n) && n >= 1 && n <= length)
      || sourcePage === targetPage) return state;
  const indexes = Array.from({ length }, (_, i) => i + 1);
  indexes.splice(sourcePage - 1, 1);
  const targetAt = indexes.indexOf(targetPage);
  indexes.splice(targetAt + (after ? 1 : 0), 0, sourcePage);
  if (indexes.every((value, i) => value === i + 1)) return state;
  const oldToNew = new Map(indexes.map((oldPage, index) => [oldPage, index + 1]));
  const remap = page => oldToNew.get(page) || page;
  return replaceActive(state, workspace => ({
    ...workspace,
    linkedPages: indexes.map(page => workspace.linkedPages[page - 1]),
    notes: workspace.notes.map(note => note.fileName === "@workspace-linked-pages"
      && Number.isSafeInteger(note.page) ? { ...note, page: remap(note.page) } : note),
    bookmarkOrder: workspace.bookmarkOrder.map(remap),
    lastPage: remap(workspace.lastPage || 1),
  }));
}

/** Remove a stale reference in any workspace, without switching the active reader. */
export function removeWorkspaceLinkedPage(state, workspaceId, referenceId) {
  if (!state.items.some(item => item.id === workspaceId)) return state;
  const previousActiveId = state.activeId;
  const updated = removeLinkedWorkspacePage({ ...state, activeId: workspaceId }, referenceId);
  if (updated.items === state.items) return state;
  return { ...updated, activeId: previousActiveId };
}

export function switchWorkspace(state, id) {
  return state.items.some((item) => item.id === id) ? { ...state, activeId: id } : state;
}

function replaceActive(state, transform) {
  return {
    ...state,
    items: state.items.map((item) => item.id === state.activeId ? transform(item) : item),
  };
}

export function setWorkspaceLastPage(state, page) {
  if (!Number.isSafeInteger(page) || page < 1) return state;
  const workspace = activeWorkspace(state);
  if (!workspace || workspace.lastPage === page) return state;
  return replaceActive(state, item => ({ ...item, lastPage: Math.min(page, 10000000) }));
}

export function setWorkspaceView(state, view) {
  return replaceActive(state, (item) => ({ ...item, view: normalizeWorkspaceView(view) }));
}

export function setWorkspaceFile(state, fileName) {
  const current = activeWorkspace(state);
  if (current && (current.mode === "pages" || (current.mode !== "pdf" && !current.fileName && current.linkedPages?.length))
    && String(fileName || "")) return state;
  return replaceActive(state, (item) => {
    const nextFile = String(fileName).slice(0, 255);
    return { ...item, mode: nextFile ? "pdf" : "empty",
      fileName: nextFile, lastPage: nextFile === item.fileName ? item.lastPage : 1,
      bookmarkOrder: nextFile === item.fileName ? item.bookmarkOrder : [] };
  });
}

export function clearActiveWorkspace(state) {
  return replaceActive(state, (item) => ({ ...item, notes: [], fileName: "",
    mode: item.mode === "pages" ? "pages" : item.mode === "pdf" ? "pdf" : "empty", lastPage: 1, bookmarkOrder: [] }));
}

export function removeWorkspace(state, id) {
  const target = state.items.find(item => item.id === id);
  if (!target) return state;
  const bagItems = workspacesInBag(state, workspaceBagId(target));
  if (bagItems.length === 1) {
    return { ...state, items: state.items.map(item => item.id === id
      ? { ...item, fileName: "", mode: "empty", notes: [], bookmarkOrder: [], linkedPages: [], lastPage: 1, view: { ...DEFAULT_WORKSPACE_VIEW } } : item) };
  }
  const items = state.items.filter((item) => item.id !== id);
  return {
    ...state,
    items,
    activeId: state.activeId === id ? bagItems.find(item => item.id !== id).id : state.activeId,
  };
}

export function saveSelectedText(state, selection) {
  const text = String(selection.text || "").trim().slice(0, MAX_TEXT_LENGTH);
  if (!text || activeWorkspace(state).notes.length >= MAX_SAVED_TEXTS) return state;
  const note = {
    id: selection.id,
    kind: "text",
    text,
    page: Number.isSafeInteger(selection.page) && selection.page > 0 ? selection.page : null,
    fileName: String(selection.fileName || "").slice(0, 255),
    savedAt: selection.savedAt,
    rects: cleanHighlightRects(selection.rects),
  };
  const comment = String(selection.comment || "").trim().slice(0, MAX_COMMENT_LENGTH);
  if (comment) note.comment = comment;
  return replaceActive(state, (item) => ({ ...item, notes: [...item.notes, note] }));
}

/** A comment placed on a page, not tied to any text. */
export function saveComment(state, { id, page, fileName, point, text, savedAt }) {
  const comment = String(text || "").trim().slice(0, MAX_COMMENT_LENGTH);
  const place = cleanCommentPoint(point);
  const file = String(fileName || "").slice(0, 255);
  if (!comment || !place || !file || !Number.isSafeInteger(page) || page < 1
    || activeWorkspace(state).notes.length >= MAX_SAVED_TEXTS) return state;
  const note = { id, kind: "comment", text: comment, page, fileName: file, savedAt, rects: [], point: place };
  return replaceActive(state, (item) => ({ ...item, notes: [...item.notes, note] }));
}

/**
 * Change the comment of a highlight or a placed comment. An empty comment
 * leaves a highlight without one and removes a placed comment.
 */
export function setNoteComment(state, noteId, text) {
  const comment = String(text || "").trim().slice(0, MAX_COMMENT_LENGTH);
  const note = activeWorkspace(state)?.notes.find((entry) => entry.id === noteId);
  if (!note || note.kind === "page") return state;
  if (note.kind === "comment" && !comment) return removeSelectedText(state, noteId);
  return replaceActive(state, (item) => ({
    ...item,
    notes: item.notes.map((entry) => {
      if (entry.id !== noteId) return entry;
      if (entry.kind === "comment") return { ...entry, text: comment };
      const { comment: _old, ...rest } = entry;
      return comment ? { ...rest, comment } : rest;
    }),
  }));
}

export function savePageBookmark(state, { id, page, fileName, savedAt }) {
  const file = String(fileName || "").slice(0, 255);
  const workspace = activeWorkspace(state);
  if (!file || !Number.isSafeInteger(page) || page < 1 || workspace.notes.length >= MAX_SAVED_TEXTS) return state;
  if (workspace.notes.some((note) => note.kind === "page" && note.fileName === file && note.page === page)) return state;
  const note = { id, kind: "page", text: "", page, fileName: file, savedAt, rects: [] };
  return replaceActive(state, (item) => ({ ...item, notes: [...item.notes, note] }));
}

export function bookmarkedPageNumbers(workspace, fileName, pageCount) {
  if (!workspace || !fileName || !Number.isSafeInteger(pageCount) || pageCount < 1) return [];
  return [...new Set((workspace.notes || [])
    .filter((note) => note.fileName === fileName && Number.isSafeInteger(note.page) && note.page >= 1 && note.page <= pageCount)
    .map((note) => note.page))].sort((a, b) => a - b);
}

export function orderedBookmarkedPageNumbers(workspace, fileName, pageCount) {
  const pages = bookmarkedPageNumbers(workspace, fileName, pageCount);
  const available = new Set(pages);
  const previous = (workspace?.bookmarkOrder || []).filter((page) => available.has(page));
  return [...previous, ...pages.filter((page) => !previous.includes(page))];
}

export function reorderBookmarkedPage(state, fileName, pageCount, sourcePage, targetPage, after = false) {
  const workspace = activeWorkspace(state);
  if (!workspace || !fileName || (workspace.fileName !== fileName
    && !(fileName === "@workspace-linked-pages" && !workspace.fileName &&
      (workspace.mode === "pages" || workspace.linkedPages?.length)))) return state;
  const current = orderedBookmarkedPageNumbers(workspace, fileName, pageCount);
  if (sourcePage === targetPage || !current.includes(sourcePage) || !current.includes(targetPage)) return state;
  const next = current.filter((page) => page !== sourcePage);
  next.splice(next.indexOf(targetPage) + (after ? 1 : 0), 0, sourcePage);
  if (next.every((page, index) => page === current[index])) return state;
  return replaceActive(state, (item) => ({ ...item, bookmarkOrder: next }));
}

export function moveBookmarkedPage(state, fileName, pageCount, page, direction) {
  const order = orderedBookmarkedPageNumbers(activeWorkspace(state), fileName, pageCount);
  const index = order.indexOf(page);
  const target = order[index + direction];
  if (index < 0 || target === undefined) return state;
  return reorderBookmarkedPage(state, fileName, pageCount, page, target, direction > 0);
}

export function removePageBookmarks(state, fileName, page) {
  const workspace = activeWorkspace(state);
  if (!workspace?.notes.some((note) => note.fileName === fileName && note.page === page)) return state;
  return replaceActive(state, (item) => ({
    ...item,
    notes: item.notes.filter((note) => !(note.fileName === fileName && note.page === page)),
    bookmarkOrder: (item.bookmarkOrder || []).filter((value) => value !== page),
  }));
}

/** Undo of a removal: `before` is the workspace as it was. Later additions stay. */
export function restoreRemovedNotes(state, before) {
  const current = state.items.find((item) => item.id === before.id);
  if (!current || current.fileName !== before.fileName) return state;
  const known = new Set(before.notes.map((note) => note.id));
  const notes = [...before.notes, ...current.notes.filter((note) => !known.has(note.id))];
  if (notes.length > MAX_SAVED_TEXTS || notes.length === current.notes.length) return state;
  const order = before.bookmarkOrder || [];
  const bookmarkOrder = [...order, ...(current.bookmarkOrder || []).filter((page) => !order.includes(page))];
  return { ...state, items: state.items.map((item) => (item === current ? { ...item, notes, bookmarkOrder } : item)) };
}

export function removeSelectedText(state, noteId) {
  return replaceActive(state, (item) => {
    const notes = item.notes.filter((note) => note.id !== noteId);
    const remainingPages = new Set(notes.filter((note) => note.fileName === item.fileName).map((note) => note.page));
    return { ...item, notes, bookmarkOrder: (item.bookmarkOrder || []).filter((page) => remainingPages.has(page)) };
  });
}
