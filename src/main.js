import { readFileBytes } from "./file-bytes.js";
import { t, locale, language, translatePage } from "./i18n.js";
import { installMapUpsertPolyfills } from "./pdfjs-compat.js";
// The legacy build polyfills recent JS APIs (Promise.try, Math.sumPrecise, …);
// the modern one cannot open any PDF in Safari 18.1 or Chrome 127 and older.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.min.mjs";
import workerUrl from "./pdf-worker-bootstrap.mjs?worker&url";
import { enhanceSelect } from "./select.js";
import { clampPage, clampScale, chooseDeviceScale, fitScale, MIN_SCALE, MAX_SCALE } from "./viewer-math.js";
import {
  WORKSPACE_STORAGE_KEY, MAX_WORKSPACES, MAX_SAVED_TEXTS,
  initialWorkspaces, readWorkspaces, activeWorkspace, addWorkspace, switchWorkspace,
  workspaceBags, activeWorkspaceBagId, workspacesInBag, addWorkspaceBag, renameWorkspaceBag,
  MAIN_BAG_ID, MAX_WORKSPACE_BAGS, workspaceBagId, moveWorkspaceToBag, workspaceBagDeletionPlan,
  setWorkspaceFile, clearActiveWorkspace, removeWorkspace, saveSelectedText, savePageBookmark,
  removeSelectedText, saveComment, setNoteComment, MAX_COMMENT_LENGTH, removePageBookmarks, restoreRemovedNotes, bookmarkedPageNumbers, orderedBookmarkedPageNumbers,
  reorderBookmarkedPage, moveBookmarkedPage, MAX_HIGHLIGHT_RECTS,
  DEFAULT_WORKSPACE_VIEW, setWorkspaceView, setWorkspaceLastPage,
  MAX_LINKED_PAGES, workspaceForIncomingPdf, addLinkedWorkspacePages, removeLinkedWorkspacePage, removeWorkspaceLinkedPage, reorderLinkedWorkspacePage,
} from "./workspace-store.js";
import { saveWorkspacePdf, loadWorkspacePdf, deleteWorkspacePdf, listWorkspacePdfs, deleteWorkspacePdfIfMatches, replaceWorkspacePdfWithMetadata, setLinkedPdfReader, MissingLinkedPdfError } from "./pdf-storage.js";

import { opaqueContext } from "./canvas-context.js";
import { samePdfContent, replacementWorkspaceState } from "./pdf-replacement.js";
import { initializeWorkspaceData, readWorkspaceData, saveWorkspaceData, writeWorkspaceAndPdf,
  getAllStoredPdfs, readWorkspaceBundle, createWorkspaceBackup, parseWorkspaceBackup, restoreWorkspaceBackup,
  inspectWorkspaceIntegrity, deleteOrphanPdfSafe, deleteWorkspaceBagData } from "./workspace-data.js";
import { classifyLibraryPdfs, formatBytes, libraryWorkspaceSlots, libraryBookmarkSummary, paginateLibraryBookmarkPages } from "./library-utils.js";
import { linkedPickerWindow, isOutsideDialogRect } from "./linked-picker-utils.js";
import { openLinkedDocument, isLinkedOnlyWorkspace, workspaceDocumentName } from "./linked-document.js";
import { exportLinkedPages, exportPdfWithNotes } from "./pdf-export.js";
import { hasAnnotations } from "./pdf-annotations.js";
import { dependentPageLinks, groupDependentLinks, stalePageLinks } from "./workspace-dependencies.js";
import { evictDistantPages, flattenOutline, MAX_SEARCH_RESULTS } from "./pdf-navigation.js";
import { VIRTUAL_PAGE_THRESHOLD, pageOffsets, pageWindow, pageSpacerHeights } from "./page-window.js";
import { createPdfTextCache, scanPdfText } from "./pdf-search.js";
import { textLayerSearchRects, markJoinedSpans } from "./search-highlights.js";
import { THUMBNAIL_VIRTUAL_THRESHOLD, thumbnailWindow, thumbnailScrollOffset, landscapeThumbHeight } from "./thumbnail-window.js";
import { presentationLayout, presentationPageForKey } from "./presentation-layout.js";
import { saveFile, connectHost, publishRecents, publishTheme, publishLanguage, openExternalUrl, printPdf, readLinkedPdf, locateLinkedPdf, keepLinkedPdfs } from "./platform.js";
import { loadPdf, isPasswordError, rememberedPassword } from "./pdf-open.js";
import { linkTargets, renderLinkLayer, resolveDestination } from "./pdf-links.js";
import { parsePageRange, renderPagesForPrint, printInBrowser, printImagesAsPdf } from "./print-pages.js";
import { connectBackButton, cancelDialog } from "./back-button.js";
import { RECENT_OPENS_KEY, readRecentOpens, recordRecentOpen, recentPdfs, recentBookmarks } from "./recents.js";
import { initAskDialog, isAskDialogOpen, confirmAction, askText } from "./app-dialog.js";
import "./style.css";

installMapUpsertPolyfills();
if (readLinkedPdf) setLinkedPdfReader(readLinkedPdf);

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

translatePage();

const $ = (id) => document.getElementById(id);
const ui = {
  app: $("app"), menu: $("menuButton"),
  unlockPdf: $("unlockPdf"), printButton: $("printButton"), savePdfButton: $("savePdfButton"),
  commentSelection: $("commentSelection"), commentPage: $("commentPage"), printContainer: $("printContainer"),
  printDialog: $("printDialog"), printForm: $("printForm"), printOptions: $("printOptions"), printRange: $("printRange"),
  printAllLabel: $("printAllLabel"), printCurrentLabel: $("printCurrentLabel"), printStatus: $("printStatus"),
  printProgress: $("printProgress"), cancelPrint: $("cancelPrint"), confirmPrint: $("confirmPrint"),
  presentationButton: $("presentationButton"), presentationConfirm: $("presentationConfirm"),
  cancelPresentation: $("cancelPresentation"), confirmPresentation: $("confirmPresentation"),
  presentationMode: $("presentationMode"), presentationStage: $("presentationStage"),
  presentationStatus: $("presentationStatus"), exitPresentation: $("exitPresentation"),
  searchToggle: $("searchToggle"), searchPanel: $("searchPanel"), searchClose: $("searchClose"),
  searchQuery: $("searchQuery"), searchStatus: $("searchStatus"), searchResults: $("searchResults"),
  searchPrev: $("searchPrev"), searchNext: $("searchNext"),
  thumbOutline: $("thumbOutline"), outlineList: $("outlineList"),
  input: $("fileInput"), emptyOpen: $("emptyOpenButton"),
  emptyHeading: $("emptyHeading"), emptyDescription: $("emptyDescription"),
  emptyDropHint: $("emptyDropHint"),
  emptyAddPages: $("emptyAddPagesButton"), addPagesToolbar: $("addPagesToolbar"),
  exportLinkedPdf: $("exportLinkedPdf"), moreTools: $("moreTools"), moreButton: $("moreButton"),
  fileGroup: document.querySelector(".file-group"), showSourceRelations: $("showSourceRelations"),
  sourceRelationsDialog: $("sourceRelationsDialog"), closeSourceRelations: $("closeSourceRelations"),
  sourceRelationsList: $("sourceRelationsList"),
  activeWorkspaceLabel: $("activeWorkspaceLabel"), workspaceSidebar: $("workspaceSidebar"),
  sidebarBackdrop: $("sidebarBackdrop"), closeSidebar: $("closeSidebar"),
  workspaceList: $("workspaceList"), workspaceCount: $("workspaceCount"),
  createWorkspace: $("createWorkspace"), openLibrary: $("openLibrary"),
  sidebarBagSelect: $("sidebarBagSelect"), libraryBagSelect: $("libraryBagSelect"),
  createWorkspaceBag: $("createWorkspaceBag"), renameWorkspaceBag: $("renameWorkspaceBag"),
  deleteWorkspaceBag: $("deleteWorkspaceBag"),
  moveWorkspaceBagDialog: $("moveWorkspaceBagDialog"), moveWorkspaceBagSummary: $("moveWorkspaceBagSummary"),
  moveWorkspaceBagTarget: $("moveWorkspaceBagTarget"), moveWorkspaceBagError: $("moveWorkspaceBagError"),
  cancelMoveWorkspaceBag: $("cancelMoveWorkspaceBag"), confirmMoveWorkspaceBag: $("confirmMoveWorkspaceBag"),
  deleteWorkspaceBagDialog: $("deleteWorkspaceBagDialog"), deleteWorkspaceBagSummary: $("deleteWorkspaceBagSummary"),
  deleteWorkspaceBagWarning: $("deleteWorkspaceBagWarning"), deleteWorkspaceBagAcknowledged: $("deleteWorkspaceBagAcknowledged"),
  deleteWorkspaceBagError: $("deleteWorkspaceBagError"), cancelDeleteWorkspaceBag: $("cancelDeleteWorkspaceBag"),
  confirmDeleteWorkspaceBag: $("confirmDeleteWorkspaceBag"),
  readerPage: document.querySelector("main.workspace"), libraryPage: $("libraryPage"),
  libraryTitle: $("libraryTitle"),
  addLinkedPagesDialog: $("addLinkedPagesDialog"), closeAddLinkedPages: $("closeAddLinkedPages"),
  cancelAddLinkedPages: $("cancelAddLinkedPages"), confirmAddLinkedPages: $("confirmAddLinkedPages"),
  linkedSourceGrid: $("linkedSourceGrid"), linkedSourceCount: $("linkedSourceCount"),
  linkedPagePickerGrid: $("linkedPagePickerGrid"), linkedSelectionCount: $("linkedSelectionCount"),
  linkedPickerPrev: $("linkedPickerPrev"), linkedPickerNext: $("linkedPickerNext"),
  linkedPickerPageLabel: $("linkedPickerPageLabel"), linkedPagesMessage: $("linkedPagesMessage"),
  librarySummary: $("librarySummary"), libraryStorageWarning: $("libraryStorageWarning"),
  libraryOrphans: $("libraryOrphans"), libraryOrphanCount: $("libraryOrphanCount"), libraryMore: $("libraryMore"),
  libraryList: $("libraryList"), libraryWorkspaceGrid: $("libraryWorkspaceGrid"),
  libraryWorkspaceCount: $("libraryWorkspaceCount"),
  libraryPersist: $("libraryPersist"),
  backupExport: $("backupExport"), backupImport: $("backupImport"), backupFile: $("backupFile"),
  backupStatus: $("backupStatus"), integrityStatus: $("integrityStatus"), integrityRefresh: $("integrityRefresh"),
  libraryBookmarksDialog: $("libraryBookmarksDialog"),
  libraryBookmarksTitle: $("libraryBookmarksTitle"),
  libraryBookmarksSummary: $("libraryBookmarksSummary"),
  libraryBookmarkPages: $("libraryBookmarkPages"),
  libraryBookmarkPrev: $("libraryBookmarkPrev"),
  libraryBookmarkNext: $("libraryBookmarkNext"),
  libraryBookmarkPaginationLabel: $("libraryBookmarkPaginationLabel"),
  closeLibraryBookmarks: $("closeLibraryBookmarks"),
  deleteLibraryPdfDialog: $("deleteLibraryPdfDialog"), deleteLibraryPdfName: $("deleteLibraryPdfName"),
  cancelDeleteLibraryPdf: $("cancelDeleteLibraryPdf"), cancelDeleteLibraryPdfTop: $("cancelDeleteLibraryPdfTop"),
  confirmDeleteLibraryPdf: $("confirmDeleteLibraryPdf"),
  replaceDialog: $("replaceDialog"), replaceTitle: $("replaceTitle"), replaceWorkspaceName: $("replaceWorkspaceName"), replaceMessage: $("replaceMessage"),
  deleteWorkspaceDialog: $("deleteWorkspaceDialog"), deleteWorkspaceName: $("deleteWorkspaceName"),
  cancelDeleteWorkspace: $("cancelDeleteWorkspace"), cancelDeleteWorkspaceTop: $("cancelDeleteWorkspaceTop"),
  confirmDeleteWorkspace: $("confirmDeleteWorkspace"),
  deleteWorkspaceDependents: $("deleteWorkspaceDependents"), replaceWorkspaceDependents: $("replaceWorkspaceDependents"),
  manageBrokenLinks: $("manageBrokenLinks"), brokenLinksDialog: $("brokenLinksDialog"),
  closeBrokenLinks: $("closeBrokenLinks"), brokenLinksList: $("brokenLinksList"),
  cancelReplace: $("cancelReplace"), cancelReplaceTop: $("cancelReplaceTop"),
  confirmReplace: $("confirmReplace"), selectionMenu: $("selectionMenu"),
  copySelection: $("copySelection"), saveSelection: $("saveSelection"), bookmarkPage: $("bookmarkPage"),
  moveBookmarkPrevious: $("moveBookmarkPrevious"), moveBookmarkNext: $("moveBookmarkNext"),
  removeBookmarkedPage: $("removeBookmarkedPage"), removeHighlight: $("removeHighlight"),
  fileLabel: $("fileLabel"), pdfInfoButton: $("pdfInfoButton"), pdfInfoDialog: $("pdfInfoDialog"),
  closePdfInfo: $("closePdfInfo"), pdfInfoFileName: $("pdfInfoFileName"), pdfInfoDetails: $("pdfInfoDetails"),
  prev: $("prevPage"), next: $("nextPage"),
  pageInput: $("pageInput"), pageTotal: $("pageTotal"), zoomOut: $("zoomOut"),
  zoomIn: $("zoomIn"), zoomRange: $("zoomRange"), zoomInput: $("zoomInput"),
  customZoom: $("customZoom"),
  fitTrigger: $("fitMenuButton"), fitMenu: $("fitMenu"),
  fitButtons: [...document.querySelectorAll("[data-fit]")],
  direction: $("directionButton"), directionMenu: $("directionMenu"),
  directionOptions: [...document.querySelectorAll("[data-orientation]")],
  thumbnails: $("thumbsToggle"), thumbsMenu: $("thumbsMenu"),
  thumbnailOptions: [...document.querySelectorAll("[data-thumbs]")],
  viewer: $("viewer"), pages: $("pages"), bookmarkPagesEmpty: $("bookmarkPagesEmpty"),
  empty: $("emptyState"), thumbPane: $("thumbsPane"), thumbList: $("thumbList"),
  thumbPages: $("thumbPages"), thumbBookmarks: $("thumbBookmarks"), thumbEmpty: $("thumbEmpty"),
  thumbPagesCount: $("thumbPagesCount"), thumbBookmarksCount: $("thumbBookmarksCount"),
  loading: $("loading"), loadingText: $("loadingText"),
  status: $("statusText"),
  toast: $("toast"), dropOverlay: $("dropOverlay"),
};

const ZOOM_STEPS = [0.2, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6];
const MAX_PAGE_RENDERS = 2;
const MAX_THUMB_RENDERS = 1;
const MAX_CACHED_PAGES = 12;
const MAX_CACHED_THUMBS = 90;
const state = {
  doc: null, loadingTask: null, generation: 0, renderEpoch: 0, thumbEpoch: 0,
  pageCount: 0, current: 1, scale: 1, fit: "page", fileSize: 0,
  orientation: "vertical", thumbPosition: "left", thumbsVisible: true,
  thumbnailMode: "pages", outlineOpen: false, outlineGeneration: 0,
  searchToken: 0, searchResults: [], searchIndex: -1, searchTimer: 0, searchTerm: "",
  programmaticScrollUntil: 0,
  searchCache: createPdfTextCache(),
  virtualOffsets: null, virtualRange: null, virtualPageOrder: [],
  dimensions: [], shells: [], thumbs: [], thumbEntries: [],
  visible: new Set(), pending: new Set(), rendered: new Map(),
  renderTasks: new Map(), textLayers: new Map(), highlightRegions: new Map(), activeRenders: 0, observer: null,
  thumbVisible: new Set(), thumbPending: new Set(), thumbRendered: new Set(),
  thumbTasks: new Map(), activeThumbRenders: 0, thumbObserver: null,
  thumbOrder: [], thumbBookmarks: new Set(), thumbRange: null, thumbMounted: new Set(),
  thumbVirtual: false, thumbScrollFrame: 0,
  scrollFrame: 0, toastTimer: 0,
};

let presentation = null;
let presentationFullscreenPending = false;
let workspaces = loadWorkspaces();
let libraryBagId = activeWorkspaceBagId(workspaces);
let pendingMoveWorkspaceId = null;
let pendingDeleteBagId = null;
let bagMutationBusy = false;
let workspaceRevision = 0;
let persistedWorkspaces = workspaces;
let persistenceReady = false;
let persistenceFailed = false;
let pendingSaves = Promise.resolve();
const workspaceBroadcast = typeof BroadcastChannel !== "undefined"
  ? new BroadcastChannel("pdf-workspace-database-v2") : null;
let staleExternalRevision = false;
let linkedExportBusy = false;
let linkedPageReorderBusy = false;
let lastPageSaveTimer = 0;
const workspaceFiles = new Map(); // Active files are cached in memory; persistent copies live in IndexedDB.
let pendingDeleteWorkspaceId = null;
let pendingLibraryDeletion = null;
let libraryBookmarkWorkspaceId = null;
let libraryBookmarkPageIndex = 0;
let libraryBookmarkPreviewSession = null;
let libraryRequestId = 0;
let lockedWorkspaceId = null; // Its PDF needs a password that was not entered.
let libraryReturn = null; // Reader scroll offset while the library covers it.
let linkedPickerSession = null;
const LINKED_PICKER_PAGE_SIZE = 12;
const libraryPreviewTasks = new Set();
const libraryPreviewCache = new Map(); // Small in-memory first-page thumbnails, not PDF files.
let pendingDropFile = null;
let pendingOpenWorkspaceId = null;
let pickingWorkspaceId = null;
let contextSelection = null;
let contextPageBookmark = null;
let contextCommentPlace = null;
let savePdfBusy = false;
let hoveredHighlightNoteId = null;
let draggingBookmarkPage = null;
let touchBookmarkDrag = null;
let mousePan = null;
let touchPinch = null;
let trackpadGestureScale = null;
/** Narrower than any desktop window (see minWidth in alorak/alpdf); as in style.css. */
const phone = window.matchMedia("(max-width: 639px)");
/** A phone on its side: as wide as a window, but too low for a whole page. */
const lowScreen = window.matchMedia("(max-height: 499px) and (pointer: coarse)");
const smallScreen = () => phone.matches || lowScreen.matches;
let openViewPanel = null;
let openViewTrigger = null;

function loadWorkspaces() {
  try { return readWorkspaces(localStorage.getItem(WORKSPACE_STORAGE_KEY)); }
  catch { return initialWorkspaces(); }
}

function ensureWritable() {
  if (!persistenceReady || persistenceFailed || staleExternalRevision) {
    throw new Error(staleExternalRevision
      ? t("Başka sekmede yeni kayıt var. Kaybetmemek için bu sekmeyi yenile.")
      : t("Veri deposu hazır değil veya yazma hatası oluştu. Sayfayı yenile."));
  }
}
function broadcastWorkspaceRevision() {
  workspaceBroadcast?.postMessage({ revision: workspaceRevision });
}
async function handlePersistenceFailure(error) {
  if (persistenceFailed) return;
  persistenceFailed = true;
  console.error("Workspace IndexedDB save failed:", error);
  showToast(t("Kayıt yapılamadı! Önceki kayıtlar korunuyor. Veri kaybını önlemek için sayfayı yenile."));
  const old = workspaces.activeId;
  cancelAllWork();
  workspaces = persistedWorkspaces;
  renderWorkspaceSidebar();
  applyWorkspaceView();
  void restoreWorkspacePdf(workspaces.activeId);
}
function persistWorkspaces() {
  if (!persistenceReady || persistenceFailed || staleExternalRevision) {
    showToast(t("Çalışma alanı kaydedilemedi. Diğer sekmeleri kapatıp sayfayı yenile."));
    return Promise.reject(new Error(t("Çalışma alanı kayıtları kilitlendi")));
  }
  // Each immutable snapshot is committed in order; compare-and-swap revision
  // prevents any other tab from silently overwriting this tab's changes.
  const snapshot = workspaces;
  pendingSaves = pendingSaves.then(async () => {
    ensureWritable();
    const revision = await saveWorkspaceData(snapshot, workspaceRevision);
    workspaceRevision = revision;
    persistedWorkspaces = snapshot;
    broadcastWorkspaceRevision();
    return revision;
  });
  pendingSaves.catch(error => { void handlePersistenceFailure(error); });
  return pendingSaves;
}
async function waitForWorkspaceSaves() {
  await pendingSaves;
  ensureWritable();
}
async function initializePersistence() {
  try {
    const legacy = (() => { try { return localStorage.getItem(WORKSPACE_STORAGE_KEY); } catch { return null; } })();
    const loaded = await initializeWorkspaceData(legacy);
    workspaces = loaded.state;
    persistedWorkspaces = loaded.state;
    workspaceRevision = loaded.revision;
    persistenceReady = true;
    renderWorkspaceSidebar();
    applyWorkspaceView();
    await restoreWorkspacePdf(workspaces.activeId);
  } catch (error) {
    console.error("Workspace IndexedDB initialisation failed:", error);
    persistenceFailed = true;
    showToast(t("Kayıtlar açılamadı: değişiklikler kaydedilmeyecek. Tarayıcı depolama ayarlarını kontrol et."));
    renderWorkspaceSidebar();
    applyWorkspaceView();
  } finally {
    document.body.style.pointerEvents = "";
  }
}
workspaceBroadcast?.addEventListener("message", (event) => {
  if (event.data?.revision > workspaceRevision) {
    staleExternalRevision = true;
    showToast(t("Çalışma alanı başka sekmede değişti. Çakışmayı önlemek için sayfayı yenile."));
  }
});

function updateWorkspaces(next) {
  if (next === workspaces) return;
  try { ensureWritable(); } catch (error) { showToast(error.message); return; }
  workspaces = next;
  persistWorkspaces();
  hideHighlightRemove();
  renderWorkspaceSidebar();
  refreshVisibleHighlights();
}

/** Removed bookmarks and highlights can be brought back while the notice is shown. */
function removeWithUndo(next, message) {
  const before = activeWorkspace(workspaces);
  updateWorkspaces(next);
  if (workspaces !== next) return; // Saving is locked; updateWorkspaces has said why.
  showToast(message, () => updateWorkspaces(restoreRemovedNotes(workspaces, before)));
}

function workspaceDisplayName(item) {
  return `W${item.id}`;
}

function bagOption(bag) {
  const option = document.createElement("option");
  option.value = String(bag.id);
  option.dataset.name = bag.name;
  option.dataset.detail = `${workspacesInBag(workspaces, bag.id).length}/${MAX_WORKSPACES}`;
  option.textContent = `${bag.name} (${option.dataset.detail})`;
  return option;
}

function renderBagSelect(select, selectedId) {
  select.replaceChildren(...workspaceBags(workspaces).map(bagOption));
  select.value = String(selectedId);
}

function renderLibraryBagControls() {
  if (!workspaceBags(workspaces).some(bag => bag.id === libraryBagId)) {
    libraryBagId = activeWorkspaceBagId(workspaces);
  }
  renderBagSelect(ui.libraryBagSelect, libraryBagId);
  ui.createWorkspaceBag.disabled = workspaceBags(workspaces).length >= MAX_WORKSPACE_BAGS;
  ui.renameWorkspaceBag.disabled = libraryBagId === MAIN_BAG_ID;
  ui.deleteWorkspaceBag.disabled = libraryBagId === MAIN_BAG_ID;
}

function rememberOpenedPdf(workspaceId) {
  try {
    const ids = recordRecentOpen(readRecentOpens(localStorage.getItem(RECENT_OPENS_KEY)), workspaceId);
    localStorage.setItem(RECENT_OPENS_KEY, JSON.stringify(ids));
  } catch { /* The recent list is a convenience; opening the PDF must not fail. */ }
}
function shareRecents() {
  if (!persistenceReady) return;
  let opened = [];
  try { opened = readRecentOpens(localStorage.getItem(RECENT_OPENS_KEY)); } catch { /* Storage blocked */ }
  publishRecents({ pdfs: recentPdfs(workspaces, opened), bookmarks: recentBookmarks(workspaces) });
}

function renderWorkspaceSidebar() {
  shareRecents();
  const active = activeWorkspace(workspaces);
  ui.activeWorkspaceLabel.textContent = workspaceDisplayName(active);
  ui.addPagesToolbar.hidden = !isLinkedOnlyWorkspace(active);
  ui.exportLinkedPdf.hidden = !isLinkedOnlyWorkspace(active) || !active?.linkedPages?.length;
  ui.exportLinkedPdf.disabled = linkedExportBusy;
  updateSavePdfButton();
  ui.emptyOpen.hidden = isLinkedOnlyWorkspace(active);
  ui.emptyAddPages.hidden = Boolean(active?.fileName || active?.mode === "pdf");
  if (isLinkedOnlyWorkspace(active)) {
    ui.emptyHeading.textContent = t("Sayfalarını ekle, okumaya başla.");
    ui.emptyDescription.textContent = t("Diğer çalışma alanlarındaki PDF'lerden sayfalar seç. Kaynak dosyalar korunur.");
    ui.emptyDropHint.hidden = true;
  } else {
    ui.emptyHeading.textContent = t("PDF dosyanı aç, okumaya başla.");
    ui.emptyDescription.textContent = t("Bir PDF açabilir veya diğer çalışma alanlarından sayfalar seçebilirsin.");
    ui.emptyDropHint.hidden = false;
  }
  const locked = active?.id === lockedWorkspaceId && Boolean(active.fileName);
  ui.unlockPdf.hidden = !locked;
  if (locked) {
    ui.emptyHeading.textContent = t("Bu PDF parola korumalı.");
    ui.emptyDescription.textContent = t("“{0}” ve yer imleri duruyor. Okumak için parolasını gir.", active.fileName);
  }
  const bagItems = workspacesInBag(workspaces);
  renderBagSelect(ui.sidebarBagSelect, activeWorkspaceBagId(workspaces));
  ui.workspaceCount.textContent = `${bagItems.length} / ${MAX_WORKSPACES}`;
  ui.createWorkspace.disabled = bagItems.length >= MAX_WORKSPACES;
  ui.createWorkspace.title = ui.createWorkspace.disabled ? t("En fazla {0} çalışma alanı oluşturulabilir", MAX_WORKSPACES) : t("Yeni çalışma alanı");
  updateThumbnailFilter();
  ui.workspaceList.replaceChildren();
  for (const item of bagItems) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "workspace-choice" + (item.id === workspaces.activeId ? " active" : "");
    button.setAttribute("aria-current", item.id === workspaces.activeId ? "true" : "false");
    const metadata = document.createElement("span");
    metadata.className = "workspace-meta";
    const title = document.createElement("strong");
    const content = item.fileName || (isLinkedOnlyWorkspace(item) ? t("Sayfa derlemesi") : "");
    title.textContent = `${workspaceDisplayName(item)} - ${content || t("PDF yok")}`;
    button.title = title.textContent; // The row cuts long file names.
    metadata.append(title);
    const extraPages = item.linkedPages?.length || 0;
    const details = [item.notes.length && t("{0} yer imi", item.notes.length), extraPages && t("{0} ek sayfa", extraPages)].filter(Boolean);
    if (content && details.length) {
      const caption = document.createElement("small");
      caption.textContent = details.join(", ");
      metadata.append(caption);
    }
    if (!content) {
      button.classList.add("is-empty");
      title.insertAdjacentHTML("afterbegin", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4 2.8 20h18.4zM12 10v4.5M12 17.2h.01"/></svg>');
    }
    button.append(metadata);
    button.addEventListener("click", () => changeWorkspace(item.id));
    const open = document.createElement("button");
    open.type = "button";
    open.className = "workspace-open";
    open.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>';
    open.title = isLinkedOnlyWorkspace(item)
      ? t("{0} için sayfa ekle", workspaceDisplayName(item))
      : t("{0} için PDF aç", workspaceDisplayName(item));
    open.setAttribute("aria-label", open.title);
    open.addEventListener("click", () => {
      if (isLinkedOnlyWorkspace(item)) {
        if (workspaces.activeId !== item.id) changeWorkspace(item.id);
        openAddLinkedPagesDialog();
      } else askToOpen(null, item.id);
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "workspace-delete";
    remove.textContent = "×";
    remove.title = t("{0} çalışma alanını sil", workspaceDisplayName(item));
    remove.setAttribute("aria-label", remove.title);
    remove.addEventListener("click", () => askDeleteWorkspace(item.id));
    const row = document.createElement("div");
    row.className = "workspace-row";
    row.append(button, open, remove);
    ui.workspaceList.append(row);
  }

}

function openSidebar() {
  hideSelectionMenu();
  ui.workspaceSidebar.inert = false;
  ui.workspaceSidebar.setAttribute("aria-hidden", "false");
  ui.workspaceSidebar.classList.add("is-open");
  ui.sidebarBackdrop.hidden = false;
  ui.menu.setAttribute("aria-expanded", "true");
  ui.closeSidebar.focus();
}

function closeSidebar() {
  ui.workspaceSidebar.classList.remove("is-open");
  ui.workspaceSidebar.setAttribute("aria-hidden", "true");
  ui.workspaceSidebar.inert = true;
  ui.sidebarBackdrop.hidden = true;
  ui.menu.setAttribute("aria-expanded", "false");
  ui.menu.focus({ preventScroll: true });
}

function changeWorkspace(id) {
  if (lastPageSaveTimer) {
    clearTimeout(lastPageSaveTimer);
    lastPageSaveTimer = 0;
    void persistWorkspaces().catch(() => {});
  }
  closeLibrary();
  if (id === workspaces.activeId) {
    closeSidebar();
    if (id === lockedWorkspaceId && ui.loading.hidden) void restoreWorkspacePdf(id);
    return;
  }
  cancelAllWork();
  workspaces = switchWorkspace(workspaces, id);
  persistWorkspaces();
  applyWorkspaceView();
  renderWorkspaceSidebar();
  closeSidebar();
  void restoreWorkspacePdf(id);
}

async function restoreWorkspacePdf(workspaceId) {
  if (workspaces.activeId !== workspaceId) return;
  const saved = activeWorkspace(workspaces);
  if (!saved) return;
  if (isLinkedOnlyWorkspace(saved)) {
    if (saved.linkedPages?.length) await openLinkedWorkspaceReader();
    return;
  }
  if (!saved.fileName) return;
  const generation = state.generation;
  setLoading(true, t("Çalışma alanının PDF'si geri yükleniyor…"));
  try {
    const file = workspaceFiles.get(workspaceId) || await loadWorkspacePdf(workspaceId);
    if (generation !== state.generation || workspaces.activeId !== workspaceId) return;
    if (!file || file.name.slice(0, 255) !== saved.fileName) {
      showToast(t("Kaydedilmiş PDF bulunamadı. Yer imleri korunuyor; PDF'yi yeniden açabilirsin."));
      return;
    }
    workspaceFiles.set(workspaceId, file);
    if (saved.linkedPages?.length) await openLinkedWorkspaceReader(file);
    else await openPDF(file, { persistFile: false });
    if (file.changedOnDisk) showToast(t("“{0}” diskte değişmiş ve yeni hâli açıldı. Vurgular metinlerinden kaymış olabilir.", file.name));
  } catch (error) {
    if (generation !== state.generation) return;
    if (error instanceof MissingLinkedPdfError) {
      // The bookmarks stay; the file can be found again where it was moved.
      showToast(error.message, locateLinkedPdf && (() => void relinkWorkspacePdf(workspaceId, error.linkId)), t("Yerini göster"));
    } else {
      console.warn("Workspace PDF restore failed:", error);
      showToast(t("PDF geri yüklenemedi. Tarayıcı depolaması engellenmiş veya temizlenmiş olabilir."));
    }
  } finally {
    if (generation === state.generation) setLoading(false);
  }
}

/** Point a linked PDF that was moved or renamed to its new place, then open it. */
async function relinkWorkspacePdf(workspaceId, linkId) {
  try {
    if (!await locateLinkedPdf(linkId)) return;
  } catch (error) {
    showToast(error?.message || String(error));
    return;
  }
  workspaceFiles.delete(workspaceId);
  if (workspaces.activeId === workspaceId) await restoreWorkspacePdf(workspaceId);
}

/** Reuse the normal page, thumbnail, zoom and annotation renderer for referenced pages. */
async function openLinkedWorkspaceReader(baseFile = null) {
  const workspace = activeWorkspace(workspaces);
  if (!workspace?.linkedPages?.length) return;
  if (!isLinkedOnlyWorkspace(workspace) && (!baseFile || !workspace.fileName)) return;
  const workspaceId = workspace.id;
  cancelAllWork();
  state.fit = workspace.view?.fit || DEFAULT_WORKSPACE_VIEW.fit;
  state.thumbnailMode = "pages";
  ui.pages.classList.toggle("fit-height", state.fit === "height");
  const generation = state.generation;
  setLoading(true, t("Seçilen PDF sayfaları açılıyor…"));
  let linkedDoc;
  try {
    linkedDoc = await openLinkedDocument({
      references: workspace.linkedPages,
      base: baseFile,
      workspaces: workspaces.items,
      loadFile: loadWorkspacePdf,
      pdfjs,
      loadPdf: (file, data) => loadPdf(pdfjs, file, data, askPdfPassword),
      isCancelled: () => generation !== state.generation || workspaces.activeId !== workspaceId,
    });
    if (generation !== state.generation || workspaces.activeId !== workspaceId) {
      await linkedDoc.destroy();
      return;
    }
    const first = await linkedDoc.getPage(1);
    if (generation !== state.generation || workspaces.activeId !== workspaceId) {
      await linkedDoc.destroy();
      return;
    }
    const rect = first.getViewport({ scale: 1 });
    state.loadingTask = linkedDoc;
    state.doc = linkedDoc;
    state.pageCount = linkedDoc.numPages;
    state.dimensions = new Array(state.pageCount);
    state.dimensions[0] = { width: rect.width, height: rect.height };
    state.fileSize = baseFile?.size || 0;
    ui.app.classList.add("has-document");
    ui.searchToggle.disabled = false;
    ui.empty.hidden = true;
    ui.pages.hidden = false;
    ui.fileLabel.textContent = baseFile
      ? t("{0} + {1} sayfa", workspace.fileName, workspace.linkedPages.length)
      : t("Sayfa derlemesi · {0} sayfa", linkedDoc.numPages);
    ui.fileLabel.title = t("W{0} · kaynak PDF'lerden seçilmiş sayfalar", workspaceId);
    ui.pdfInfoButton.disabled = true;
    const missingCount = linkedDoc.missing?.length || 0;
    ui.status.textContent = missingCount
      ? t("{0} sayfa · {1} kaynak sayfa eksik; Kitaplıktan bağlantıları denetle", linkedDoc.numPages, missingCount)
      : t("{0} sayfa · PDF'ler kaynak çalışma alanlarında", linkedDoc.numPages);
    if (missingCount) showToast(t("{0} kaynak sayfa bulunamadı. Eksik sayfalar işaretlendi; Kitaplık > Diğer > Kayıtları denetle ile yönetebilirsin.", missingCount));
    createPageElements();
    updateSettingsView();
    updateToolbar();
    renderWorkspaceSidebar();
    applyFit(state.fit === "custom" ? "width" : state.fit);
    initializeObservers();
    ui.viewer.scrollTop = 0;
    ui.viewer.scrollLeft = 0;
    restoreReadingPosition(workspaceId, generation);
  } catch (error) {
    if (linkedDoc && state.loadingTask !== linkedDoc) await linkedDoc.destroy();
    if (generation !== state.generation) return;
    console.warn("Linked page reader failed:", error);
    cancelAllWork();
    showToast(error?.message || t("Kaynak PDF sayfaları açılamadı."));
  } finally {
    if (generation === state.generation) setLoading(false);
  }
}

function dependencyWarning(workspaceId) {
  const links = dependentPageLinks(workspaces, workspaceId);
  if (!links.length) return "";
  const groups = groupDependentLinks(links);
  const detail = groups.map(group => t("W{0} ({1} sayfa)", group.workspaceId, group.pages.length)).join(", ");
  return t("DİKKAT: Bu PDF {0} çalışma alanında {1} sayfaya kaynaklık ediyor: {2}. Değiştirme/silme sonrasında kaynak bağlantıları geçersiz kalabilir. Bağlantılar ve yer imleri otomatik silinmez; Kitaplık > Diğer > Kayıtları denetle üzerinden yönetebilirsin.", groups.length, links.length, detail);
}

function askDeleteWorkspace(id) {
  const item = workspaces.items.find((entry) => entry.id === id);
  if (!item) return;
  pendingDeleteWorkspaceId = id;
  ui.deleteWorkspaceName.textContent = workspaceDisplayName(item);
  const warning = dependencyWarning(id);
  ui.deleteWorkspaceDependents.textContent = warning;
  ui.deleteWorkspaceDependents.hidden = !warning;
  if (ui.workspaceSidebar.classList.contains("is-open")) closeSidebar();
  ui.deleteWorkspaceDialog.showModal();
}

async function confirmDeleteWorkspace() {
  const id = pendingDeleteWorkspaceId;
  if (!Number.isSafeInteger(id)) return;
  ui.confirmDeleteWorkspace.disabled = true;
  ui.cancelDeleteWorkspace.disabled = true;
  ui.cancelDeleteWorkspaceTop.disabled = true;
  try {
    await waitForWorkspaceSaves();
    if (pendingDeleteWorkspaceId !== id) throw new Error(t("Silme hedefi değişti"));
    const wasActive = workspaces.activeId === id;
    const next = removeWorkspace(workspaces, id);
    const revision = await writeWorkspaceAndPdf(next, workspaceRevision, { remove: id });
    workspaceRevision = revision;
    persistedWorkspaces = next;
    workspaces = next;
    broadcastWorkspaceRevision();
    workspaceFiles.delete(id);
    if (wasActive) cancelAllWork();
    if (wasActive) applyWorkspaceView();
    renderWorkspaceSidebar();
    ui.deleteWorkspaceDialog.close();
    pendingDeleteWorkspaceId = null;
    if (wasActive) void restoreWorkspacePdf(workspaces.activeId);
    showToast(t("Çalışma alanının PDF'si ve yer imleri silindi."));
  } catch (error) {
    console.warn("Workspace delete failed:", error);
    showToast(t("Çalışma alanı silinemedi. Tarayıcı depolamasını kontrol edip tekrar dene."));
  } finally {
    ui.confirmDeleteWorkspace.disabled = false;
    ui.cancelDeleteWorkspace.disabled = false;
    ui.cancelDeleteWorkspaceTop.disabled = false;
  }
}

async function askToOpen(file = null, workspaceId = workspaces.activeId) {
  if (isAskDialogOpen()) return;
  const workspace = workspaces.items.find((item) => item.id === workspaceId);
  if (!workspace) return;
  if (isLinkedOnlyWorkspace(workspace)) {
    showToast(t("Bu çalışma alanı yalnızca başka PDF'lerden sayfa kabul ediyor."));
    return;
  }
  hideSelectionMenu();
  if (ui.workspaceSidebar.classList.contains("is-open")) closeSidebar();
  // Select the PDF first; only warn when the chosen file really differs.
  if (!file) {
    pickingWorkspaceId = workspaceId;
    ui.input.click();
    return;
  }
  if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
    showToast(t("Lütfen bir PDF dosyası seç."));
    return;
  }
  try {
    if (workspace.fileName) {
      const existing = await loadWorkspacePdf(workspaceId);
      if (existing && await samePdfContent(existing, file)) {
        showToast(t("Aynı PDF zaten kayıtlı. Yer imleri ve vurgular korundu."));
        if (workspaces.activeId === workspaceId && !state.doc) void restoreWorkspacePdf(workspaceId);
        return;
      }
    }
  } catch (error) {
    console.warn("PDF identity comparison failed:", error);
    showToast(t("PDF karşılaştırılamadı; önceki kayıtlar korundu. Yeniden dene."));
    return;
  }
  if (!workspaces.items.some(item => item.id === workspaceId) ||
      workspaces.items.find(item => item.id === workspaceId)?.fileName !== workspace.fileName) {
    showToast(t("Çalışma alanı değişti. PDF seçimini yeniden yap."));
    return;
  }
  // Nothing is lost in an empty workspace, so there is nothing to ask.
  if (!workspace.fileName && !workspace.notes.length) {
    void openPdfForWorkspace(file, workspaceId);
    return;
  }
  pendingDropFile = file;
  pendingOpenWorkspaceId = workspaceId;
  ui.replaceWorkspaceName.textContent = workspaceDisplayName(workspace);
  const hasPdf = Boolean(workspace.fileName);
  ui.replaceTitle.textContent = hasPdf ? t("Mevcut PDF değiştirilsin mi?") : t("Bu çalışma alanına PDF açılsın mı?");
  ui.replaceMessage.textContent = hasPdf
    ? (" " + t("çalışma alanında “{0}” adlı PDF bulunuyor. Farklı PDF başarıyla kaydedilirse eski PDF, yer imleri ve metin vurguları silinecek. Devam edilsin mi? Diğer çalışma alanları korunacak.", workspace.fileName))
    : (" " + t("çalışma alanına PDF kaydedildiğinde önceki yer imleri temizlenecek. Devam edilsin mi?"));
  ui.confirmReplace.textContent = hasPdf ? t("Evet, PDF'yi değiştir") : t("PDF'yi aç");
  const warning = hasPdf ? dependencyWarning(workspaceId) : "";
  ui.replaceWorkspaceDependents.textContent = warning;
  ui.replaceWorkspaceDependents.hidden = !warning;
  ui.replaceDialog.showModal();
}

/**
 * Open a PDF handed over by the operating system (Finder, "Open with").
 * Never replaces an existing PDF: jump to the workspace that already holds the
 * same document, otherwise use the first empty workspace or create one.
 */
async function openExternalPdf(file) {
  await persistenceInitialized;
  if (presentation) stopPresentation();
  if (backupBusy || bagMutationBusy || document.querySelector("dialog[open]")) {
    showToast(t("Önce açık işlemi tamamla, sonra “{0}” dosyasını yeniden aç.", file.name));
    return;
  }
  try {
    await waitForWorkspaceSaves();
    for (const record of await listWorkspacePdfs()) {
      if (record.size !== file.size || !workspaces.items.some(item => item.id === record.workspaceId && item.fileName)) continue;
      if (await samePdfContent(await loadWorkspacePdf(record.workspaceId), file)) {
        changeWorkspace(record.workspaceId);
        return;
      }
    }
    const place = workspaceForIncomingPdf(workspaces, t("Açılan PDF'ler"));
    if (!place) {
      showToast(t("Bütün çantalar dolu. “{0}” için bir çalışma alanını boşalt.", file.name));
      return;
    }
    if (place.state !== workspaces) {
      workspaces = place.state;
      persistWorkspaces();
      renderWorkspaceSidebar();
    }
    // Wait until it is stored, so the next file opened with it gets its own workspace.
    await openPdfForWorkspace(file, place.workspaceId);
  } catch (error) {
    console.warn("External PDF open failed:", error);
    showToast(t("PDF açılamadı: {0}", error?.message || error));
  }
}

/** Commit the debounced reading position too; used before the host quits. */
async function flushPendingSaves() {
  if (lastPageSaveTimer) {
    clearTimeout(lastPageSaveTimer);
    lastPageSaveTimer = 0;
    void persistWorkspaces().catch(() => {});
  }
  await waitForWorkspaceSaves();
}

/** Asked for protected files only. The answer is kept in memory, never stored. */
function askPdfPassword({ fileName, wrong }) {
  return askText({
    eyebrow: t("PAROLA KORUMALI PDF"), title: wrong ? t("Parola yanlış, yeniden dene") : t("PDF parolasını gir"),
    message: t("“{0}” parolayla korunuyor. Parola kaydedilmez, yalnızca bu oturumda hatırlanır.", fileName),
    confirmLabel: t("PDF'yi aç"), password: true, maxLength: 256,
  });
}

function openPdfForWorkspace(file, workspaceId) {
  if (!file || !workspaces.items.some((item) => item.id === workspaceId)) return;
  closeLibrary();
  if (isLinkedOnlyWorkspace(workspaces.items.find((item) => item.id === workspaceId))) {
    showToast(t("Bu çalışma alanına PDF eklenemez; yalnızca sayfa eklenebilir."));
    return;
  }
  if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
    showToast(t("Lütfen bir PDF dosyası seç."));
    return;
  }
  if (workspaces.activeId !== workspaceId) {
    cancelAllWork();
    workspaces = switchWorkspace(workspaces, workspaceId);
    persistWorkspaces();
    applyWorkspaceView();
    renderWorkspaceSidebar();
  }
  return openPDF(file, { replaceWorkspace: true });
}

// PDF text layers are rebuilt at every zoom level. Store selected glyph geometry as
// fractions of the page, so yellow highlights survive zoom, reload and workspace switches.
function highlightRectsFromRange(range, layer, surface) {
  if (!range || !layer || !surface) return [];
  const bounds = surface.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return [];
  const rects = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode()) && rects.length < MAX_HIGHLIGHT_RECTS) {
    if (!node.textContent || !range.intersectsNode(node)) continue;
    const fragment = document.createRange();
    fragment.selectNodeContents(node);
    if (range.startContainer === node) fragment.setStart(node, range.startOffset);
    if (range.endContainer === node) fragment.setEnd(node, range.endOffset);
    for (const rect of fragment.getClientRects()) {
      const left = Math.max(rect.left, bounds.left);
      const top = Math.max(rect.top, bounds.top);
      const right = Math.min(rect.right, bounds.right);
      const bottom = Math.min(rect.bottom, bounds.bottom);
      if (right - left < 0.5 || bottom - top < 0.5) continue;
      const normalized = [
        (left - bounds.left) / bounds.width,
        (top - bounds.top) / bounds.height,
        (right - left) / bounds.width,
        (bottom - top) / bounds.height,
      ];
      if (!rects.some((saved) => normalized.every((v, i) => Math.abs(v - saved[i]) < 0.0005))) {
        rects.push(normalized);
      }
      if (rects.length >= MAX_HIGHLIGHT_RECTS) break;
    }
  }
  return rects;
}

// Older saved selections only contain text. Locate their first exact match,
// ignoring PDF.js line breaks, for a best-effort highlight without changing data.
function findLegacyHighlightRects(layer, surface, text) {
  if (!layer || !text) return [];
  const fold = (value) => value.replace(/\s/gu, "").toLocaleLowerCase("tr");
  const needle = fold(text);
  if (!needle) return [];
  let flat = "";
  const positions = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const value = node.textContent || "";
    for (let offset = 0; offset < value.length; offset++) {
      if (/\s/u.test(value[offset])) continue;
      const normalized = value[offset].toLocaleLowerCase("tr");
      for (const character of normalized) {
        flat += character;
        positions.push({ node, offset });
      }
    }
  }
  const found = flat.indexOf(needle);
  if (found === -1 || !positions[found + needle.length - 1]) return [];
  const first = positions[found];
  const last = positions[found + needle.length - 1];
  const range = document.createRange();
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset + 1);
  return highlightRectsFromRange(range, layer, surface);
}

function refreshPageHighlights(index) {
  const surface = state.shells[index]?.querySelector(".page-surface");
  if (!surface) return;
  surface.querySelector(".page-highlight-layer")?.remove();
  state.highlightRegions.delete(index);
  const workspace = activeWorkspace(workspaces);
  const documentName = workspaceDocumentName(workspace);
  if (!state.doc || !documentName) return;
  surface.querySelector(".page-comment-layer")?.remove();
  const pageNotes = workspace.notes.filter((note) => note.fileName === documentName && note.page === index + 1);
  renderPageComments(surface, pageNotes);
  const notes = pageNotes.filter((note) => note.kind === "text");
  if (!notes.length) return;
  const layer = surface.querySelector(".textLayer");
  const highlights = document.createElement("div");
  highlights.className = "page-highlight-layer";
  highlights.setAttribute("aria-hidden", "true");
  const regions = [];
  for (const note of notes) {
    const rects = note.rects?.length
      ? note.rects : findLegacyHighlightRects(layer, surface, note.text);
    if (rects.length) regions.push({ noteId: note.id, rects });
    for (const [x, y, width, height] of rects) {
      const block = document.createElement("span");
      block.className = "page-highlight";
      block.style.left = `${x * 100}%`;
      block.style.top = `${y * 100}%`;
      block.style.width = `${width * 100}%`;
      block.style.height = `${height * 100}%`;
      highlights.append(block);
    }
  }
  if (regions.length) state.highlightRegions.set(index, regions);
  if (highlights.childElementCount) surface.append(highlights);
}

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
  const note = activeWorkspace(workspaces)?.notes.find((entry) => entry.id === noteId);
  if (!note || note.kind === "page") return;
  const answer = await askComment(note.kind === "comment" ? note.text : note.comment || "");
  if (answer === null) return;
  const next = setNoteComment(workspaces, noteId, answer);
  if (note.kind === "comment" && !answer.trim()) removeWithUndo(next, t("Yorum silindi."));
  else updateWorkspaces(next);
}

function newNoteId(prefix) {
  return typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : `${prefix}-${Date.now()}-${Math.random()}`;
}

/** Highlight the selected text and attach a comment to it. */
async function commentContextText() {
  const selection = contextSelection;
  hideSelectionMenu();
  if (!selection) return;
  const comment = (await askComment())?.trim();
  if (!comment) return;
  const next = saveSelectedText(workspaces, { ...selection, comment, id: newNoteId("note"), savedAt: Date.now() });
  if (next === workspaces) {
    showToast(t("Bir çalışma alanı en fazla {0} yer imi saklayabilir.", MAX_SAVED_TEXTS));
    return;
  }
  window.getSelection()?.removeAllRanges();
  updateWorkspaces(next);
}

/** A comment at the place of the page that was right-clicked. */
async function commentAtContextPoint() {
  const place = contextCommentPlace;
  hideSelectionMenu();
  if (!place || !state.doc) return;
  const text = (await askComment())?.trim();
  if (!text) return;
  const next = saveComment(workspaces, {
    id: newNoteId("comment"), page: place.page, point: place.point, text,
    fileName: workspaceDocumentName(activeWorkspace(workspaces)), savedAt: Date.now(),
  });
  if (next === workspaces) {
    showToast(t("Bir çalışma alanı en fazla {0} yer imi saklayabilir.", MAX_SAVED_TEXTS));
    return;
  }
  updateWorkspaces(next);
}

/** The PDF as it is, with its highlights and comments as annotations every reader shows. */
async function savePdfWithNotes() {
  const workspace = activeWorkspace(workspaces);
  if (!state.doc || !workspace?.fileName || savePdfBusy) return;
  savePdfBusy = true;
  ui.savePdfButton.disabled = true;
  try {
    const file = await loadWorkspacePdf(workspace.id);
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
  const workspace = activeWorkspace(workspaces);
  ui.savePdfButton.hidden = isLinkedOnlyWorkspace(workspace);
  ui.savePdfButton.disabled = savePdfBusy || ui.printButton.disabled || !workspace?.fileName
    || !hasAnnotations(workspace.notes, workspace.fileName);
  ui.savePdfButton.title = ui.savePdfButton.disabled && !savePdfBusy && workspace?.fileName
    ? t("Kaydedilecek vurgu veya yorum yok") : t("Vurgu ve yorumlarla PDF kaydet");
}

function refreshVisibleHighlights() {
  for (const [index, epoch] of state.rendered) {
    if (epoch === state.renderEpoch) refreshPageHighlights(index);
  }
}

/** Transient search marks are independent of persistent bookmark highlights. */
function refreshPageSearchHighlights(index) {
  const surface = state.shells[index]?.querySelector(".page-surface");
  if (!surface) return;
  surface.querySelector(".page-search-highlight-layer")?.remove();
  if (!state.doc || !state.searchTerm) return;
  const layer = surface.querySelector(".textLayer");
  if (!layer) return;
  const matches = textLayerSearchRects(layer, surface, state.searchTerm);
  if (!matches.length) return;

  const selected = state.searchResults[state.searchIndex];
  const selectedOrdinal = selected?.page === index + 1
    ? state.searchResults.slice(0, state.searchIndex).filter(match => match.page === selected.page).length
    : -1;
  const marks = document.createElement("div");
  marks.className = "page-search-highlight-layer";
  marks.setAttribute("aria-hidden", "true");
  for (const [ordinal, match] of matches.entries()) {
    for (const [x, y, width, height] of match.rects) {
      const block = document.createElement("span");
      block.className = "page-search-highlight" + (ordinal === selectedOrdinal ? " is-current" : "");
      block.style.left = `${x * 100}%`;
      block.style.top = `${y * 100}%`;
      block.style.width = `${width * 100}%`;
      block.style.height = `${height * 100}%`;
      marks.append(block);
    }
  }
  if (marks.childElementCount) surface.append(marks);
}

function refreshVisibleSearchHighlights() {
  for (const [index, epoch] of state.rendered) {
    if (epoch === state.renderEpoch) refreshPageSearchHighlights(index);
  }
}

function hideHighlightRemove() {
  ui.removeHighlight.hidden = true;
  hoveredHighlightNoteId = null;
}

function handleHighlightHover(event) {
  if (!state.doc || mousePan || event.pointerType === "touch") { hideHighlightRemove(); return; }
  if (ui.removeHighlight.contains(event.target)) return;
  if (!ui.removeHighlight.hidden) {
    const rect = ui.removeHighlight.getBoundingClientRect();
    if (event.clientX >= rect.left - 7 && event.clientX <= rect.right + 7
      && event.clientY >= rect.top - 7 && event.clientY <= rect.bottom + 7) return;
  }
  const shell = event.target instanceof Element ? event.target.closest(".page-shell") : null;
  const index = shell ? Number(shell.dataset.index) : -1;
  const surface = shell?.querySelector(".page-surface");
  const bounds = surface?.getBoundingClientRect();
  const regions = state.highlightRegions.get(index) || [];
  if (!bounds || !regions.length) { hideHighlightRemove(); return; }
  for (let i = regions.length - 1; i >= 0; i--) {
    const region = regions[i];
    for (const [x, y, width, height] of region.rects) {
      const left = bounds.left + x * bounds.width;
      const top = bounds.top + y * bounds.height;
      const right = left + width * bounds.width;
      const bottom = top + height * bounds.height;
      if (event.clientX < left - 2 || event.clientX > right + 2
        || event.clientY < top - 2 || event.clientY > bottom + 2) continue;
      hoveredHighlightNoteId = region.noteId;
      const viewer = ui.viewer.getBoundingClientRect();
      ui.removeHighlight.style.left = `${Math.max(viewer.left + 5, Math.min(right - 9, viewer.right - 32))}px`;
      ui.removeHighlight.style.top = `${Math.max(viewer.top + 5, Math.min(top - 12, viewer.bottom - 32))}px`;
      ui.removeHighlight.hidden = false;
      return;
    }
  }
  hideHighlightRemove();
}

/** Space that Android's handles take below selected text, in CSS pixels. */
const SELECTION_HANDLE_HEIGHT = 30;

function selectedPdfText() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!ui.pages.contains(range.commonAncestorContainer)) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const start = range.startContainer;
  const element = start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement;
  const pageElement = element?.closest(".page-shell");
  if (!pageElement) return null;
  const surface = pageElement.querySelector(".page-surface");
  return {
    text,
    page: Number(pageElement.dataset.index) + 1,
    fileName: workspaceDocumentName(activeWorkspace(workspaces)),
    rects: highlightRectsFromRange(range, surface?.querySelector(".textLayer"), surface),
  };
}

function hideSelectionMenu() {
  ui.selectionMenu.hidden = true;
  contextSelection = null;
  contextPageBookmark = null;
  contextCommentPlace = null;
}

function showSelectionMenu(mode, clientX, clientY) {
  const pageMode = mode === "page";
  const bookmarkView = pageMode && state.thumbnailMode === "bookmarks";
  ui.copySelection.hidden = pageMode;
  ui.saveSelection.hidden = pageMode;
  ui.bookmarkPage.hidden = !pageMode || bookmarkView;
  ui.commentSelection.hidden = pageMode;
  ui.commentPage.hidden = !pageMode || !contextCommentPlace;
  ui.removeBookmarkedPage.hidden = !bookmarkView;
  ui.moveBookmarkPrevious.hidden = !bookmarkView;
  ui.moveBookmarkNext.hidden = !bookmarkView;
  if (bookmarkView) {
    const workspace = activeWorkspace(workspaces);
    const order = orderedBookmarkedPageNumbers(workspace, workspaceDocumentName(workspace), state.pageCount);
    const at = order.indexOf(contextPageBookmark);
    ui.moveBookmarkPrevious.disabled = at <= 0;
    ui.moveBookmarkNext.disabled = at < 0 || at >= order.length - 1;
    const vertical = state.thumbPosition === "left";
    ui.moveBookmarkPrevious.textContent = vertical ? t("↑ Yukarı taşı") : t("← Sola taşı");
    ui.moveBookmarkNext.textContent = vertical ? t("↓ Aşağı taşı") : t("Sağa taşı →");
  }
  ui.selectionMenu.setAttribute("aria-label", pageMode ? t("Sayfa yer imi işlemleri") : t("Seçili metin işlemleri"));
  ui.selectionMenu.hidden = false;
  const width = ui.selectionMenu.offsetWidth;
  const height = ui.selectionMenu.offsetHeight;
  ui.selectionMenu.style.left = `${Math.max(8, Math.min(clientX, window.innerWidth - width - 8))}px`;
  ui.selectionMenu.style.top = `${Math.max(8, Math.min(clientY, window.innerHeight - height - 8))}px`;
}

function openPageContextMenu(page, clientX, clientY, point = null) {
  if (!state.doc || !Number.isSafeInteger(page) || page < 1 || page > state.pageCount) return;
  contextSelection = null;
  contextPageBookmark = page;
  contextCommentPlace = point ? { page, point } : null;
  ui.bookmarkPage.textContent = findPageBookmark(page) ? t("Sayfa yer imini kaldır") : t("Sayfayı yer imlerine ekle");
  showSelectionMenu("page", clientX, clientY);
}

function findPageBookmark(page) {
  const workspace = activeWorkspace(workspaces);
  return workspace.notes.find((note) =>
    note.kind === "page" && note.fileName === workspaceDocumentName(workspace) && note.page === page);
}

function togglePageBookmark() {
  const page = contextPageBookmark;
  hideSelectionMenu();
  if (!state.doc || !Number.isSafeInteger(page) || page < 1 || page > state.pageCount) return;
  const existing = findPageBookmark(page);
  if (existing) {
    removeWithUndo(removeSelectedText(workspaces, existing.id), t("Sayfa {0} yer imi kaldırıldı.", page));
    return;
  }
  const current = workspaces;
  const next = savePageBookmark(current, {
    id: typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : `page-${Date.now()}-${Math.random()}`,
    page, fileName: workspaceDocumentName(activeWorkspace(workspaces)), savedAt: Date.now(),
  });
  if (next === current) {
    showToast(t("Bir çalışma alanı en fazla {0} yer imi saklayabilir.", MAX_SAVED_TEXTS));
    return;
  }
  updateWorkspaces(next);
  showToast(t("Sayfa {0} yer imlerine eklendi.", page));
}

function removeBookmarkedPageFromWorkspace(page) {
  const workspace = activeWorkspace(workspaces);
  const next = removePageBookmarks(workspaces, workspaceDocumentName(workspace), page);
  hideSelectionMenu();
  if (next === workspaces) return;
  removeWithUndo(next, t("Sayfa {0} ve üzerindeki metin yer imleri kaldırıldı.", page));
}

function moveContextBookmark(direction) {
  const page = contextPageBookmark;
  hideSelectionMenu();
  if (!state.doc || !Number.isSafeInteger(page)) return;
  const workspace = activeWorkspace(workspaces);
  updateWorkspaces(moveBookmarkedPage(workspaces, workspaceDocumentName(workspace), state.pageCount, page, direction));
}

async function copyText(value) {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
    await navigator.clipboard.writeText(value);
    showToast(t("Metin kopyalandı."));
  } catch {
    const area = document.createElement("textarea");
    area.value = value;
    area.style.cssText = "position:fixed;opacity:0;top:0;left:0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    showToast(copied ? t("Metin kopyalandı.") : t("Kopyalama başarısız. Ctrl/Cmd+C kullanabilirsin."));
  }
}

function saveContextText() {
  if (!contextSelection) return;
  const current = workspaces;
  const next = saveSelectedText(current, {
    ...contextSelection,
    id: typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : `note-${Date.now()}-${Math.random()}`,
    savedAt: Date.now(),
  });
  hideSelectionMenu();
  if (next !== current) window.getSelection()?.removeAllRanges();
  if (next === current) {
    showToast(t("Bir çalışma alanı en fazla {0} yer imi saklayabilir.", MAX_SAVED_TEXTS));
    return;
  }
  updateWorkspaces(next);
  showToast(t("Seçilen metin çalışma alanına kaydedildi."));
}

function applyWorkspaceView() {
  const view = activeWorkspace(workspaces)?.view || DEFAULT_WORKSPACE_VIEW;
  state.fit = view.fit;
  state.orientation = view.orientation;
  state.thumbPosition = view.thumbPosition;
  // On a phone they would take a third of the page, so they only open on request.
  state.thumbsVisible = view.thumbsVisible && !smallScreen();
  state.scale = 1;
  ui.pages.classList.toggle("fit-height", view.fit === "height");
  updateSettingsView();
  updateToolbar();
}

function persistWorkspaceView(fit = null) {
  const current = activeWorkspace(workspaces);
  if (!current) return;
  const previous = current.view || DEFAULT_WORKSPACE_VIEW;
  const next = {
    fit: fit || previous.fit,
    orientation: state.orientation,
    thumbPosition: state.thumbPosition,
    thumbsVisible: smallScreen() ? previous.thumbsVisible : state.thumbsVisible,
  };
  if (Object.keys(next).every((key) => next[key] === previous[key])) return;
  workspaces = setWorkspaceView(workspaces, next);
  persistWorkspaces();
}

function showToast(message, undo = null, label = t("Geri al")) {
  clearTimeout(state.toastTimer);
  ui.toast.textContent = message;
  if (undo) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => { ui.toast.hidden = true; undo(); });
    ui.toast.append(button);
  }
  ui.toast.hidden = false;
  state.toastTimer = setTimeout(() => { ui.toast.hidden = true; }, undo ? 9000 : 4500);
}

function formatPdfFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return t("Bilinmiyor");
  const size = bytes >= 1024 * 1024 ? bytes / (1024 * 1024) : bytes / 1024;
  const unit = bytes >= 1024 * 1024 ? "MB" : "KB";
  return t("{0} {1} ({2} bayt)", new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(size), unit, new Intl.NumberFormat(locale).format(bytes));
}

function pdfMetadataValue(value) {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

function formatPdfMetadataDate(value) {
  const text = pdfMetadataValue(value);
  const parts = /^D:(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(.*)$/.exec(text);
  if (!parts) return text;
  const zone = parts[7].replace(/'/g, "");
  const zoneLabel = zone === "Z" ? " UTC"
    : /^[+-]\d{4}$/.test(zone) ? ` UTC${zone.slice(0, 3)}:${zone.slice(3)}` : "";
  return `${parts[3]}.${parts[2]}.${parts[1]} ${parts[4]}:${parts[5]}:${parts[6]}${zoneLabel}`;
}

function renderPdfInfoDetails(entries) {
  const fragment = document.createDocumentFragment();
  for (const [label, rawValue] of entries) {
    const value = pdfMetadataValue(rawValue);
    if (!value) continue;
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = label;
    detail.textContent = value; // PDF-provided strings must never become HTML.
    fragment.append(term, detail);
  }
  ui.pdfInfoDetails.replaceChildren(fragment);
}

async function showPdfInfo() {
  const doc = state.doc;
  if (!doc) return;
  const generation = state.generation;
  const workspace = activeWorkspace(workspaces);
  const basic = [
    [t("Sayfa sayısı"), new Intl.NumberFormat(locale).format(state.pageCount)],
    // A workspace made only of linked pages has no file of its own.
    [t("Dosya boyutu"), state.fileSize ? formatPdfFileSize(state.fileSize) : ""],
  ];
  ui.pdfInfoFileName.textContent = workspace.fileName;
  renderPdfInfoDetails([...basic, [t("Metadata"), t("Okunuyor…")]]);
  ui.pdfInfoDialog.showModal();
  try {
    const result = await doc.getMetadata();
    if (doc !== state.doc || generation !== state.generation || !ui.pdfInfoDialog.open) return;
    const info = result?.info || {};
    const metadata = result?.metadata;
    const xmp = (key) => {
      const value = metadata?.get?.(key);
      return pdfMetadataValue(value);
    };
    const fields = [
      [t("PDF sürümü"), info.PDFFormatVersion],
      [t("Başlık"), info.Title || xmp("dc:title")],
      [t("Yazar"), info.Author || xmp("dc:creator")],
      [t("Konu"), info.Subject || xmp("dc:description")],
      [t("Anahtar kelimeler"), info.Keywords],
      [t("Oluşturan uygulama"), info.Creator],
      [t("PDF üreticisi"), info.Producer],
      [t("Oluşturulma tarihi"), formatPdfMetadataDate(info.CreationDate)],
      [t("Değiştirilme tarihi"), formatPdfMetadataDate(info.ModDate)],
    ].filter(([, value]) => pdfMetadataValue(value));
    renderPdfInfoDetails([...basic, ...(fields.length ? fields : [[t("Ek metadata"), t("Bu PDF dosyasında belirtilmemiş.")]])]);
  } catch (error) {
    if (doc !== state.doc || generation !== state.generation || !ui.pdfInfoDialog.open) return;
    console.warn("PDF metadata read failed:", error);
    renderPdfInfoDetails([...basic, [t("Metadata"), t("Okunamadı.")]]);
  }
}

function setLoading(busy, label = t("PDF açılıyor…")) {
  ui.loading.hidden = !busy;
  ui.loadingText.textContent = label;
  ui.presentationButton.disabled = busy || !state.doc || !state.pageCount;
  ui.printButton.disabled = ui.presentationButton.disabled;
  updateSavePdfButton();
}

function getDimensions(index) {
  return state.dimensions[index] || state.dimensions[0] || { width: 595, height: 842 };
}

function setPageSize(index) {
  const shell = state.shells[index];
  if (!shell) return;
  const { width, height } = getDimensions(index);
  shell.style.width = `${Math.ceil(width * state.scale) + 2}px`;
  shell.style.height = `${Math.ceil(height * state.scale) + 2}px`;
}

function usingVirtualPages() {
  // Bookmark-only view and horizontal mode retain existing ordering/scroll semantics.
  return state.pageCount >= VIRTUAL_PAGE_THRESHOLD
    && state.virtualPageOrder.length >= VIRTUAL_PAGE_THRESHOLD;
}

/** Two pages side by side: page 1 and 2 share a row, 3 and 4 the next one. */
function pagesPerRow() {
  return state.orientation === "spread" ? 2 : 1;
}

function rowOf(page) {
  return Math.floor(state.virtualPageOrder.indexOf(page) / pagesPerRow());
}

function rowGap() {
  return parseFloat(getComputedStyle(ui.pages)[state.orientation === "horizontal" ? "columnGap" : "rowGap"]) || 0;
}

function updateVirtualOffsets() {
  if (!usingVirtualPages()) { state.virtualOffsets = null; return; }
  const axis = state.orientation === "horizontal" ? "width" : "height";
  const fallback = getDimensions(0)[axis];
  const sizes = state.virtualPageOrder.map(page => state.dimensions[page - 1]?.[axis] || fallback);
  const step = pagesPerRow();
  const rows = step === 1 ? sizes : Array.from({ length: Math.ceil(sizes.length / step) },
    (_, row) => Math.max(...sizes.slice(row * step, (row + 1) * step)));
  state.virtualOffsets = pageOffsets(rows, state.scale, rowGap());
}

function scrollToVirtualPage(ordinal) {
  const horizontal = state.orientation === "horizontal";
  const padding = parseFloat(getComputedStyle(ui.pages)[horizontal ? "paddingLeft" : "paddingTop"]) || 0;
  ui.viewer[horizontal ? "scrollLeft" : "scrollTop"] = padding + state.virtualOffsets[Math.floor(ordinal / pagesPerRow())];
  mountVirtualPages(ordinal);
}

function unmountVirtualPage(index) {
  const shell = state.shells[index];
  if (!shell) return;
  state.observer?.unobserve(shell);
  state.visible.delete(index);
  state.pending.delete(index);
  state.renderTasks.get(index)?.cancel();
  state.textLayers.get(index)?.cancel();
  state.textLayers.delete(index);
  state.highlightRegions.delete(index);
  shell.querySelector(".page-surface")?.replaceChildren();
  state.rendered.delete(index);
  if (usingVirtualPages()) state.shells[index] = null;
}

function mountVirtualPages(focusIndex = null) {
  if (!usingVirtualPages()) return;
  if (!state.virtualOffsets) updateVirtualOffsets();
  const offsets = state.virtualOffsets;
  const horizontal = state.orientation === "horizontal";
  const padding = parseFloat(getComputedStyle(ui.pages)[horizontal ? "paddingLeft" : "paddingTop"]) || 0;
  const scroll = horizontal ? ui.viewer.scrollLeft : ui.viewer.scrollTop;
  const viewport = horizontal ? ui.viewer.clientWidth : ui.viewer.clientHeight;
  const viewStart = Math.max(0, focusIndex === null ? scroll - padding : offsets[Math.floor(focusIndex / pagesPerRow())]);
  const rows = pageWindow(offsets, viewStart, viewport, 1300);
  const total = state.virtualPageOrder.length;
  const range = { start: rows.start * pagesPerRow(), end: Math.min(total, rows.end * pagesPerRow()) };
  const old = state.virtualRange;
  if (old?.start === range.start && old?.end === range.end) return;
  // When switching from an unwindowed layout, also release all former shells.
  if (!old) {
    for (let index = 0; index < state.shells.length; index++) {
      if (state.shells[index]?.isConnected) unmountVirtualPage(index);
    }
  } else {
    for (let index = old.start; index < old.end; index++) {
      if (index < range.start || index >= range.end) {
        unmountVirtualPage(state.virtualPageOrder[index] - 1);
      }
    }
  }
  const spacers = pageSpacerHeights(offsets, rows.start, rows.end, rowGap());
  const elements = [];
  if (range.start) {
    const top = document.createElement("div");
    top.className = "virtual-page-spacer";
    top.style[horizontal ? "width" : "height"] = spacers.before + "px";
    top.setAttribute("aria-hidden", "true");
    elements.push(top);
  }
  for (let index = range.start; index < range.end; index++) {
    const physicalIndex = state.virtualPageOrder[index] - 1;
    if (!state.shells[physicalIndex]) state.shells[physicalIndex] = makePageShell(physicalIndex);
    elements.push(state.shells[physicalIndex]);
  }
  if (range.end < total) {
    const bottom = document.createElement("div");
    bottom.className = "virtual-page-spacer";
    bottom.style[horizontal ? "width" : "height"] = spacers.after + "px";
    bottom.setAttribute("aria-hidden", "true");
    elements.push(bottom);
  }
  ui.pages.replaceChildren(...elements, ui.bookmarkPagesEmpty);
  state.virtualRange = { start: range.start, end: range.end };
  for (let index = range.start; index < range.end; index++) {
    state.observer?.observe(state.shells[state.virtualPageOrder[index] - 1]);
  }
}

function visiblePageNumbers() {
  if (!state.doc) return [];
  if (state.thumbnailMode === "bookmarks") {
    const workspace = activeWorkspace(workspaces);
    return orderedBookmarkedPageNumbers(workspace, workspaceDocumentName(workspace), state.pageCount);
  }
  return Array.from({ length: state.pageCount }, (_, index) => index + 1);
}

function pageInActiveView(page) {
  const pages = visiblePageNumbers();
  if (!pages.length) return null;
  const requested = clampPage(page, state.pageCount);
  if (pages.includes(requested)) return requested;
  return pages.reduce((nearest, candidate) =>
    Math.abs(candidate - requested) < Math.abs(nearest - requested) ? candidate : nearest, pages[0]);
}

function stepVisiblePage(direction) {
  const pages = visiblePageNumbers();
  const index = pages.indexOf(state.current);
  if (index < 0) return pages[0] ?? null;
  const step = pagesPerRow();
  const next = (Math.floor(index / step) + direction) * step;
  return pages[next >= 0 && next < pages.length ? next : index] ?? null;
}

function updateThumbnailFilter(resetScroll = false) {
  const workspace = activeWorkspace(workspaces);
  const ordered = orderedBookmarkedPageNumbers(workspace, workspaceDocumentName(workspace), state.doc ? state.pageCount : 0);
  const bookmarked = new Set(ordered);
  const onlyBookmarks = state.thumbnailMode === "bookmarks";
  const reorderPages = !onlyBookmarks && isLinkedOnlyWorkspace(workspace) && Boolean(state.doc);
  ui.app.classList.toggle("bookmark-mode", onlyBookmarks);
  ui.app.classList.toggle("linked-reorder-mode", reorderPages);
  ui.thumbPages.classList.toggle("active", !onlyBookmarks);
  ui.thumbPages.setAttribute("aria-pressed", String(!onlyBookmarks));
  ui.thumbBookmarks.classList.toggle("active", onlyBookmarks);
  ui.thumbBookmarks.setAttribute("aria-pressed", String(onlyBookmarks));
  ui.thumbPagesCount.textContent = String(state.pageCount);
  ui.thumbBookmarksCount.textContent = String(bookmarked.size);
  // Keep logical page order separate from mounted thumbnail nodes.
  const visiblePages = onlyBookmarks
    ? ordered : Array.from({ length: state.pageCount }, (_, index) => index + 1);
  const virtual = visiblePages.length >= THUMBNAIL_VIRTUAL_THRESHOLD;
  const orderChanged = virtual !== state.thumbVirtual
    || visiblePages.length !== state.thumbOrder.length
    || visiblePages.some((page, index) => state.thumbOrder[index] !== page);
  if (orderChanged) clearThumbnailEntries();
  state.thumbVirtual = virtual;
  state.thumbOrder = visiblePages;
  state.thumbBookmarks = bookmarked;
  ui.thumbList.classList.toggle("virtual-thumbnails", virtual);
  ui.thumbList.classList.toggle("virtual-bottom", virtual && state.thumbPosition === "bottom");
  if (resetScroll) {
    ui.thumbList.scrollTop = 0;
    ui.thumbList.scrollLeft = 0;
  }
  if (virtual) {
    mountVirtualThumbnails(orderChanged);
  } else {
    const fragment = document.createDocumentFragment();
    for (const page of visiblePages) {
      const index = page - 1;
      const entry = ensureThumbnailEntry(index);
      updateThumbnailEntry(index);
      state.thumbMounted.add(index);
      fragment.append(entry);
    }
    ui.thumbList.replaceChildren(fragment, ui.thumbEmpty);
    for (const index of state.thumbMounted) if (!visiblePages.includes(index + 1)) releaseThumbnailEntry(index);
    for (const index of state.thumbMounted) state.thumbObserver?.observe(state.thumbs[index]);
  }
  for (const index of state.thumbMounted) updateThumbnailEntry(index);
  ui.thumbEmpty.hidden = !onlyBookmarks || ordered.length > 0 || !state.doc;
  ui.bookmarkPagesEmpty.hidden = !onlyBookmarks || ordered.length > 0 || !state.doc;
  ui.pages.classList.toggle("bookmarks-empty", onlyBookmarks && visiblePages.length === 0 && Boolean(state.doc));

  const viewOrderChanged = visiblePages.length !== state.virtualPageOrder.length
    || visiblePages.some((page, index) => page !== state.virtualPageOrder[index]);
  if (viewOrderChanged) { state.virtualRange = null; state.virtualOffsets = null; }
  state.virtualPageOrder = visiblePages;
  const pageVirtual = usingVirtualPages();
  ui.pages.classList.toggle("virtual-pages", pageVirtual);
  if (pageVirtual) {
    if (!state.virtualOffsets) updateVirtualOffsets();
    mountVirtualPages();
  }
  const currentOrder = pageVirtual ? [] : [...ui.pages.children].filter((element) =>
    element !== ui.bookmarkPagesEmpty && !element.classList.contains("virtual-page-spacer"));
  const nextOrder = pageVirtual ? [] : visiblePages.map((page) => {
    const index = page - 1;
    if (!state.shells[index]) state.shells[index] = makePageShell(index);
    return state.shells[index];
  });
  const pageOrderChanged = !pageVirtual && (state.virtualRange !== null
    || currentOrder.length !== nextOrder.length
    || nextOrder.some((shell, index) => currentOrder[index] !== shell));
  if (pageOrderChanged) {
    state.virtualRange = null;
    state.virtualOffsets = null;
    for (const shell of state.shells) {
      if (shell) state.observer?.unobserve(shell);
    }
    state.visible.clear();
    state.pending.clear();
    const pageFragment = document.createDocumentFragment();
    for (const shell of nextOrder) pageFragment.append(shell);
    ui.pages.replaceChildren(pageFragment, ui.bookmarkPagesEmpty);
    for (const shell of nextOrder) state.observer?.observe(shell);
  }
  const previousPage = state.current;
  if (visiblePages.length && !visiblePages.includes(previousPage)) {
    state.shells[previousPage - 1]?.classList.remove("current-page");
    state.current = visiblePages[0];
    state.shells[state.current - 1]?.classList.add("current-page");
  }
  for (let index = 0; index < state.thumbs.length; index++) {
    state.thumbs[index]?.classList.toggle("active", index + 1 === state.current);
  }
  updateToolbar();
  if (resetScroll) {
    ui.thumbList.scrollTop = 0;
    ui.thumbList.scrollLeft = 0;
  }
  if (pageOrderChanged && visiblePages.length && state.doc) {
    const generation = state.generation;
    requestAnimationFrame(() => {
      if (generation === state.generation && state.shells[state.current - 1]?.isConnected) {
        goToPage(state.current, false);
      }
    });
  }
}

function setThumbnailMode(mode) {
  if (!["pages", "bookmarks"].includes(mode) || state.thumbnailMode === mode) return;
  state.thumbnailMode = mode;
  hideSelectionMenu();
  clearBookmarkDrag();
  touchBookmarkDrag = null;
  updateThumbnailFilter(true);
}

function updateSettingsView() {
  ui.app.classList.toggle("thumbs-left", state.thumbPosition === "left");
  ui.app.classList.toggle("thumbs-bottom", state.thumbPosition === "bottom");
  ui.app.classList.toggle("thumbs-hidden", !state.thumbsVisible);
  ui.pages.classList.toggle("vertical", state.orientation === "vertical");
  ui.pages.classList.toggle("horizontal", state.orientation === "horizontal");
  ui.app.classList.toggle("flow-horizontal", state.orientation === "horizontal");
  ui.pages.classList.toggle("spread", state.orientation === "spread");
  ui.app.classList.toggle("flow-spread", state.orientation === "spread");
  const directionLabel = { vertical: t("Dikey akış"), horizontal: t("Yatay akış"), spread: t("İki sayfa yan yana") }[state.orientation];
  ui.direction.title = t("Akış yönü: {0}", directionLabel);
  ui.direction.setAttribute("aria-label", ui.direction.title);
  for (const option of ui.directionOptions) {
    option.setAttribute("aria-pressed", String(option.dataset.orientation === state.orientation));
  }
  const position = !state.thumbsVisible ? "hidden" : state.thumbPosition;
  const positionLabel = { left: t("Sidebar solda"), bottom: t("Sidebar aşağıda"), hidden: t("Sidebar gizli") }[position];
  ui.thumbnails.title = t("Küçük resimler: {0}", positionLabel);
  ui.thumbnails.setAttribute("aria-label", ui.thumbnails.title);
  for (const option of ui.thumbnailOptions) {
    option.setAttribute("aria-pressed", String(option.dataset.thumbs === position));
  }
}

function syncPageFieldWidth() {
  ui.pageInput.style.width = `${Math.max(2, ui.pageInput.value.length + 0.8)}ch`;
}

let pageInputEdited = false;
function updateToolbar() {
  const hasDoc = Boolean(state.doc);
  ui.presentationButton.disabled = !hasDoc || !ui.loading.hidden || !state.pageCount;
  ui.printButton.disabled = ui.presentationButton.disabled;
  updateSavePdfButton();
  [ui.prev, ui.next, ui.pageInput, ui.zoomOut, ui.zoomIn, ui.zoomRange, ui.zoomInput].forEach((button) => { button.disabled = !hasDoc; });
  const shownPages = visiblePageNumbers();
  const shownIndex = shownPages.indexOf(state.current);
  ui.prev.disabled = !hasDoc || shownIndex < pagesPerRow();
  ui.next.disabled = !hasDoc || shownIndex < 0
    || Math.floor(shownIndex / pagesPerRow()) === Math.floor((shownPages.length - 1) / pagesPerRow());
  ui.pageInput.disabled = !hasDoc || shownIndex < 0;
  ui.zoomIn.disabled = !hasDoc || state.scale >= MAX_SCALE;
  ui.zoomOut.disabled = !hasDoc || state.scale <= MIN_SCALE;
  // A page number being typed stays, even when a page is drawn meanwhile.
  if (!pageInputEdited) ui.pageInput.value = shownIndex < 0 ? "" : String(state.current);
  ui.pageInput.placeholder = shownIndex < 0 ? "—" : "";
  ui.pageInput.max = String(Math.max(1, state.pageCount));
  syncPageFieldWidth();
  ui.pageTotal.textContent = hasDoc ? String(state.pageCount) : "—";
  ui.zoomInput.value = String(Math.round(state.scale * 100));
  ui.customZoom.classList.toggle("is-selected", hasDoc && state.fit === "custom");
  ui.zoomRange.value = String(Math.round(state.scale * 100));
  const fitLabels = { width: t("Genişliğe sığdır"), height: t("Yüksekliğe sığdır"), page: t("Tamamını sığdır"), custom: t("Özel yakınlaştırma") };
  ui.fitTrigger.title = t("Sığdırma: {0}", fitLabels[state.fit] || fitLabels.custom);
  ui.fitTrigger.setAttribute("aria-label", ui.fitTrigger.title);
  ui.app.classList.toggle("fit-width", state.fit === "width");
  ui.app.classList.toggle("fit-height-mode", state.fit === "height");
  ui.app.classList.toggle("fit-page", state.fit === "page");
  ui.app.classList.toggle("fit-custom", state.fit === "custom");
  for (const button of ui.fitButtons) {
    button.setAttribute("aria-pressed", String(hasDoc && state.fit === button.dataset.fit));
  }
}

function scheduleLastPageSave(page) {
  if (!persistenceReady || persistenceFailed || staleExternalRevision || bagMutationBusy) return;
  const next = setWorkspaceLastPage(workspaces, page);
  if (next === workspaces) return;
  workspaces = next;
  clearTimeout(lastPageSaveTimer);
  lastPageSaveTimer = setTimeout(() => {
    lastPageSaveTimer = 0;
    void persistWorkspaces().catch(() => {});
  }, 700);
}

function restoreReadingPosition(workspaceId, generation) {
  const workspace = activeWorkspace(workspaces);
  if (workspace?.id !== workspaceId) return;
  const desired = Math.max(1, Math.min(state.pageCount, workspace.lastPage || 1));
  requestAnimationFrame(() => {
    if (generation !== state.generation || workspaces.activeId !== workspaceId || !state.doc) return;
    // Thumbnail filtering is not persisted per workspace. Always restore a
    // physical page in the full-page view before applying the reading position.
    if (state.thumbnailMode !== "pages") setThumbnailMode("pages");
    if (desired !== 1) {
      goToPage(desired, false);
      state.programmaticScrollUntil = performance.now() + 1400;
    }
  });
}

function setCurrentPage(index, scrollThumbnail = true) {
  if (!state.doc) return;
  const page = clampPage(index + 1, state.pageCount);
  if (state.thumbnailMode === "bookmarks" && !visiblePageNumbers().includes(page)) return;
  if (page === state.current) return;
  const previous = state.thumbs[state.current - 1];
  if (previous) previous.classList.remove("active");
  state.shells[state.current - 1]?.classList.remove("current-page");
  state.current = page;
  state.shells[page - 1]?.classList.add("current-page");
  const thumb = state.thumbs[page - 1];
  if (thumb) thumb.classList.add("active");
  if (scrollThumbnail && state.thumbsVisible) {
    if (state.thumbVirtual) scrollThumbnailToPage(page);
    else if (thumb?.isConnected) thumb.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  updateToolbar();
  scheduleLastPageSave(page);
}

function goToPage(page, smooth = true) {
  if (!state.doc) return;
  const visiblePage = pageInActiveView(page);
  if (visiblePage === null) return;
  const index = visiblePage - 1;
  state.programmaticScrollUntil = performance.now() + (smooth ? 800 : 450);
  setCurrentPage(index);
  if (state.fit !== "custom") applyFit(state.fit);
  if (usingVirtualPages() && !state.shells[index]?.isConnected) {
    if (!state.virtualOffsets) updateVirtualOffsets();
    const ordinal = state.virtualPageOrder.indexOf(index + 1);
    if (ordinal < 0) return;
    scrollToVirtualPage(ordinal);
    smooth = false; // Long virtual jumps cannot animate through unmounted pages.
  }
  state.shells[index]?.scrollIntoView({
    behavior: smooth ? "smooth" : "auto",
    block: state.orientation === "horizontal" ? "nearest" : "start",
    inline: state.orientation === "horizontal" ? "start" : "nearest",
  });
  ui.viewer.focus({ preventScroll: true });
}

function captureViewportAnchor() {
  if (!state.doc) return null;
  const shell = state.shells[state.current - 1];
  if (!shell) return null;
  const area = ui.viewer.getBoundingClientRect();
  const rect = shell.getBoundingClientRect();
  return {
    index: state.current - 1,
    x: (area.left + area.width / 2 - rect.left) / Math.max(1, rect.width),
    y: (area.top + area.height / 2 - rect.top) / Math.max(1, rect.height),
  };
}

function restoreViewportAnchor(anchor) {
  if (!anchor) return;
  const shell = state.shells[anchor.index];
  if (!shell) return;
  const area = ui.viewer.getBoundingClientRect();
  const rect = shell.getBoundingClientRect();
  ui.viewer.scrollLeft += rect.left + rect.width * anchor.x - area.left - area.width / 2;
  ui.viewer.scrollTop += rect.top + rect.height * anchor.y - area.top - area.height / 2;
}

function cancelPageRenders() {
  state.renderEpoch++;
  state.pending.clear();
  for (const task of state.renderTasks.values()) task.cancel();
  for (const layer of state.textLayers.values()) layer.cancel();
  state.textLayers.clear();
  for (const shell of state.shells) {
    shell?.querySelector(".textLayer")?.remove();
    shell?.querySelector(".page-search-highlight-layer")?.remove();
  }
  state.rendered.clear();
}

function setScale(scale, fit = "custom") {
  if (!state.doc) return;
  const next = clampScale(scale);
  if (state.scale === next && state.fit === fit) return;
  const anchor = captureViewportAnchor();
  const changed = state.scale !== next;
  state.fit = fit;
  ui.pages.classList.toggle("fit-height", fit === "height");
  state.scale = next;
  if (changed) {
    cancelPageRenders();
    for (let i = 0; i < state.shells.length; i++) setPageSize(i);
    updateVirtualOffsets();
    if (usingVirtualPages() && anchor && state.virtualOffsets) {
      const ordinal = state.virtualPageOrder.indexOf(anchor.index + 1);
      if (ordinal >= 0) scrollToVirtualPage(ordinal);
    } else if (usingVirtualPages()) {
      mountVirtualPages();
    }
    restoreViewportAnchor(anchor);
    for (const index of state.visible) state.pending.add(index);
    pumpPages();
  }
  updateToolbar();
}

const SPREAD_GAP = 14; // As in style.css.

/** False while the library replaces the reader: a hidden viewer measures 0 × 0. */
function readerIsLaidOut() {
  return ui.viewer.clientWidth > 0 && ui.viewer.clientHeight > 0;
}

function applyFit(mode) {
  if (!state.doc) return;
  // Fitting to a hidden viewer would zoom out to the minimum and lose the position.
  if (!readerIsLaidOut()) return;
  let size = getDimensions(state.current - 1);
  // The padding of .pages in style.css and a little of the next page.
  const gutters = phone.matches ? { x: 18, y: 64 } : { x: 82, y: 116 };
  if (mode === "height") gutters.y = 4;
  if (state.orientation === "spread") {
    const row = rowOf(state.current);
    // A last page without a neighbour keeps the size of a page in a pair.
    const [left, right = left] = state.virtualPageOrder.slice(row * 2, row * 2 + 2).map(page => getDimensions(page - 1));
    size = { width: left.width + right.width, height: Math.max(left.height, right.height) };
    gutters.x += SPREAD_GAP + 2;
  }
  // A whole page would be too small to read on a phone on its side.
  const scale = fitScale(mode === "page" && lowScreen.matches ? "width" : mode, { width: ui.viewer.clientWidth, height: ui.viewer.clientHeight }, size, gutters);
  setScale(scale, mode);
}

function updateOrientation(direction) {
  if (!["vertical", "horizontal", "spread"].includes(direction) || direction === state.orientation) return;
  state.orientation = direction;
  state.virtualOffsets = null;
  state.virtualRange = null;
  updateSettingsView();
  persistWorkspaceView();
  if (state.doc) {
    ui.viewer.scrollTop = 0;
    ui.viewer.scrollLeft = 0;
    updateThumbnailFilter();
    if (state.fit !== "custom") applyFit(state.fit);
    requestAnimationFrame(() => goToPage(state.current, false));
  }
}

function setThumbnailPosition(position) {
  if (!["left", "bottom", "hidden"].includes(position)) return;
  const current = state.thumbsVisible ? state.thumbPosition : "hidden";
  if (position === current) return;
  state.thumbsVisible = position !== "hidden";
  if (position !== "hidden") state.thumbPosition = position;
  hideSelectionMenu();
  updateSettingsView();
  persistWorkspaceView();
  if (state.doc) {
    state.thumbRange = null;
    if (state.thumbVirtual) {
      ui.thumbList.classList.toggle("virtual-bottom", state.thumbPosition === "bottom");
      mountVirtualThumbnails(true);
      scrollThumbnailToPage(state.current);
    }
    if (state.fit !== "custom") requestAnimationFrame(() => applyFit(state.fit));
  }
}

function closeViewMenu(restoreFocus = false) {
  if (!openViewPanel) return;
  openViewPanel.hidden = true;
  openViewTrigger.setAttribute("aria-expanded", "false");
  const previousTrigger = openViewTrigger;
  openViewPanel = null;
  openViewTrigger = null;
  if (restoreFocus) viewMenuAnchor(previousTrigger).focus({ preventScroll: true });
}

function setMoreToolsOpen(open) {
  ui.moreTools.classList.toggle("is-open", open);
  ui.moreButton.setAttribute("aria-expanded", String(open));
}

/** What a view menu hangs from: on a phone its button is inside the closed "more tools" menu. */
function viewMenuAnchor(trigger) {
  return phone.matches ? ui.moreButton : trigger;
}

/** A phone has room for paging and search; the other tools go into one menu. */
function arrangeToolbar() {
  setMoreToolsOpen(false);
  (phone.matches ? ui.moreTools : ui.fileGroup)
    .append(ui.addPagesToolbar, ui.exportLinkedPdf, ui.pdfInfoButton, ui.printButton, ui.savePdfButton);
}

function toggleViewMenu(trigger, panel) {
  if (openViewPanel === panel) {
    closeViewMenu(true);
    return;
  }
  closeViewMenu();
  if (trigger.disabled) return;
  panel.hidden = false;
  trigger.setAttribute("aria-expanded", "true");
  openViewPanel = panel;
  openViewTrigger = trigger;
  const bounds = viewMenuAnchor(trigger).getBoundingClientRect();
  panel.style.left = `${Math.max(8, Math.min(bounds.left, window.innerWidth - panel.offsetWidth - 8))}px`;
  panel.style.top = `${bounds.bottom + 7}px`;
  // A focused number field would bring up the keyboard of a phone.
  const zoomControl = matchMedia("(hover: hover)").matches ? "#zoomInput" : "#zoomRange";
  (panel.querySelector(`.is-selected ${zoomControl}, [aria-pressed="true"]`) || panel.querySelector("button"))?.focus({ preventScroll: true });
}

function setOutlineVisible(visible) {
  state.outlineOpen = Boolean(visible);
  ui.thumbList.hidden = state.outlineOpen;
  ui.outlineList.hidden = !state.outlineOpen;
  ui.thumbOutline.classList.toggle("active", state.outlineOpen);
  ui.thumbPages.classList.toggle("active", !state.outlineOpen && state.thumbnailMode === "pages");
  ui.thumbBookmarks.classList.toggle("active", !state.outlineOpen && state.thumbnailMode === "bookmarks");
  ui.thumbOutline.setAttribute("aria-pressed", String(state.outlineOpen));
  if (state.outlineOpen) void renderPdfOutline();
}
/** Follow a link or outline entry; `documentPdf` differs from the open one in compilations. */
async function openDestination(dest, documentPdf = state.doc) {
  const doc = state.doc;
  const generation = state.generation;
  const target = await resolveDestination(documentPdf, dest);
  if (generation !== state.generation || doc !== state.doc) return true;
  const page = target && (doc.findPage ? doc.findPage(documentPdf, target.page) : target.page);
  if (!page || page > state.pageCount) return false;
  if (state.thumbnailMode === "bookmarks") setThumbnailMode("pages");
  goToPage(page, false);
  if (target.top === null || state.orientation === "horizontal") return true;
  const viewport = (await doc.getPage(page)).getViewport({ scale: state.scale });
  if (generation !== state.generation || state.current !== page) return true;
  // Pages that fit on the screen are shown whole; taller ones start at the target.
  if (viewport.height > ui.viewer.clientHeight) {
    const [, y] = viewport.convertToViewportPoint(0, target.top);
    ui.viewer.scrollTop += Math.max(0, Math.min(y, viewport.height) - 16);
  }
  return true;
}

async function followPdfLink(pageNumber, target) {
  if (!state.doc) return;
  if (target.action) {
    const page = { NextPage: pageNumber + 1, PrevPage: pageNumber - 1, FirstPage: 1, LastPage: state.pageCount }[target.action];
    goToPage(clampPage(page, state.pageCount), false);
    return;
  }
  try {
    const source = state.doc.sourceOf?.(pageNumber)?.documentPdf || state.doc;
    if (!await openDestination(target.dest, source)) {
      showToast(state.doc?.sourceOf ? t("Bağlantının gittiği sayfa bu derlemede yok.") : t("Bağlantının gittiği sayfa bulunamadı."));
    }
  } catch (error) {
    console.warn("PDF link destination unavailable:", error);
    showToast(t("Bağlantı açılamadı."));
  }
}

/** A link in a PDF can lead anywhere, so its whole address is shown before it opens. */
async function openWebLink(url) {
  const confirmed = await confirmAction({
    eyebrow: t("BAĞLANTI"), title: t("Bu bağlantı açılsın mı?"), message: url, confirmLabel: t("Bağlantıyı aç"),
  });
  if (!confirmed) return;
  try {
    if (openExternalUrl) await openExternalUrl(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  } catch (error) {
    console.warn("Opening a web link failed:", error);
    showToast(t("Bağlantı tarayıcıda açılamadı."));
  }
}

async function addPageLinks(index, page, surface, isCurrent) {
  try {
    const targets = linkTargets(await page.getAnnotations({ intent: "display" }), page.getViewport({ scale: 1 }));
    if (!targets.length || !isCurrent()) return;
    surface.querySelector(".linkLayer")?.remove();
    surface.append(renderLinkLayer(targets, {
      onOpenUrl: url => void openWebLink(url),
      onFollow: target => void followPdfLink(index + 1, target),
    }));
  } catch (error) {
    if (isCurrent()) console.warn("PDF links unavailable on page", index + 1, error);
  }
}

async function renderPdfOutline() {
  const token = ++state.outlineGeneration;
  const doc = state.doc;
  if (!state.outlineOpen || !doc) return;
  ui.outlineList.textContent = t("İçindekiler yükleniyor…");
  try {
    const rows = flattenOutline(await doc.getOutline?.() || []);
    if (token !== state.outlineGeneration || doc !== state.doc || !state.outlineOpen) return;
    const fragment = document.createDocumentFragment();
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "outline-empty";
      empty.textContent = t("Bu PDF'de gömülü içindekiler bulunmuyor.");
      fragment.append(empty);
    }
    for (const item of rows) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "outline-link";
      button.textContent = item.title;
      button.title = item.title;
      button.style.setProperty("--outline-depth", String(item.depth));
      if (!item.dest) button.disabled = true;
      else button.addEventListener("click", async () => {
        try {
          if (!await openDestination(item.dest)) showToast(t("Bu bölümün sayfası çözümlenemedi."));
        } catch (error) {
          console.warn("PDF outline destination unavailable:", error);
          showToast(t("Bölüme geçilemedi."));
        }
      });
      fragment.append(button);
    }
    ui.outlineList.replaceChildren(fragment);
  } catch (error) {
    if (token === state.outlineGeneration) ui.outlineList.textContent = t("İçindekiler okunamadı.");
    console.warn("PDF outline failed:", error);
  }
}
function setSearchVisible(open) {
  const visible = Boolean(open && state.doc);
  ui.searchPanel.hidden = !visible;
  ui.searchToggle.setAttribute("aria-expanded", String(visible));
  if (visible) ui.searchQuery.focus();
  else {
    clearTimeout(state.searchTimer);
    state.searchToken++;
    state.searchTerm = "";
    state.searchResults = [];
    state.searchIndex = -1;
    ui.searchQuery.value = "";
    ui.searchStatus.textContent = t("Aramak için yazın.");
    showSearchResults();
    refreshVisibleSearchHighlights();
    ui.searchToggle.focus({ preventScroll: true });
  }
}
function showSearchResults() {
  const results = state.searchResults;
  const fragment = document.createDocumentFragment();
  results.forEach((match, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "search-result" + (index === state.searchIndex ? " selected" : "");
    button.setAttribute("role", "listitem");
    button.setAttribute("aria-current", String(index === state.searchIndex));
    const label = document.createElement("strong");
    label.textContent = t("Sayfa {0}", match.page);
    const snippet = document.createElement("span");
    snippet.textContent = match.snippet;
    button.append(label, snippet);
    button.addEventListener("click", () => selectSearchResult(index));
    fragment.append(button);
  });
  ui.searchResults.replaceChildren(fragment);
  ui.searchPrev.disabled = !results.length;
  ui.searchNext.disabled = !results.length;
}
function selectSearchResult(index) {
  if (!state.doc || !state.searchResults.length) return;
  const normalized = (index + state.searchResults.length) % state.searchResults.length;
  state.searchIndex = normalized;
  if (state.thumbnailMode === "bookmarks") setThumbnailMode("pages");
  goToPage(state.searchResults[normalized].page, false);
  refreshVisibleSearchHighlights();
  showSearchResults();
  ui.searchResults.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
}
async function runDocumentSearch() {
  const token = ++state.searchToken;
  const doc = state.doc;
  const generation = state.generation;
  const term = ui.searchQuery.value.trim();
  state.searchResults = [];
  state.searchIndex = -1;
  state.searchTerm = term.length <= 160 ? term : "";
  showSearchResults();
  refreshVisibleSearchHighlights();
  if (!doc || !term) {
    ui.searchStatus.textContent = t("Aramak için yazın.");
    return;
  }
  if (term.length > 160) {
    ui.searchStatus.textContent = t("Arama en fazla 160 karakter olabilir.");
    return;
  }
  const cancelled = () => token !== state.searchToken
    || doc !== state.doc || generation !== state.generation;
  ui.searchStatus.textContent = t("PDF sayfaları taranıyor…");
  let lastProgress = performance.now();
  try {
    const matches = await scanPdfText(doc, term, {
      cache: state.searchCache,
      maxResults: MAX_SEARCH_RESULTS,
      batchSize: 8,
      isCancelled: cancelled,
      onProgress: (scanned, total, results) => {
        if (cancelled()) return;
        const now = performance.now();
        if (now - lastProgress < 180 && scanned !== total && results.length < MAX_SEARCH_RESULTS) return;
        lastProgress = now;
        state.searchResults = results.slice();
        ui.searchStatus.textContent = t("{0}/{1} sayfa · {2} sonuç", scanned, total, results.length);
        showSearchResults();
      },
    });
    if (cancelled() || matches === null) return;
    state.searchResults = matches;
    ui.searchStatus.textContent = matches.length >= MAX_SEARCH_RESULTS
      ? t("İlk {0} sonuç gösteriliyor. Aramayı daraltabilirsin.", MAX_SEARCH_RESULTS)
      : matches.length ? t("{0} eşleşme bulundu.", matches.length) : t("Eşleşme bulunamadı.");
    showSearchResults();
  } catch (error) {
    if (cancelled()) return;
    ui.searchStatus.textContent = t("PDF metni aranamadı.");
    console.warn("PDF text search failed:", error);
  }
}
function releaseFarPageCanvases(center) {
  const evicted = evictDistantPages(
    state.rendered.keys(), state.visible, center, MAX_CACHED_PAGES);
  for (const index of evicted) {
    if (state.renderTasks.has(index)) continue;
    state.textLayers.get(index)?.cancel();
    state.textLayers.delete(index);
    state.shells[index]?.querySelector(".page-surface")?.replaceChildren();
    state.rendered.delete(index);
  }
}
function releaseFarThumbCanvases(center) {
  const evicted = evictDistantPages(
    state.thumbRendered, state.thumbVisible, center, MAX_CACHED_THUMBS);
  for (const index of evicted) {
    if (state.thumbTasks.has(index)) continue;
    state.thumbs[index]?.querySelector(".thumb-preview")?.replaceChildren();
    state.thumbRendered.delete(index);
  }
}

function cancelAllWork() {
  if (ui.presentationConfirm.open) ui.presentationConfirm.close();
  stopPresentation(false);
  clearTimeout(state.searchTimer);
  state.searchToken++;
  state.searchResults = [];
  state.searchCache.clear();
  state.searchIndex = -1;
  state.searchTerm = "";
  state.programmaticScrollUntil = 0;
  state.virtualOffsets = null;
  state.virtualRange = null;
  state.virtualPageOrder = [];
  ui.searchQuery.value = "";
  state.outlineGeneration++;
  state.outlineOpen = false;
  ui.outlineList.hidden = true;
  ui.thumbList.hidden = false;
  ui.thumbOutline.classList.remove("active");
  ui.thumbOutline.setAttribute("aria-pressed", "false");
  ui.searchPanel.hidden = true;
  ui.searchToggle.setAttribute("aria-expanded", "false");
  ui.searchToggle.disabled = true;
  ui.searchResults.replaceChildren();
  ui.searchStatus.textContent = t("Aramak için yazın.");
  mousePan = null;
  endPinch();
  trackpadGestureScale = null;
  ui.viewer.classList.remove("is-dragging");
  state.generation++;
  cancelPageRenders();
  state.thumbEpoch++;
  state.thumbPending.clear();
  state.visible.clear();
  state.thumbVisible.clear();
  state.rendered.clear();
  state.thumbRendered.clear();
  state.observer?.disconnect();
  state.thumbObserver?.disconnect();
  state.observer = null;
  state.thumbObserver = null;
  for (const task of state.thumbTasks.values()) task.cancel();
  state.renderTasks.clear();
  state.textLayers.clear();
  state.thumbTasks.clear();
  state.activeRenders = 0;
  state.activeThumbRenders = 0;
  // PDF.js 6 removed PDFDocumentProxy.destroy(); the loading task owns cleanup.
  if (state.loadingTask) void state.loadingTask.destroy().catch(() => {});
  state.loadingTask = null;
  state.doc = null;
  state.pageCount = 0;
  state.current = 1;
  state.fileSize = 0;
  ui.pdfInfoButton.disabled = true;
  if (ui.pdfInfoDialog.open) ui.pdfInfoDialog.close();
  state.dimensions = [];
  state.shells = [];
  state.thumbs = [];
  state.thumbEntries = [];
  state.thumbOrder = [];
  state.thumbBookmarks.clear();
  state.thumbMounted.clear();
  state.thumbRange = null;
  state.thumbVirtual = false;
  if (state.thumbScrollFrame) cancelAnimationFrame(state.thumbScrollFrame);
  state.thumbScrollFrame = 0;
  ui.thumbList.classList.remove("virtual-thumbnails", "virtual-bottom");
  state.highlightRegions.clear();
  draggingBookmarkPage = null;
  touchBookmarkDrag = null;
  hideHighlightRemove();
  ui.pages.replaceChildren();
  ui.pages.classList.remove("virtual-pages");
  ui.thumbList.replaceChildren(ui.thumbEmpty);
  ui.thumbEmpty.hidden = true;
  ui.app.classList.remove("has-document");
  ui.empty.hidden = false;
  ui.pages.hidden = true;
  ui.fileLabel.textContent = t("PDF açılmadı");
  ui.fileLabel.title = t("Henüz dosya açılmadı");
  ui.thumbPagesCount.textContent = "0";
  ui.thumbBookmarksCount.textContent = "0";
  ui.status.textContent = t("Hazır · Dosyalar cihazında kalır");
  ui.viewer.scrollTop = 0;
  ui.viewer.scrollLeft = 0;
  updateToolbar();
}

function makePageShell(index) {
  const shell = document.createElement("article");
  shell.className = index + 1 === state.current ? "page-shell current-page" : "page-shell";
  shell.dataset.index = String(index);
  shell.setAttribute("aria-label", t("Sayfa {0}", index + 1));
  const surface = document.createElement("div");
  surface.className = "page-surface";
  shell.append(surface);
  const { width, height } = getDimensions(index);
  shell.style.width = `${Math.ceil(width * state.scale) + 2}px`;
  shell.style.height = `${Math.ceil(height * state.scale) + 2}px`;
  return shell;
}

function makeThumbnailEntry(index) {
    const thumb = document.createElement("button");
    thumb.type = "button";
    thumb.className = "thumb-item" + (index === 0 ? " active" : "");
    thumb.dataset.index = String(index);
    thumb.setAttribute("aria-label", t("Sayfa {0} konumuna git", index + 1));
    const preview = document.createElement("span");
    preview.className = "thumb-preview";
    const number = document.createElement("span");
    number.className = "thumb-number";
    const linkedSource = isLinkedOnlyWorkspace(activeWorkspace(workspaces))
      ? activeWorkspace(workspaces).linkedPages[index] : null;
    number.textContent = linkedSource
      ? `${index + 1} · W${linkedSource.sourceWorkspaceId}/${linkedSource.page}`
      : String(index + 1);
    if (linkedSource) thumb.title = t("W{0} · {1} · sayfa {2}", linkedSource.sourceWorkspaceId, linkedSource.sourceFileName, linkedSource.page);
    thumb.append(preview, number);
    thumb.addEventListener("click", () => goToPage(index + 1));
    const entry = document.createElement("div");
    entry.className = "thumb-entry";
    entry.dataset.index = String(index);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "thumb-remove";
    remove.textContent = "×";
    remove.title = t("Sayfa {0} yer imini kaldır", index + 1);
    remove.setAttribute("aria-label", remove.title);
    remove.hidden = true;
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      removeBookmarkedPageFromWorkspace(index + 1);
    });
    const grip = document.createElement("button");
    grip.type = "button";
    grip.className = "thumb-drag-handle";
    grip.textContent = "⋮⋮";
    grip.title = t("Sayfa {0} sırasını sürükle; klavyede ok tuşlarıyla taşı", index + 1);
    grip.setAttribute("aria-label", grip.title);
    grip.hidden = true;
    grip.addEventListener("keydown", (event) => {
      const direction = ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1
        : ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : 0;
      if (!direction) return;
      const workspace = activeWorkspace(workspaces);
      if (state.thumbnailMode === "pages" && isLinkedOnlyWorkspace(workspace)) {
        event.preventDefault();
        event.stopPropagation();
        const target = Math.max(1, Math.min(state.pageCount, index + 1 + direction));
        void reorderLinkedPageAt(index + 1, target, direction > 0);
      } else if (state.thumbnailMode === "bookmarks") {
        event.preventDefault();
        event.stopPropagation();
        updateWorkspaces(moveBookmarkedPage(workspaces, workspaceDocumentName(workspace), state.pageCount, index + 1, direction));
      }
    });
    const unlink = document.createElement("button");
    unlink.type = "button";
    unlink.className = "thumb-unlink";
    unlink.textContent = "×";
    unlink.title = t("Bu sayfayı derlemeden kaldır (kaynak PDF korunur)");
    unlink.setAttribute("aria-label", t("Derleme sayfası {0} kaldır", index + 1));
    unlink.hidden = !isLinkedOnlyWorkspace(activeWorkspace(workspaces));
    unlink.addEventListener("click", async (event) => {
      event.stopPropagation();
      const item = activeWorkspace(workspaces);
      const reference = item?.linkedPages?.[index];
      if (!isLinkedOnlyWorkspace(item) || !reference) return;
      const next = removeLinkedWorkspacePage(workspaces, reference.id);
      if (next === workspaces) return;
      workspaces = next;
      persistWorkspaces();
      if (activeWorkspace(workspaces)?.linkedPages?.length) await openLinkedWorkspaceReader();
      else {
        cancelAllWork();
        renderWorkspaceSidebar();
      }
      showToast(t("Sayfa bağlantısı kaldırıldı. Kaynak PDF korunuyor."));
    });
    entry.append(thumb, remove, grip, unlink);
    shapeThumbnail(entry, getDimensions(index));
    entry.addEventListener("contextmenu", (event) => {
      if (!state.doc) return;
      event.preventDefault();
      const rect = thumb.getBoundingClientRect();
      openPageContextMenu(index + 1, event.clientX || rect.left + rect.width / 2, event.clientY || rect.top + 20);
    });
    state.thumbs[index] = thumb;
    state.thumbEntries[index] = entry;
    return entry;
}

/** Items of a virtual list share one size, so there the first page decides. */
function shapeThumbnail(entry, size) {
  const height = landscapeThumbHeight(state.thumbVirtual ? getDimensions(0) : size);
  entry.classList.toggle("landscape", height > 0);
  entry.style.setProperty("--thumb-height", height + "px");
}

function ensureThumbnailEntry(index) {
  if (!state.thumbEntries[index]) makeThumbnailEntry(index);
  return state.thumbEntries[index];
}

function updateThumbnailEntry(index) {
  const entry = state.thumbEntries[index];
  const thumb = state.thumbs[index];
  if (!entry || !thumb) return;
  const workspace = activeWorkspace(workspaces);
  const bookmarked = state.thumbBookmarks.has(index + 1);
  const onlyBookmarks = state.thumbnailMode === "bookmarks";
  const reorderPages = !onlyBookmarks && isLinkedOnlyWorkspace(workspace) && Boolean(state.doc);
  thumb.classList.toggle("active", index + 1 === state.current);
  thumb.classList.toggle("bookmarked", bookmarked);
  entry.draggable = (onlyBookmarks && bookmarked) || reorderPages;
  entry.querySelector(".thumb-remove").hidden = !onlyBookmarks || !bookmarked;
  const grip = entry.querySelector(".thumb-drag-handle");
  grip.hidden = !reorderPages && (!onlyBookmarks || !bookmarked);
  grip.title = reorderPages
    ? t("Derleme sayfası {0} sırasını sürükle; ok tuşlarıyla taşı", index + 1)
    : t("Yer imi {0} sırasını sürükle; ok tuşlarıyla taşı", index + 1);
  entry.querySelector(".thumb-unlink").hidden = onlyBookmarks || !isLinkedOnlyWorkspace(workspace);
}

function releaseThumbnailEntry(index) {
  const entry = state.thumbEntries[index];
  if (!entry) return;
  state.thumbObserver?.unobserve(state.thumbs[index]);
  state.thumbPending.delete(index);
  state.thumbVisible.delete(index);
  state.thumbTasks.get(index)?.cancel();
  state.thumbRendered.delete(index);
  entry.remove();
  state.thumbEntries[index] = null;
  state.thumbs[index] = null;
  state.thumbMounted.delete(index);
}

function clearThumbnailEntries() {
  for (const index of [...state.thumbMounted]) releaseThumbnailEntry(index);
  state.thumbRange = null;
}

function thumbnailGeometry() {
  const horizontal = state.thumbPosition === "bottom";
  const landscape = landscapeThumbHeight(getDimensions(0));
  const style = getComputedStyle(ui.thumbList);
  const size = horizontal ? (landscape ? 140 : parseFloat(style.getPropertyValue("--bottom-thumb-width")))
    : (landscape ? landscape + 35 : 185); // As in style.css.
  return { horizontal, size, gap: parseFloat(style.rowGap),
    offset: horizontal ? ui.thumbList.scrollLeft : ui.thumbList.scrollTop,
    viewport: horizontal ? ui.thumbList.clientWidth : ui.thumbList.clientHeight,
    padding: parseFloat(horizontal ? style.paddingLeft : style.paddingTop) };
}

function mountVirtualThumbnails(force = false) {
  if (!state.thumbVirtual) return;
  const g = thumbnailGeometry();
  const range = thumbnailWindow(state.thumbOrder.length, Math.max(0, g.offset - g.padding),
    g.viewport, g.size, g.gap);
  const old = state.thumbRange;
  if (!force && old?.start === range.start && old?.end === range.end) return;
  const kept = new Set();
  const nodes = [];
  if (range.start) {
    const before = document.createElement("div");
    before.className = "virtual-thumb-spacer";
    before.style[g.horizontal ? "width" : "height"] = range.before + "px";
    before.setAttribute("aria-hidden", "true");
    nodes.push(before);
  }
  for (let cursor = range.start; cursor < range.end; cursor++) {
    const index = state.thumbOrder[cursor] - 1;
    kept.add(index);
    const entry = ensureThumbnailEntry(index);
    updateThumbnailEntry(index);
    nodes.push(entry);
  }
  if (range.end < state.thumbOrder.length) {
    const after = document.createElement("div");
    after.className = "virtual-thumb-spacer";
    after.style[g.horizontal ? "width" : "height"] = range.after + "px";
    after.setAttribute("aria-hidden", "true");
    nodes.push(after);
  }
  // Detach unneeded canvases/listeners; do not retain 5,000 detached DOM nodes.
  for (const index of [...state.thumbMounted]) if (!kept.has(index)) releaseThumbnailEntry(index);
  ui.thumbList.replaceChildren(...nodes, ui.thumbEmpty);
  state.thumbRange = { start: range.start, end: range.end };
  for (const index of kept) {
    state.thumbMounted.add(index);
    state.thumbObserver?.observe(state.thumbs[index]);
  }
}

function scheduleThumbnailWindow() {
  if (!state.thumbVirtual || state.thumbScrollFrame) return;
  const generation = state.generation;
  state.thumbScrollFrame = requestAnimationFrame(() => {
    state.thumbScrollFrame = 0;
    if (generation === state.generation) mountVirtualThumbnails();
  });
}

function scrollThumbnailToPage(page) {
  if (!state.thumbsVisible || !state.thumbVirtual) return;
  const position = state.thumbOrder.indexOf(page);
  if (position < 0) return;
  const g = thumbnailGeometry();
  const start = thumbnailScrollOffset(position, g.size, g.gap);
  const end = start + g.size;
  const viewStart = Math.max(0, g.offset - g.padding);
  const viewEnd = viewStart + g.viewport;
  if (start < viewStart || end > viewEnd) {
    const desired = Math.max(0, start - Math.max(0, (g.viewport - g.size) / 2)) + g.padding;
    if (g.horizontal) ui.thumbList.scrollLeft = desired;
    else ui.thumbList.scrollTop = desired;
    mountVirtualThumbnails();
  }
}

function createPageElements() {
  // A new document must never reuse the previous virtual range after clearing DOM.
  state.virtualRange = null;
  state.virtualOffsets = null;
  state.virtualPageOrder = state.thumbnailMode === "pages"
    ? Array.from({ length: state.pageCount }, (_, i) => i + 1) : [];
  const pageFragment = document.createDocumentFragment();
  state.shells = new Array(state.pageCount);
  state.thumbMounted.clear();
  state.thumbRange = null;
  state.thumbs = new Array(state.pageCount);
  state.thumbEntries = new Array(state.pageCount);
  for (let index = 0; index < state.pageCount; index++) {
    if (state.pageCount < VIRTUAL_PAGE_THRESHOLD) {
      const shell = makePageShell(index);
      state.shells[index] = shell;
      pageFragment.append(shell);
    }


  }
  if (!usingVirtualPages()) ui.pages.replaceChildren(pageFragment);
  else { ui.pages.replaceChildren(ui.bookmarkPagesEmpty); updateVirtualOffsets(); }
  ui.thumbList.replaceChildren(ui.thumbEmpty);
  updateThumbnailFilter();
}

function initializeObservers() {
  const generation = state.generation;
  state.observer = new IntersectionObserver((entries) => {
    if (generation !== state.generation) return;
    for (const entry of entries) {
      if (!entry.target.isConnected) continue;
      const index = Number(entry.target.dataset.index);
      if (entry.isIntersecting) {
        state.visible.add(index);
        if (state.rendered.get(index) !== state.renderEpoch) state.pending.add(index);
      } else {
        state.visible.delete(index);
        state.pending.delete(index);
        state.renderTasks.get(index)?.cancel();
        state.textLayers.get(index)?.cancel();
        state.textLayers.delete(index);
        state.highlightRegions.delete(index);
        entry.target.querySelector(".page-surface")?.replaceChildren();
        state.rendered.delete(index);
      }
    }
    pumpPages();
    scheduleScrollUpdate();
  }, { root: ui.viewer, rootMargin: "850px", threshold: 0 });

  state.thumbObserver = new IntersectionObserver((entries) => {
    if (generation !== state.generation) return;
    for (const entry of entries) {
      if (!entry.target.isConnected) continue;
      const index = Number(entry.target.dataset.index);
      if (entry.isIntersecting) {
        state.thumbVisible.add(index);
        if (!state.thumbRendered.has(index)) state.thumbPending.add(index);
      } else {
        state.thumbVisible.delete(index);
        state.thumbPending.delete(index);
        state.thumbTasks.get(index)?.cancel();
        entry.target.querySelector(".thumb-preview")?.replaceChildren();
        state.thumbRendered.delete(index);
      }
    }
    pumpThumbs();
  }, { root: ui.thumbList, rootMargin: "240px", threshold: 0 });

  for (const shell of state.shells) if (shell?.isConnected) state.observer.observe(shell);
  for (const thumb of state.thumbs) if (thumb?.isConnected) state.thumbObserver.observe(thumb);
}

function pickClosest(pending) {
  let best = -1;
  let distance = Infinity;
  for (const index of pending) {
    const candidate = Math.abs(index - (state.current - 1));
    if (candidate < distance) {
      best = index;
      distance = candidate;
    }
  }
  return best;
}

function pumpPages() {
  if (!state.doc) return;
  while (state.activeRenders < MAX_PAGE_RENDERS && state.pending.size) {
    const index = pickClosest(state.pending);
    state.pending.delete(index);
    if (!state.visible.has(index) || state.rendered.get(index) === state.renderEpoch) continue;
    const generation = state.generation;
    const epoch = state.renderEpoch;
    state.activeRenders++;
    void renderPage(index, generation, epoch).finally(() => {
      if (generation !== state.generation) return;
      state.activeRenders--;
      pumpPages();
    });
  }
}

async function renderPage(index, generation, epoch) {
  let task;
  try {
    const doc = state.doc;
    const page = await doc.getPage(index + 1);
    if (generation !== state.generation || epoch !== state.renderEpoch || !state.visible.has(index)) return;
    const base = page.getViewport({ scale: 1 });
    const previous = state.dimensions[index];
    if (!previous || Math.abs(previous.width - base.width) > .5 || Math.abs(previous.height - base.height) > .5) {
      state.dimensions[index] = { width: base.width, height: base.height };
      setPageSize(index);
      if (usingVirtualPages()) {
        updateVirtualOffsets();
        requestAnimationFrame(() => {
          if (generation === state.generation) mountVirtualPages();
        });
      }
      if (index === state.current - 1 && state.fit !== "custom") {
        requestAnimationFrame(() => {
          if (generation === state.generation && state.fit !== "custom") applyFit(state.fit);
        });
      }
    }
    const viewport = page.getViewport({ scale: state.scale });
    const density = chooseDeviceScale(viewport.width, viewport.height, window.devicePixelRatio || 1);
    const renderViewport = page.getViewport({ scale: state.scale * density });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(renderViewport.width));
    canvas.height = Math.max(1, Math.floor(renderViewport.height));
    const context = opaqueContext(canvas);
    if (!context) return;
    task = page.render({ canvasContext: context, viewport: renderViewport, canvas });
    state.renderTasks.set(index, task);
    await task.promise;
    if (generation !== state.generation || epoch !== state.renderEpoch || !state.visible.has(index)) return;
    const surface = state.shells[index]?.querySelector(".page-surface");
    if (!surface) return;
    surface.replaceChildren(canvas);
    state.rendered.set(index, epoch);
    releaseFarPageCanvases(index);
    refreshPageHighlights(index);
    void addPageLinks(index, page, surface, () => generation === state.generation
      && epoch === state.renderEpoch && canvas.parentElement === surface);
    // Render a text overlay only for nearby pages; the canvas remains visible.
    const overlay = document.createElement("div");
    overlay.className = "textLayer";
    overlay.style.setProperty("--total-scale-factor", String(state.scale * (page.userUnit || 1)));
    const textContent = await page.getTextContent({ includeMarkedContent: true, disableNormalization: true });
    if (generation !== state.generation || epoch !== state.renderEpoch || !state.visible.has(index)) return;
    const layer = new pdfjs.TextLayer({
      textContentSource: textContent,
      container: overlay,
      viewport,
    });
    state.textLayers.set(index, layer);
    surface.append(overlay);
    try {
      await layer.render();
      if (generation !== state.generation || epoch !== state.renderEpoch || !state.visible.has(index)) {
        overlay.remove();
      } else {
        markJoinedSpans(layer.textDivs, textContent);
        refreshPageHighlights(index);
        refreshPageSearchHighlights(index);
      }
    } catch (error) {
      overlay.remove();
      if (generation === state.generation && epoch === state.renderEpoch && error?.name !== "AbortException") {
        console.warn("PDF text layer unavailable on page", index + 1, error);
      }
    } finally {
      if (state.textLayers.get(index) === layer) state.textLayers.delete(index);
    }
  } catch (error) {
    if (error?.name !== "RenderingCancelledException" && generation === state.generation) {
      console.error("PDF page render failed:", error);
    }
  } finally {
    if (generation === state.generation && state.renderTasks.get(index) === task) state.renderTasks.delete(index);
  }
}

function pumpThumbs() {
  if (!state.doc) return;
  while (state.activeThumbRenders < MAX_THUMB_RENDERS && state.thumbPending.size) {
    const index = pickClosest(state.thumbPending);
    state.thumbPending.delete(index);
    if (!state.thumbVisible.has(index) || state.thumbRendered.has(index)) continue;
    const generation = state.generation;
    const epoch = state.thumbEpoch;
    state.activeThumbRenders++;
    void renderThumb(index, generation, epoch).finally(() => {
      if (generation !== state.generation) return;
      state.activeThumbRenders--;
      pumpThumbs();
    });
  }
}

async function renderThumb(index, generation, epoch) {
  let task;
  try {
    const page = await state.doc.getPage(index + 1);
    if (generation !== state.generation || epoch !== state.thumbEpoch || !state.thumbVisible.has(index)) return;
    const slot = state.thumbs[index]?.querySelector(".thumb-preview");
    if (!slot) return;
    const original = page.getViewport({ scale: 1 });
    shapeThumbnail(state.thumbEntries[index], original);
    const logicalScale = Math.min((slot.clientWidth - 3) / original.width, (slot.clientHeight - 3) / original.height);
    const density = Math.min(1.5, window.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: Math.max(0.01, logicalScale) * density });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const context = opaqueContext(canvas);
    if (!context) return;
    task = page.render({ canvasContext: context, viewport, canvas });
    state.thumbTasks.set(index, task);
    await task.promise;
    if (generation !== state.generation || epoch !== state.thumbEpoch || !state.thumbVisible.has(index)) return;
    slot.replaceChildren(canvas);
    state.thumbRendered.add(index);
    releaseFarThumbCanvases(index);
  } catch (error) {
    if (error?.name !== "RenderingCancelledException" && generation === state.generation) {
      console.error("PDF thumbnail render failed:", error);
    }
  } finally {
    if (generation === state.generation && state.thumbTasks.get(index) === task) state.thumbTasks.delete(index);
  }
}

function scheduleScrollUpdate() {
  if (state.scrollFrame) return;
  state.scrollFrame = requestAnimationFrame(() => {
    state.scrollFrame = 0;
    if (presentation) return;
    if (!readerIsLaidOut()) return;
    if (state.doc && usingVirtualPages()) mountVirtualPages();
    if (!state.doc || !state.visible.size || performance.now() < state.programmaticScrollUntil) return;
    const area = ui.viewer.getBoundingClientRect();
    const horizontal = state.orientation === "horizontal";
    const center = horizontal ? area.left + area.width / 2 : area.top + area.height / 2;
    let bestIndex = state.current - 1;
    let bestDistance = Infinity;
    for (const index of state.visible) {
      const rect = state.shells[index].getBoundingClientRect();
      const position = horizontal ? rect.left + rect.width / 2 : rect.top + rect.height / 2;
      const distance = Math.abs(center - position);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    if (state.orientation === "spread") {
      // Both pages of a row are equally near: keep the chosen one, else take the left one.
      const row = rowOf(bestIndex + 1);
      bestIndex = (row === rowOf(state.current) ? state.current : state.virtualPageOrder[row * 2]) - 1;
    }
    setCurrentPage(bestIndex);
  });
}

async function openPDF(file, { replaceWorkspace = false, persistFile = true } = {}) {
  if (!file) return;
  if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
    showToast(t("Lütfen bir PDF dosyası seç."));
    return;
  }
  const workspaceId = workspaces.activeId;
  // Verify identity again at commit time in case the PDF changed since confirmation.
  if (replaceWorkspace && persistFile && activeWorkspace(workspaces)?.fileName) {
    try {
      const existing = await loadWorkspacePdf(workspaceId);
      if (existing && await samePdfContent(existing, file)) {
        showToast(t("Aynı PDF yeniden seçildi. Yer imleri ve vurgular korundu."));
        if (!state.doc) void restoreWorkspacePdf(workspaceId);
        return;
      }
    } catch (error) {
      console.warn("PDF equality check failed:", error);
      showToast(t("PDF kimliği doğrulanamadı; önceki dosya ve yer imleri korundu."));
      return;
    }
  }
  cancelAllWork();
  state.fit = activeWorkspace(workspaces)?.view?.fit || DEFAULT_WORKSPACE_VIEW.fit;
  ui.pages.classList.toggle("fit-height", state.fit === "height");
  const generation = state.generation;
  setLoading(true);
  ui.status.textContent = t("Dosya okunuyor…");
  try {
    const data = await readFileBytes(file);
    if (generation !== state.generation) return;
    state.loadingTask = loadPdf(pdfjs, file, data, askPdfPassword);
    const doc = await state.loadingTask.promise;
    if (generation !== state.generation) {
      // cancelAllWork() already destroyed this document's loading task.
      return;
    }
    lockedWorkspaceId = null;
    state.doc = doc;
    state.pageCount = doc.numPages;
    // PDF.js takes over the memory behind data, which leaves its length at zero.
    state.fileSize = file.size;
    const first = await doc.getPage(1);
    if (generation !== state.generation) return;
    const rect = first.getViewport({ scale: 1 });
    if (persistFile) {
      try {
        await waitForWorkspaceSaves();
        if (generation !== state.generation || workspaces.activeId !== workspaceId) return;
        const next = replaceWorkspace
          ? replacementWorkspaceState(workspaces, workspaceId, file.name)
          : setWorkspaceFile(workspaces, file.name);
        const revision = await writeWorkspaceAndPdf(next, workspaceRevision, {
          put: { id: workspaceId, file },
        });
        workspaceRevision = revision;
        workspaces = next;
        persistedWorkspaces = next;
        broadcastWorkspaceRevision();
      } catch (error) {
        console.error("PDF transaction failed:", error);
        cancelAllWork();
        showToast(t("PDF kaydedilemedi; eski PDF ve yer imleri korundu. Sayfayı yenilemeden tekrar deneme."));
        void restoreWorkspacePdf(workspaceId);
        return;
      }
    }
    if (generation !== state.generation || workspaces.activeId !== workspaceId) return;
    // Restoring an existing PDF must not rewrite its bookmark metadata.
    workspaceFiles.set(workspaceId, file);
    rememberOpenedPdf(workspaceId);
    if (persistFile && replaceWorkspace) libraryPreviewCache.delete(workspaceId);
    renderWorkspaceSidebar();
    // Existing workspaces may contain both a base PDF and older linked-page
    // references. Preserve and display all pages in the same reader.
    if (activeWorkspace(workspaces)?.linkedPages?.length) {
      await openLinkedWorkspaceReader(file);
      return;
    }
    state.dimensions = new Array(state.pageCount);
    state.dimensions[0] = { width: rect.width, height: rect.height };
    ui.app.classList.add("has-document");
    ui.searchToggle.disabled = false;
    ui.empty.hidden = true;
    ui.pages.hidden = false;
    ui.fileLabel.textContent = file.name;
    ui.fileLabel.title = file.name;
    ui.pdfInfoButton.disabled = false;
    ui.status.textContent = t("{0} sayfa · Yalnızca cihazında açık", state.pageCount);
    createPageElements();
    updateSettingsView();
    updateToolbar();
    applyFit(state.fit === "custom" ? "width" : state.fit);
    initializeObservers();
    ui.viewer.scrollTop = 0;
    ui.viewer.scrollLeft = 0;
    restoreReadingPosition(workspaceId, generation);
    setLoading(false);
    ui.viewer.focus({ preventScroll: true });
  } catch (error) {
    if (generation !== state.generation) return;
    const locked = isPasswordError(error);
    if (!locked) console.error("PDF open failed:", error);
    const message = !locked ? t("PDF açılamadı. Dosyanın geçerli ve okunabilir olduğundan emin ol.")
      : persistFile ? t("Parola girilmedi; PDF açılmadı.") : t("PDF'yi okumak için parolasını girmen gerekiyor.");
    cancelAllWork();
    if (locked && !persistFile) {
      lockedWorkspaceId = workspaceId;
      renderWorkspaceSidebar();
    }
    showToast(message);
    setLoading(false);
    if (replaceWorkspace && workspaces.activeId === workspaceId) void restoreWorkspacePdf(workspaceId);
  } finally {
    if (generation === state.generation) setLoading(false);
  }
}

function zoomAtPoint(nextScale, clientX, clientY) {
  if (!state.doc) return;
  const node = document.elementFromPoint(clientX, clientY);
  const shell = node?.closest?.(".page-shell") || state.shells[state.current - 1];
  if (!shell) { setScale(nextScale); return; }
  const before = shell.getBoundingClientRect();
  const x = (clientX - before.left) / Math.max(1, before.width);
  const y = (clientY - before.top) / Math.max(1, before.height);
  const previousScale = state.scale;
  setScale(Math.round(clampScale(nextScale) * 100) / 100);
  if (state.scale === previousScale) return;
  const after = shell.getBoundingClientRect();
  ui.viewer.scrollLeft += after.left + after.width * x - clientX;
  ui.viewer.scrollTop += after.top + after.height * y - clientY;
}

function touchDistanceAndCenter(touches) {
  const a = touches[0];
  const b = touches[1];
  return {
    distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
  };
}

function stepZoom(direction) {
  if (!state.doc) return;
  const value = state.scale;
  const next = direction > 0
    ? (ZOOM_STEPS.find((step) => step > value + .005) ?? MAX_SCALE)
    : ([...ZOOM_STEPS].reverse().find((step) => step < value - .005) ?? MIN_SCALE);
  setScale(next);
}


function linkedPickerActive(session, epoch = null) {
  return linkedPickerSession === session && !session.closed
    && ui.addLinkedPagesDialog.open && workspaces.activeId === session.targetId
    && (epoch === null || session.renderEpoch === epoch);
}

function releaseLinkedPickerSource(session) {
  session.sourceEpoch++;
  session.renderEpoch++;
  try { session.renderTask?.cancel(); } catch { /* Render already settled */ }
  session.renderTask = null;
  if (session.task) void session.task.destroy().catch(() => {});
  session.task = null;
  session.doc = null;
  session.file = null;
  session.sourceId = null;
  session.total = 0;
  session.index = 0;
  session.selected.clear();
  session.pageCache.clear();
}

function disposeLinkedPicker() {
  const session = linkedPickerSession;
  linkedPickerSession = null;
  if (!session) return;
  session.closed = true;
  releaseLinkedPickerSource(session);
  for (const task of session.covers) void task.destroy().catch(() => {});
  session.covers.clear();
}

function linkedPickerMessage(message) { ui.linkedPagesMessage.textContent = message; }

function updateLinkedPickerSelection(session) {
  if (!linkedPickerActive(session)) return;
  const count = session.selected.size;
  ui.linkedSelectionCount.textContent = t("{0} sayfa seçili", count);
  ui.confirmAddLinkedPages.textContent = t("Sayfaları ekle ({0})", count);
  ui.confirmAddLinkedPages.disabled = session.saving || !session.doc || count === 0;
}

function linkedPickerPaper(message) {
  const paper = document.createElement("span");
  paper.className = "linked-picker-paper";
  const placeholder = document.createElement("span");
  placeholder.className = "linked-picker-placeholder";
  placeholder.textContent = message;
  paper.append(placeholder);
  return { paper, placeholder };
}

async function renderLinkedPickerCover(session, item) {
  if (!linkedPickerActive(session)) return;
  let task;
  try {
    const source = item.workspace;
    const file = await loadWorkspacePdf(source.id);
    if (!linkedPickerActive(session)) return;
    if (!file || file.name !== source.fileName) throw new Error(t("PDF bulunamadı"));
    const cached = libraryPreviewCache.get(source.id);
    if (cached && cached.name === file.name && cached.size === file.size
      && cached.lastModified === file.lastModified) {
      const img = document.createElement("img");
      img.src = cached.src;
      img.alt = "";
      img.setAttribute("aria-hidden", "true");
      item.paper.replaceChildren(img);
      return;
    }
    const bytes = await readFileBytes(file);
    if (!linkedPickerActive(session)) return;
    task = loadPdf(pdfjs, file, bytes);
    session.covers.add(task);
    const pdf = await task.promise;
    if (!linkedPickerActive(session)) return;
    const page = await pdf.getPage(1);
    if (!linkedPickerActive(session)) return;
    const base = page.getViewport({ scale: 1 });
    const scale = Math.max(.01, Math.min(
      Math.max(1, item.paper.clientWidth - 8) / base.width,
      Math.max(1, item.paper.clientHeight - 8) / base.height
    ));
    const viewport = page.getViewport({ scale: scale * Math.min(window.devicePixelRatio || 1, 2) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const context = opaqueContext(canvas);
    if (!context) throw new Error(t("Canvas kullanılamıyor"));
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    if (!linkedPickerActive(session)) return;
    item.paper.replaceChildren(canvas);
    try {
      libraryPreviewCache.set(source.id, {
        name: file.name, size: file.size, lastModified: file.lastModified,
        src: canvas.toDataURL("image/webp", .8),
      });
    } catch { /* Cover stays visible. */ }
    page.cleanup();
  } catch (error) {
    if (linkedPickerActive(session)) {
      item.paper.textContent = isPasswordError(error) ? t("Parola korumalı") : t("Önizleme yok");
      console.warn("Linked PDF cover unavailable:", error);
    }
  } finally {
    if (task) {
      session.covers.delete(task);
      try { await task.destroy(); } catch { /* Already closed */ }
    }
  }
}

async function renderLinkedPickerCovers(session, entries) {
  let next = 0;
  async function worker() {
    while (linkedPickerActive(session) && next < entries.length) {
      await renderLinkedPickerCover(session, entries[next++]);
    }
  }
  await Promise.all([worker(), worker()]);
}

async function chooseLinkedPickerSource(session, sourceId) {
  if (!linkedPickerActive(session) || session.saving) return;
  const source = workspaces.items.find(item =>
    item.id === sourceId && item.id !== session.targetId && item.fileName);
  if (!source) return;
  releaseLinkedPickerSource(session);
  session.sourceId = sourceId;
  const epoch = session.sourceEpoch;
  for (const entry of session.sources) {
    entry.button.setAttribute("aria-pressed", String(entry.workspace.id === sourceId));
  }
  const pending = document.createElement("p");
  pending.className = "linked-picker-empty";
  pending.textContent = t("W{0} PDF'si açılıyor…", sourceId);
  ui.linkedPagePickerGrid.replaceChildren(pending);
  ui.linkedPickerPrev.disabled = true;
  ui.linkedPickerNext.disabled = true;
  ui.linkedPickerPageLabel.textContent = "—";
  linkedPickerMessage(t("PDF sayfaları hazırlanıyor…"));
  updateLinkedPickerSelection(session);
  try {
    const file = await loadWorkspacePdf(sourceId);
    if (!linkedPickerActive(session) || session.sourceEpoch !== epoch) return;
    if (!file || file.name !== source.fileName) throw new Error(t("Kaynak PDF depoda bulunamadı."));
    session.file = file;
    const bytes = await readFileBytes(file);
    if (!linkedPickerActive(session) || session.sourceEpoch !== epoch) return;
    const task = loadPdf(pdfjs, file, bytes, askPdfPassword);
    session.task = task;
    const doc = await task.promise;
    if (!linkedPickerActive(session) || session.sourceEpoch !== epoch) return;
    session.doc = doc;
    session.total = doc.numPages;
    linkedPickerMessage(t("{0} sayfa · Seçimler sayfa grupları arasında korunur; önceden eklenen sayfalar tekrar seçilemez.", doc.numPages));
    renderLinkedPickerPage(session, 0);
  } catch (error) {
    if (!linkedPickerActive(session) || session.sourceEpoch !== epoch) return;
    pending.textContent = isPasswordError(error) ? t("Parola girilmedi. Yeniden denemek için PDF'yi tekrar seç.") : t("PDF okunamadı. Başka bir kaynak seç.");
    linkedPickerMessage(isPasswordError(error) ? t("Bu PDF parola korumalı.") : error?.message || t("PDF açılamadı."));
    console.warn("Source PDF picker failed:", error);
  }
}

function linkedPickerAlreadyAdded(session, page) {
  const target = workspaces.items.find(item => item.id === session.targetId);
  const file = session.file;
  return Boolean(target?.linkedPages?.some(ref =>
    ref.sourceWorkspaceId === session.sourceId && ref.sourceFileName === file?.name
    && ref.sourceSize === file.size && ref.sourceLastModified === file.lastModified
    && ref.page === page));
}

function toggleLinkedPickerPage(session, page, button, check) {
  if (!linkedPickerActive(session) || session.saving || !session.doc) return;
  if (session.selected.has(page)) session.selected.delete(page);
  else {
    const target = workspaces.items.find(item => item.id === session.targetId);
    const remaining = MAX_LINKED_PAGES - (target?.linkedPages?.length || 0);
    if (session.selected.size >= remaining) {
      linkedPickerMessage(t("Bu çalışma alanı en fazla {0} bağlantılı sayfa tutabilir.", MAX_LINKED_PAGES));
      return;
    }
    session.selected.add(page);
  }
  const selected = session.selected.has(page);
  button.setAttribute("aria-pressed", String(selected));
  check.hidden = !selected;
  button.setAttribute("aria-label", t("Sayfa {0}{1}", page, selected ? (" " + t("seçili")) : (" " + t("seç"))));
  updateLinkedPickerSelection(session);
}

function renderLinkedPickerPage(session, index) {
  if (!linkedPickerActive(session) || !session.doc) return;
  if (session.saving) return;
  const windowInfo = linkedPickerWindow(session.total, index, LINKED_PICKER_PAGE_SIZE);
  session.index = windowInfo.index;
  const epoch = ++session.renderEpoch;
  try { session.renderTask?.cancel(); } catch { /* Render finished */ }
  session.renderTask = null;
  const { first, last } = windowInfo;
  const fragment = document.createDocumentFragment();
  const previews = [];
  for (let pageNumber = first; pageNumber <= last; pageNumber++) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "linked-picker-page";
    const already = linkedPickerAlreadyAdded(session, pageNumber);
    const selected = session.selected.has(pageNumber);
    button.disabled = already;
    button.setAttribute("aria-pressed", String(selected));
    button.setAttribute("aria-label", t("Sayfa {0}{1}", pageNumber, already ? (" " + t("zaten ekli")) : selected ? (" " + t("seçili")) : (" " + t("seç"))));
    const { paper, placeholder } = linkedPickerPaper(t("Yükleniyor…"));
    const title = document.createElement("span");
    title.className = "linked-picker-page-number";
    title.textContent = t("Sayfa {0}{1}", pageNumber, already ? (" " + t("· Ekli")) : "");
    const check = document.createElement("span");
    check.className = "linked-picker-check";
    check.textContent = "✓";
    check.hidden = !selected;
    check.setAttribute("aria-hidden", "true");
    button.append(paper, title, check);
    if (!already) button.addEventListener("click", () => toggleLinkedPickerPage(session, pageNumber, button, check));
    previews.push({ pageNumber, paper, placeholder });
    fragment.append(button);
  }
  ui.linkedPagePickerGrid.replaceChildren(fragment);
  ui.linkedPickerPageLabel.textContent = t("{0} / {1} · Sayfa {2}–{3}", session.index + 1, windowInfo.groups, first, last);
  ui.linkedPickerPrev.disabled = session.index === 0;
  ui.linkedPickerNext.disabled = session.index >= windowInfo.groups - 1;
  updateLinkedPickerSelection(session);
  void renderLinkedPickerPagePreviews(session, previews, epoch);
}

async function renderLinkedPickerPagePreviews(session, entries, epoch) {
  const current = () => linkedPickerActive(session, epoch);
  for (const { pageNumber, paper, placeholder } of entries) {
    if (!current()) return;
    const cached = session.pageCache.get(pageNumber);
    if (cached) {
      const img = document.createElement("img");
      img.src = cached;
      img.alt = "";
      img.setAttribute("aria-hidden", "true");
      paper.replaceChildren(img);
      continue;
    }
    try {
      const page = await session.doc.getPage(pageNumber);
      if (!current()) return;
      const base = page.getViewport({ scale: 1 });
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      const scale = Math.max(.01, Math.min(
        Math.max(1, paper.clientWidth - 10) / base.width,
        Math.max(1, paper.clientHeight - 10) / base.height
      ));
      const viewport = page.getViewport({ scale: scale * ratio });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      canvas.style.width = Math.floor(viewport.width / ratio) + "px";
      canvas.style.height = Math.floor(viewport.height / ratio) + "px";
      canvas.setAttribute("aria-hidden", "true");
      const context = opaqueContext(canvas);
      if (!context) throw new Error(t("Canvas kullanılamıyor"));
      const task = page.render({ canvas, canvasContext: context, viewport });
      session.renderTask = task;
      await task.promise;
      if (session.renderTask === task) session.renderTask = null;
      if (!current()) return;
      paper.replaceChildren(canvas);
      if (session.pageCache.size >= 40) session.pageCache.delete(session.pageCache.keys().next().value);
      try { session.pageCache.set(pageNumber, canvas.toDataURL("image/webp", .72)); }
      catch { /* Rendered thumbnail remains visible. */ }
      page.cleanup();
    } catch (error) {
      if (!current()) return;
      console.warn("Page thumbnail failed:", error);
      placeholder.textContent = t("Önizleme yok");
    }
  }
}

function openAddLinkedPagesDialog() {
  const target = activeWorkspace(workspaces);
  disposeLinkedPicker();
  const sources = workspaces.items.filter(item => item.id !== target.id && item.fileName);
  const session = {
    targetId: target.id, closed: false, saving: false,
    sourceId: null, sourceEpoch: 0, renderEpoch: 0,
    file: null, task: null, doc: null, renderTask: null,
    total: 0, index: 0, selected: new Set(), pageCache: new Map(),
    covers: new Set(), sources: [],
  };
  linkedPickerSession = session;
  ui.linkedSourceGrid.replaceChildren();
  ui.linkedPagePickerGrid.replaceChildren();
  ui.linkedSelectionCount.textContent = t("0 sayfa seçili");
  ui.linkedSourceCount.textContent = sources.length + " PDF";
  ui.linkedPickerPageLabel.textContent = "—";
  ui.linkedPickerPrev.disabled = true;
  ui.linkedPickerNext.disabled = true;
  ui.confirmAddLinkedPages.disabled = true;
  ui.confirmAddLinkedPages.textContent = t("Sayfaları ekle (0)");
  const cards = [];
  for (const workspace of sources) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "linked-source-card";
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-label", t("W{0} PDF seç: {1}", workspace.id, workspace.fileName));
    const { paper, placeholder } = linkedPickerPaper(t("Önizleme…"));
    const label = document.createElement("span");
    label.className = "linked-source-card-label";
    label.textContent = "W" + workspace.id;
    const filename = document.createElement("span");
    filename.className = "linked-source-card-file";
    filename.textContent = workspace.fileName;
    filename.title = workspace.fileName;
    button.append(paper, label, filename);
    button.addEventListener("click", () => { void chooseLinkedPickerSource(session, workspace.id); });
    cards.push({ workspace, paper, button });
    ui.linkedSourceGrid.append(button);
  }
  session.sources = cards;
  if (!sources.length) {
    const empty = document.createElement("p");
    empty.className = "linked-picker-empty";
    empty.textContent = t("Diğer çalışma alanlarında kayıtlı PDF yok.");
    ui.linkedSourceGrid.append(empty);
  }
  const notice = document.createElement("p");
  notice.className = "linked-picker-empty";
  notice.textContent = sources.length
    ? t("Önce bir kaynak PDF kapağı seç.")
    : t("Önce başka bir çalışma alanına PDF ekle.");
  ui.linkedPagePickerGrid.append(notice);
  linkedPickerMessage(t("PDF kopyalanmaz. Seçtiğin sayfalar kaynak çalışma alanına bağlantı olarak eklenir."));
  ui.addLinkedPagesDialog.showModal();
  if (cards.length) cards[0].button.focus();
  else ui.closeAddLinkedPages.focus();
  void renderLinkedPickerCovers(session, cards);
}

async function confirmAddLinkedPages() {
  const session = linkedPickerSession;
  if (!session || !linkedPickerActive(session) || session.saving
    || !session.file || !session.selected.size) return;
  session.saving = true;
  ui.confirmAddLinkedPages.disabled = true;
  ui.closeAddLinkedPages.disabled = true;
  ui.cancelAddLinkedPages.disabled = true;
  linkedPickerMessage(t("Seçilen sayfalar doğrulanıyor…"));
  try {
    const stored = await loadWorkspacePdf(session.sourceId);
    const source = workspaces.items.find(item => item.id === session.sourceId);
    if (!linkedPickerActive(session) || !source || !stored ||
      source.fileName !== session.file.name || stored.name !== session.file.name
      || stored.size !== session.file.size || stored.lastModified !== session.file.lastModified) {
      throw new Error(t("Kaynak PDF silinmiş veya değiştirilmiş. Yeniden seç."));
    }
    const pages = [...session.selected].sort((a, b) => a - b);
    const next = addLinkedWorkspacePages(workspaces, {
      sourceWorkspaceId: session.sourceId, sourceFileName: stored.name,
      sourceSize: stored.size, sourceLastModified: stored.lastModified, pages,
    });
    if (next === workspaces) throw new Error(t("Sayfalar zaten eklenmiş veya çalışma alanı sınırına ulaşılmış."));
    const added = activeWorkspace(next).linkedPages.length - activeWorkspace(workspaces).linkedPages.length;
    if (added !== pages.length) throw new Error(t("Seçilen sayfaların tümü eklenemedi."));
    workspaces = next;
    persistWorkspaces();
    renderWorkspaceSidebar();
    ui.addLinkedPagesDialog.close();
    await openLinkedWorkspaceReader();
    showToast(t("{0} sayfa eklendi. Kaynak PDF kopyalanmadı.", added));
  } catch (error) {
    if (linkedPickerActive(session)) linkedPickerMessage(error?.message || t("Sayfalar eklenemedi."));
  } finally {
    session.saving = false;
    ui.closeAddLinkedPages.disabled = false;
    ui.cancelAddLinkedPages.disabled = false;
    if (linkedPickerActive(session)) updateLinkedPickerSelection(session);
  }
}

function cancelLibraryPreviews() {
  for (const task of libraryPreviewTasks) void task.destroy().catch(() => {});
  libraryPreviewTasks.clear();
}

function closeLibrary() {
  if (ui.libraryPage.hidden) return;
  libraryRequestId++;
  cancelLibraryPreviews();
  ui.libraryPage.hidden = true;
  ui.readerPage.hidden = false;
  // Browsers may drop the scroll offset of an element that was display: none.
  const saved = libraryReturn;
  libraryReturn = null;
  if (saved?.generation !== state.generation || !state.doc) return finishClosingLibrary();
  if (saved.page === state.current) {
    ui.viewer.scrollTop = saved.top;
    ui.viewer.scrollLeft = saved.left;
  } else {
    // The PDF finished loading behind the library; its saved page was never shown.
    goToPage(state.current, false);
  }
  finishClosingLibrary();
}

function finishClosingLibrary() {
  ui.libraryTitle.hidden = true;
  ui.app.classList.remove("library-open");
  ui.openLibrary.setAttribute("aria-current", "false");
}

function openLibraryPage() {
  if (presentation) return;
  libraryBagId = activeWorkspaceBagId(workspaces);
  closeSidebar();
  if (ui.libraryPage.hidden) {
    libraryReturn = { generation: state.generation, page: state.current, top: ui.viewer.scrollTop, left: ui.viewer.scrollLeft };
  }
  ui.readerPage.hidden = true;
  ui.libraryPage.hidden = false;
  ui.libraryTitle.hidden = false;
  ui.app.classList.add("library-open");
  ui.openLibrary.setAttribute("aria-current", "page");
  ui.libraryTitle.focus({ preventScroll: true });
  void refreshLibrary();
}

function createWorkspaceFromLibrary() {
  try { ensureWritable(); } catch (error) { showToast(error.message); return; }
  const next = addWorkspace(workspaces, libraryBagId);
  if (next === workspaces) return;
  cancelAllWork();
  workspaces = next;
  persistWorkspaces();
  applyWorkspaceView();
  renderWorkspaceSidebar();
  closeLibrary();
}

function releaseLibraryBookmarkPreviews() {
  const session = libraryBookmarkPreviewSession;
  libraryBookmarkPreviewSession = null;
  if (!session) return;
  session.cancelled = true;
  session.epoch++;
  try { session.renderTask?.cancel(); } catch { /* Already finished */ }
  if (session.loadingTask) void session.loadingTask.destroy().catch(() => {});
}

function currentLibraryBookmarkPreview(session, epoch) {
  return libraryBookmarkPreviewSession === session && !session.cancelled
    && session.epoch === epoch && ui.libraryBookmarksDialog.open;
}

function loadLibraryBookmarkDocument(session) {
  if (!session.documentPromise) {
    session.documentPromise = (async () => {
      const workspace = workspaces.items.find(item => item.id === session.workspaceId);
      if (isLinkedOnlyWorkspace(workspace)) {
        const virtualDoc = await openLinkedDocument({
          references: workspace.linkedPages, workspaces: workspaces.items,
          loadFile: loadWorkspacePdf, pdfjs, loadPdf: (file, data) => loadPdf(pdfjs, file, data),
          isCancelled: () => session.cancelled || libraryBookmarkPreviewSession !== session,
        });
        session.loadingTask = virtualDoc;
        return virtualDoc;
      }
      let file = workspaceFiles.get(session.workspaceId);
      if (!file || file.name !== session.fileName) file = await loadWorkspacePdf(session.workspaceId);
      if (session.cancelled || libraryBookmarkPreviewSession !== session) return null;
      if (!file || file.name !== session.fileName) throw new Error(t("PDF bulunamadı"));
      const data = await readFileBytes(file);
      if (session.cancelled || libraryBookmarkPreviewSession !== session) return null;
      const task = loadPdf(pdfjs, file, data);
      session.loadingTask = task;
      return task.promise;
    })();
  }
  return session.documentPromise;
}

async function drawLibraryBookmarkPreviews(session, previews, epoch) {
  const current = () => currentLibraryBookmarkPreview(session, epoch);
  try {
    const pdf = await loadLibraryBookmarkDocument(session);
    if (!current() || !pdf) return;
    for (const { pageNumber, frame, placeholder } of previews) {
      if (!current()) return;
      if (pageNumber > pdf.numPages) {
        placeholder.textContent = t("Sayfa bulunamadı");
        continue;
      }
      const cached = session.cache.get(pageNumber);
      if (cached) {
        const img = document.createElement("img");
        img.src = cached;
        img.alt = "";
        img.setAttribute("aria-hidden", "true");
        frame.replaceChildren(img);
        continue;
      }
      try {
        const page = await pdf.getPage(pageNumber);
        if (!current()) return;
        const base = page.getViewport({ scale: 1 });
        const scale = Math.max(0.01, Math.min(
          Math.max(1, frame.clientWidth - 12) / base.width,
          Math.max(1, frame.clientHeight - 12) / base.height
        ));
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: scale * pixelRatio });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        canvas.style.width = `${Math.floor(viewport.width / pixelRatio)}px`;
        canvas.style.height = `${Math.floor(viewport.height / pixelRatio)}px`;
        canvas.setAttribute("aria-hidden", "true");
        const canvasContext = opaqueContext(canvas);
        if (!canvasContext) throw new Error("Canvas context unavailable");
        const task = page.render({ canvas, canvasContext, viewport });
        session.renderTask = task;
        await task.promise;
        if (session.renderTask === task) session.renderTask = null;
        if (!current()) return;
        frame.replaceChildren(canvas);
        if (session.cache.size >= 20) session.cache.delete(session.cache.keys().next().value);
        try { session.cache.set(pageNumber, canvas.toDataURL("image/webp", 0.8)); }
        catch { /* Thumbnail is still visible without a cache entry. */ }
        page.cleanup();
      } catch (error) {
        if (!current()) return;
        console.warn("Bookmark thumbnail render failed:", error);
        placeholder.textContent = t("Önizleme yok");
      }
    }
  } catch (error) {
    if (!current()) return;
    console.warn("Bookmark PDF preview failed:", error);
    for (const entry of previews) {
      if (entry.frame.contains(entry.placeholder)) entry.placeholder.textContent = isPasswordError(error) ? t("Parola korumalı") : t("PDF önizlemesi açılamadı");
    }
  }
}

function openLibraryBookmarkModal(workspaceId) {
  const workspace = workspaces.items.find((entry) => entry.id === workspaceId);
  if (!workspace || ui.libraryPage.hidden) return;
  releaseLibraryBookmarkPreviews();
  libraryBookmarkWorkspaceId = workspaceId;
  libraryBookmarkPageIndex = 0;
  libraryBookmarkPreviewSession = {
    workspaceId, fileName: workspaceDocumentName(workspace), cancelled: false,
    epoch: 0, documentPromise: null, loadingTask: null,
    renderTask: null, cache: new Map(),
  };
  ui.libraryBookmarksDialog.showModal();
  renderLibraryBookmarkModal();
  ui.closeLibraryBookmarks.focus();
}

function renderLibraryBookmarkModal() {
  const workspace = workspaces.items.find((entry) => entry.id === libraryBookmarkWorkspaceId);
  if (!workspace) return;
  const session = libraryBookmarkPreviewSession;
  const epoch = session ? ++session.epoch : 0;
  try { session?.renderTask?.cancel(); } catch { /* Already finished */ }
  if (session) session.renderTask = null;

  const summary = libraryBookmarkSummary(workspace);
  const current = paginateLibraryBookmarkPages(summary.pages, libraryBookmarkPageIndex);
  libraryBookmarkPageIndex = current.pageIndex;
  ui.libraryBookmarksTitle.textContent = t("W{0} · Yer imleri", workspace.id);
  ui.libraryBookmarksSummary.textContent =
    t("{0} yer imi · {1} sayfa{2}", summary.count, summary.pages.length, workspace.fileName ? ` · ${workspace.fileName}` : "");

  const fragment = document.createDocumentFragment();
  const previews = [];
  if (!current.items.length) {
    const empty = document.createElement("p");
    empty.className = "library-bookmark-empty";
    empty.textContent = t("Bu çalışma alanında kayıtlı sayfa veya metin yer imi bulunmuyor.");
    fragment.append(empty);
  }
  for (const group of current.items) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "library-bookmark-destination";
    button.setAttribute("aria-label", t("W{0} PDF'sinde sayfa {1} aç", workspace.id, group.page));
    const frame = document.createElement("span");
    frame.className = "library-bookmark-preview";
    const placeholder = document.createElement("span");
    placeholder.className = "library-bookmark-preview-placeholder";
    placeholder.textContent = t("Yükleniyor…");
    frame.append(placeholder);
    previews.push({ pageNumber: group.page, frame, placeholder });

    const details = document.createElement("span");
    details.className = "library-bookmark-details";
    const title = document.createElement("strong");
    title.textContent = t("Sayfa {0}", group.page);
    const subtitle = document.createElement("small");
    const parts = [];
    if (group.pageBookmarks) parts.push(t("{0} sayfa yer imi", group.pageBookmarks));
    if (group.textNotes) parts.push(t("{0} metin yer imi", group.textNotes));
    subtitle.textContent = parts.join(" · ");
    details.append(title, subtitle);
    if (group.preview) {
      const snippet = document.createElement("span");
      snippet.className = "library-bookmark-snippet";
      snippet.textContent = group.preview;
      details.append(snippet);
    }
    button.append(frame, details);
    button.addEventListener("click", () => {
      void navigateToLibraryBookmark(workspace.id, workspaceDocumentName(workspace), group.page);
    });
    fragment.append(button);
  }
  ui.libraryBookmarkPages.replaceChildren(fragment);
  ui.libraryBookmarkPaginationLabel.textContent = `${current.pageIndex + 1} / ${current.totalPages}`;
  ui.libraryBookmarkPrev.disabled = current.pageIndex === 0;
  ui.libraryBookmarkNext.disabled = current.pageIndex >= current.totalPages - 1;
  if (session && previews.length) void drawLibraryBookmarkPreviews(session, previews, epoch);
}

async function navigateToLibraryBookmark(workspaceId, fileName, page) {
  const workspace = workspaces.items.find((entry) => entry.id === workspaceId);
  if (!workspace || !fileName || workspaceDocumentName(workspace) !== fileName
    || !libraryBookmarkSummary(workspace).pages.some((item) => item.page === page)) {
    showToast(t("Yer imi artık mevcut değil. Kitaplığı yeniden açıp kontrol et."));
    return;
  }
  ui.libraryBookmarksDialog.close();
  closeLibrary();
  const alreadyLoaded = workspaces.activeId === workspaceId
    && Boolean(state.doc) && workspaceDocumentName(activeWorkspace(workspaces)) === fileName;
  if (workspaces.activeId !== workspaceId) {
    cancelAllWork();
    workspaces = switchWorkspace(workspaces, workspaceId);
    persistWorkspaces();
    applyWorkspaceView();
    renderWorkspaceSidebar();
  }
  if (ui.workspaceSidebar.classList.contains("is-open")) closeSidebar();
  if (!alreadyLoaded) await restoreWorkspacePdf(workspaceId);
  if (workspaces.activeId !== workspaceId || !state.doc ||
    workspaceDocumentName(activeWorkspace(workspaces)) !== fileName || page > state.pageCount) {
    showToast(t("PDF veya istenen sayfa açılamadı. Dosyayı yeniden açman gerekebilir."));
    return;
  }
  setThumbnailMode("pages");
  const generation = state.generation;
  requestAnimationFrame(() => {
    if (generation === state.generation && workspaces.activeId === workspaceId && state.doc) {
      goToPage(page, false);
    }
  });
}

function buildLibraryWorkspaceCards(records) {
  const byWorkspace = new Map(records.filter((record) => !record.orphan)
    .map((record) => [record.workspaceId, record]));
  const previews = [];
  const fragment = document.createDocumentFragment();
  renderLibraryBagControls();
  ui.libraryWorkspaceCount.textContent = `${workspacesInBag(workspaces, libraryBagId).length} / ${MAX_WORKSPACES}`;

  for (const slot of libraryWorkspaceSlots(workspaces, MAX_WORKSPACES, libraryBagId)) {
    const { workspace } = slot;
    const record = workspace ? byWorkspace.get(workspace.id) : null;
    const card = document.createElement("div");
    card.className = "library-workspace-card";
    const select = document.createElement("button");
    select.type = "button";
    select.className = "library-workspace-select";
    if (!workspace) card.classList.add("is-uncreated");
    if (workspace && workspace.id === workspaces.activeId) card.classList.add("is-active");
    const label = workspace
      ? t("W{0}: {1} çalışma alanını aç", workspace.id, workspace.fileName || t("Boş çalışma alanı"))
      : t("Yeni çalışma alanı oluştur (W{0})", slot.id);
    select.setAttribute("aria-label", label);
    select.title = label;

    const preview = document.createElement("div");
    preview.className = "library-workspace-preview";
    const placeholder = document.createElement("span");
    placeholder.className = "library-workspace-placeholder";
    const symbol = document.createElement("span");
    symbol.className = "symbol";
    const linkedCount = workspace?.linkedPages?.length || 0;
    symbol.textContent = record ? "PDF" : linkedCount ? "↗" : workspace?.fileName ? "!" : workspace ? "→" : "+";
    const message = document.createElement("span");
    message.className = "message";
    message.textContent = record ? t("Önizleme…") :
      linkedCount ? t("{0} ek sayfa", linkedCount) :
      workspace?.fileName ? t("PDF kaydı bulunamadı") : workspace ? t("Çalışma alanını aç") : t("Yeni çalışma alanı");
    placeholder.append(symbol, message);
    preview.append(placeholder);

    if (record) {
      const cached = libraryPreviewCache.get(record.workspaceId);
      if (cached && cached.name === record.name && cached.size === record.size
        && cached.lastModified === record.lastModified) {
        const image = document.createElement("img");
        image.src = cached.src;
        image.alt = "";
        image.setAttribute("aria-hidden", "true");
        placeholder.hidden = true;
        preview.append(image);
      } else {
        const canvas = document.createElement("canvas");
        canvas.hidden = true;
        canvas.setAttribute("aria-hidden", "true");
        preview.append(canvas);
        previews.push({ canvas, placeholder, record });
      }
    }
    const footer = document.createElement("div");
    footer.className = "library-workspace-meta";
    const title = document.createElement("div");
    title.className = "library-workspace-name";
    const workspaceName = document.createElement("strong");
    workspaceName.textContent = `W${slot.id}`;
    const size = document.createElement("small");
    size.textContent = record ? formatBytes(record.size) :
      workspace ? (linkedCount ? t("{0} ek sayfa", linkedCount) : "") : "";
    title.append(workspaceName, size);
    const filename = document.createElement("span");
    filename.className = "library-workspace-file";
    filename.textContent = record?.name || workspace?.fileName
      || (workspace ? (linkedCount ? t("Bağlantılı PDF sayfaları") : t("Boş çalışma alanı")) : "");
    filename.title = filename.textContent;
    footer.append(title, filename);
    select.append(preview);
    if (workspace) select.append(footer);
    select.addEventListener("click", () => {
      // Navigation never chooses an import method. The empty reader lets users
      // choose between a local PDF and pages from another workspace.
      if (!workspace) createWorkspaceFromLibrary();
      else changeWorkspace(workspace.id);
    });
    card.append(select);
    if (workspace) {
      const { count } = libraryBookmarkSummary(workspace);
      const badge = document.createElement("button");
      badge.type = "button";
      badge.className = "library-bookmark-badge";
      badge.hidden = count === 0;
      badge.textContent = String(count);
      badge.setAttribute("aria-label", t("W{0}: {1} yer imi, listeyi aç", workspace.id, count));
      badge.title = t("{0} yer imi · Sayfalara git", count);
      badge.addEventListener("click", () => openLibraryBookmarkModal(workspace.id));
      card.append(badge);
      if (workspaceBags(workspaces).length > 1) {
        const move = document.createElement("button");
        move.type = "button";
        move.className = "library-workspace-move";
        move.textContent = "⇄";
        move.title = t("W{0}: Başka çantaya taşı", workspace.id);
        move.setAttribute("aria-label", move.title);
        move.addEventListener("click", () => askMoveWorkspaceToBag(workspace.id));
        card.append(move);
      }
    }
    fragment.append(card);
  }
  ui.libraryWorkspaceGrid.replaceChildren(fragment);
  return previews;
}

/* First-page previews are generated on demand without persisting another copy
   of the PDF; at most two PDF.js instances are active at once. */
async function renderLibraryPreview({ record, canvas, placeholder }, requestId) {
  let loadingTask = null;
  const isCurrent = () => requestId === libraryRequestId && !ui.libraryPage.hidden;
  try {
    let file = workspaceFiles.get(record.workspaceId);
    if (!file || file.name !== record.name || file.size !== record.size) {
      file = await loadWorkspacePdf(record.workspaceId);
    }
    if (!file || !isCurrent() || file.name !== record.name || file.size !== record.size) return;
    const bytes = await readFileBytes(file);
    if (!isCurrent()) return;
    loadingTask = loadPdf(pdfjs, file, bytes);
    libraryPreviewTasks.add(loadingTask);
    const pdf = await loadingTask.promise;
    if (!isCurrent()) return;
    const page = await pdf.getPage(1);
    if (!isCurrent()) return;
    const frame = canvas.parentElement;
    const size = page.getViewport({ scale: 1 });
    const scale = Math.max(0.01, Math.min(
      Math.max(40, frame.clientWidth - 14) / size.width,
      Math.max(50, frame.clientHeight - 12) / size.height,
    ));
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale: scale * pixelRatio });
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    canvas.style.width = `${Math.floor(viewport.width / pixelRatio)}px`;
    canvas.style.height = `${Math.floor(viewport.height / pixelRatio)}px`;
    const canvasContext = opaqueContext(canvas);
    if (!canvasContext) throw new Error(t("Canvas kullanılamıyor"));
    await page.render({ canvas, canvasContext, viewport }).promise;
    if (!isCurrent()) return;
    canvas.hidden = false;
    placeholder.hidden = true;
    try {
      libraryPreviewCache.set(record.workspaceId, {
        name: record.name, size: record.size, lastModified: record.lastModified,
        src: canvas.toDataURL("image/png"),
      });
    } catch { /* A failed cache export must never hide a successfully drawn thumbnail. */ }
  } catch (error) {
    if (isCurrent()) {
      console.warn("Kitaplık preview failed:", error);
      placeholder.querySelector(".message").textContent = isPasswordError(error) ? t("Parola korumalı") : t("Önizleme yok");
    }
  } finally {
    if (loadingTask) {
      libraryPreviewTasks.delete(loadingTask);
      try { await loadingTask.destroy(); } catch { /* Already cancelled or disposed. */ }
    }
  }
}

function startLibraryPreviews(previews, requestId) {
  let next = 0;
  async function worker() {
    while (requestId === libraryRequestId && !ui.libraryPage.hidden && next < previews.length) {
      const preview = previews[next++];
      await renderLibraryPreview(preview, requestId);
    }
  }
  for (let index = 0; index < Math.min(2, previews.length); index++) void worker();
}

function makeLibraryPdfRow(record) {
  const row = document.createElement("article");
  row.className = "library-file";
  const icon = document.createElement("span");
  icon.className = "library-file-icon";
  icon.textContent = "PDF";
  icon.setAttribute("aria-hidden", "true");
  const details = document.createElement("div");
  details.className = "library-file-details";
  const name = document.createElement("strong");
  name.textContent = record.name || t("Adsız PDF");
  name.title = record.name;
  const meta = document.createElement("small");
  meta.textContent = `${formatBytes(record.size)} · ${record.orphan
    ? (record.workspace ? t("W{0} · ilişkisiz kayıt", record.workspaceId) : t("W{0} · çalışma alanı silinmiş", record.workspaceId))
    : t("W{0} · çalışma alanına bağlı", record.workspaceId)}`;
  details.append(name, meta);
  const status = document.createElement("span");
  status.className = "library-file-status" + (record.orphan ? " is-orphan" : "");
  status.textContent = record.orphan ? t("Sahipsiz") : t("Kullanımda");
  row.append(icon, details, status);
  if (record.orphan) {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "library-remove";
    remove.textContent = t("Sil");
    remove.setAttribute("aria-label", t("{0} dosyasını sil", record.name || t("Adsız PDF")));
    remove.addEventListener("click", () => askDeleteLibraryPdf(record));
    row.append(remove);
  }
  return row;
}

function showLibraryOrphans(shown) {
  ui.libraryOrphans.hidden = !shown;
  ui.libraryList.hidden = !shown;
}

async function refreshLibrary() {
  const requestId = ++libraryRequestId;
  cancelLibraryPreviews();
  ui.libraryList.setAttribute("aria-busy", "true");
  ui.libraryWorkspaceGrid.setAttribute("aria-busy", "true");
  void updateLibraryStorage(requestId);
  try {
    const records = await listWorkspacePdfs();
    if (requestId !== libraryRequestId) return;
    const classified = classifyLibraryPdfs(records, workspaces.items);
    const pdfBytes = classified.reduce((total, record) => total + record.size, 0);
    const orphans = classified.filter((record) => record.orphan)
      .sort((a, b) => a.name.localeCompare(b.name, locale));
    const orphanBytes = orphans.reduce((total, record) => total + record.size, 0);
    ui.librarySummary.textContent = `${classified.length} PDF · ${formatBytes(pdfBytes)}`;
    ui.libraryOrphanCount.textContent = `${orphans.length} · ${formatBytes(orphanBytes)}`;

    const previews = buildLibraryWorkspaceCards(classified);
    showLibraryOrphans(orphans.length > 0);
    ui.libraryList.replaceChildren(...orphans.map(makeLibraryPdfRow));
    startLibraryPreviews(previews, requestId);
  } catch (error) {
    if (requestId !== libraryRequestId) return;
    console.warn("Kitaplık load failed:", error);
    buildLibraryWorkspaceCards([]);
    ui.librarySummary.textContent = t("PDF kayıtları okunamadı");
    ui.libraryOrphanCount.textContent = "—";
    showLibraryOrphans(true);
    ui.libraryList.textContent = t("Sahipsiz PDF'ler okunamadı. Tarayıcı depolama izinlerini kontrol edip yeniden dene.");
  } finally {
    if (requestId === libraryRequestId) {
      ui.libraryList.setAttribute("aria-busy", "false");
      ui.libraryWorkspaceGrid.setAttribute("aria-busy", "false");
    }
  }
}

/** Only speaks up when there is something to do: little space, or records the browser may delete. */
async function updateLibraryStorage(requestId) {
  try {
    const { usage, quota } = await navigator.storage.estimate();
    const persisted = await navigator.storage.persisted();
    if (requestId !== libraryRequestId) return;
    const low = quota > 0 && usage / quota >= 0.8;
    ui.libraryStorageWarning.hidden = !low;
    ui.libraryStorageWarning.textContent = low ? t("Depolama alanı azalıyor: {0} / {1}", formatBytes(usage), formatBytes(quota)) : "";
    ui.libraryPersist.hidden = persisted;
  } catch (error) {
    console.warn("Storage state unavailable:", error);
  }
}

function askDeleteLibraryPdf(record) {
  if (!record.orphan || ui.libraryPage.hidden) return;
  pendingLibraryDeletion = record;
  ui.deleteLibraryPdfName.textContent = record.name || t("Adsız PDF");
  ui.deleteLibraryPdfDialog.showModal();
}

async function confirmDeleteLibraryPdf() {
  const record = pendingLibraryDeletion;
  if (!record) return;
  ui.confirmDeleteLibraryPdf.disabled = true;
  ui.cancelDeleteLibraryPdf.disabled = true;
  ui.cancelDeleteLibraryPdfTop.disabled = true;
  try {
    // Check both in-memory and saved workspace metadata immediately before removal.
    // Never remove a PDF that became associated with a workspace meanwhile.
    await waitForWorkspaceSaves();
    if (await deleteOrphanPdfSafe(record)) {
      const cached = workspaceFiles.get(record.workspaceId);
      if (cached?.name === record.name && cached.size === record.size) workspaceFiles.delete(record.workspaceId);
      libraryPreviewCache.delete(record.workspaceId);
      showToast(t("Sahipsiz PDF silindi."));
    } else {
      showToast(t("PDF değişmiş veya zaten silinmiş; kayıtlar yeniden okunuyor."));
    }
    ui.deleteLibraryPdfDialog.close();
    await refreshLibrary();
  } catch (error) {
    console.warn("Orphan PDF delete failed:", error);
    showToast(t("PDF silinemedi. Depolama izinlerini kontrol et."));
  } finally {
    ui.confirmDeleteLibraryPdf.disabled = false;
    ui.cancelDeleteLibraryPdf.disabled = false;
    ui.cancelDeleteLibraryPdfTop.disabled = false;
  }
}

ui.menu.addEventListener("click", () => {
  if (ui.workspaceSidebar.classList.contains("is-open")) closeSidebar();
  else openSidebar();
});
ui.closeSidebar.addEventListener("click", closeSidebar);
ui.sidebarBackdrop.addEventListener("click", closeSidebar);
ui.emptyOpen.addEventListener("click", () => askToOpen());
ui.openLibrary.addEventListener("click", openLibraryPage);
ui.emptyAddPages.addEventListener("click", openAddLinkedPagesDialog);
ui.addPagesToolbar.addEventListener("click", openAddLinkedPagesDialog);
ui.closeAddLinkedPages.addEventListener("click", () => ui.addLinkedPagesDialog.close());
ui.cancelAddLinkedPages.addEventListener("click", () => ui.addLinkedPagesDialog.close());
ui.confirmAddLinkedPages.addEventListener("click", () => { void confirmAddLinkedPages(); });
ui.linkedPickerPrev.addEventListener("click", () => {
  if (linkedPickerSession) renderLinkedPickerPage(linkedPickerSession, linkedPickerSession.index - 1);
});
ui.linkedPickerNext.addEventListener("click", () => {
  if (linkedPickerSession) renderLinkedPickerPage(linkedPickerSession, linkedPickerSession.index + 1);
});
ui.addLinkedPagesDialog.addEventListener("close", disposeLinkedPicker);
ui.addLinkedPagesDialog.addEventListener("cancel", (event) => {
  if (linkedPickerSession?.saving) event.preventDefault();
});
ui.closeLibraryBookmarks.addEventListener("click", () => ui.libraryBookmarksDialog.close());
ui.libraryBookmarksDialog.addEventListener("close", () => {
  releaseLibraryBookmarkPreviews();
  libraryBookmarkWorkspaceId = null;
});
ui.libraryBookmarkPrev.addEventListener("click", () => {
  libraryBookmarkPageIndex--;
  renderLibraryBookmarkModal();
});
ui.libraryBookmarkNext.addEventListener("click", () => {
  libraryBookmarkPageIndex++;
  renderLibraryBookmarkModal();
});
let backupBusy = false;
function setBackupBusy(busy, status) {
  backupBusy = busy;
  ui.backupExport.disabled = busy;
  ui.backupImport.disabled = busy;
  ui.integrityRefresh.disabled = busy;
  if (status) ui.backupStatus.textContent = status;
}
async function refreshIntegrityReport() {
  try {
    await waitForWorkspaceSaves();
    const report = await inspectWorkspaceIntegrity(workspaces, await getAllStoredPdfs());
    const bits = [];
    bits.push(t("{0} eksik PDF", report.missing.length));
    bits.push(t("{0} sahipsiz kayıt", report.orphan.length));
    bits.push(t("{0} bozuk sayfa bağlantısı", report.brokenLinks.length));
    ui.integrityStatus.textContent = t("Depolama denetimi: {0}", bits.join(" · "));
    ui.manageBrokenLinks.hidden = report.brokenLinks.length === 0;
    if (report.missing.length || report.brokenLinks.length) {
      ui.integrityStatus.textContent += (" " + t("· Kaynaklar silinmiş/değişmiş olabilir; yer imleri silinmedi."));
    }
  } catch (error) {
    ui.manageBrokenLinks.hidden = true;
    ui.integrityStatus.textContent = t("Denetim yapılamadı: {0}", error?.message || error);
  }
}

async function renderBrokenLinks() {
  await waitForWorkspaceSaves();
  const broken = stalePageLinks(workspaces, await listWorkspacePdfs());
  ui.brokenLinksList.replaceChildren();
  ui.manageBrokenLinks.hidden = broken.length === 0;
  if (!broken.length) {
    const empty = document.createElement("p");
    empty.textContent = t("Geçersiz kaynak bağlantısı kalmadı.");
    ui.brokenLinksList.append(empty);
    return;
  }
  for (const link of broken) {
    const row = document.createElement("div");
    row.className = "broken-link-row";
    const detail = document.createElement("span");
    detail.textContent = t("W{0} ← W{1}, sayfa {2} · {3}", link.targetWorkspaceId, link.sourceWorkspaceId, link.page, link.sourceFileName);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary-button";
    remove.textContent = t("Bağlantıyı kaldır");
    remove.addEventListener("click", async () => {
      if (!await confirmAction({
        eyebrow: t("BAĞLANTIYI KALDIR"), danger: true, confirmLabel: t("Evet, kaldır"),
        title: t("Sayfa bağlantısı kaldırılsın mı?"),
        message: t("W{0} içindeki W{1} sayfa {2} bağlantısı kaldırılacak. Bu derleme sayfasına bağlı yer imleri ve metin vurguları da kaldırılacak. Kaynak PDF'ye dokunulmaz.", link.targetWorkspaceId, link.sourceWorkspaceId, link.page),
      })) return;
      remove.disabled = true;
      try {
        await waitForWorkspaceSaves();
        // Recheck actual storage: never delete a link whose source was repaired.
        if (!stalePageLinks(workspaces, await listWorkspacePdfs())
          .some(item => item.targetWorkspaceId === link.targetWorkspaceId && item.referenceId === link.referenceId)) {
          showToast(t("Bağlantı artık geçerli veya başka sekmede değişti; silinmedi."));
          return;
        }
        const next = removeWorkspaceLinkedPage(workspaces, link.targetWorkspaceId, link.referenceId);
        if (next !== workspaces) {
          workspaces = next;
          await persistWorkspaces();
          renderWorkspaceSidebar();
          if (workspaces.activeId === link.targetWorkspaceId) {
            cancelAllWork();
            await restoreWorkspacePdf(workspaces.activeId);
          }
        }
        await renderBrokenLinks();
        void refreshIntegrityReport();
      } catch (error) {
        console.error("Broken link removal failed:", error);
        showToast(t("Bağlantı kaldırılamadı: {0}", error.message));
      } finally { remove.disabled = false; }
    });
    row.append(detail, remove);
    ui.brokenLinksList.append(row);
  }
}
ui.manageBrokenLinks.addEventListener("click", () => {
  ui.brokenLinksDialog.showModal();
  void renderBrokenLinks().catch(error => {
    ui.brokenLinksList.textContent = t("Bağlantılar listelenemedi: {0}", error.message);
  });
});
ui.closeBrokenLinks.addEventListener("click", () => ui.brokenLinksDialog.close());
async function renderSourceRelations() {
  const snapshot = await readWorkspaceBundle();
  const stale = stalePageLinks(snapshot.state, snapshot.records);
  const broken = new Set(stale.map(item => JSON.stringify([item.targetWorkspaceId, item.referenceId])));
  const grouped = new Map();
  for (const workspace of snapshot.state.items) {
    for (const reference of workspace.linkedPages || []) {
      const key = JSON.stringify([reference.sourceWorkspaceId, workspace.id, reference.sourceFileName,
        reference.sourceSize, reference.sourceLastModified]);
      if (!grouped.has(key)) grouped.set(key, {
        sourceWorkspaceId: reference.sourceWorkspaceId, targetWorkspaceId: workspace.id,
        name: reference.sourceFileName, pages: [], broken: 0,
      });
      const entry = grouped.get(key);
      entry.pages.push(reference.page);
      if (broken.has(JSON.stringify([workspace.id, reference.id]))) entry.broken++;
    }
  }
  const container = document.createDocumentFragment();
  if (!grouped.size) {
    const empty = document.createElement("p");
    empty.textContent = t("Başka çalışma alanlarından kullanılan PDF sayfası bulunmuyor.");
    container.append(empty);
  }
  for (const group of grouped.values()) {
    const row = document.createElement("div");
    row.className = "source-relation-row";
    const info = document.createElement("div");
    const heading = document.createElement("strong");
    heading.textContent = t("W{0} → W{1} · {2} sayfa", group.sourceWorkspaceId, group.targetWorkspaceId, group.pages.length);
    const details = document.createElement("small");
    const label = group.broken ? (" " + t("· {0} kaynak bağlantısı geçersiz", group.broken)) : (" " + t("· kaynak geçerli"));
    details.textContent = t("{0} · kaynak sayfalar: {1}{2}{3}", group.name, group.pages.slice(0, 16).join(", "), group.pages.length > 16 ? "…" : "", label);
    info.append(heading, details);
    const target = document.createElement("button");
    target.type = "button";
    target.className = "secondary-button";
    target.textContent = t("W{0} aç", group.targetWorkspaceId);
    target.addEventListener("click", () => {
      ui.sourceRelationsDialog.close();
      changeWorkspace(group.targetWorkspaceId);
    });
    row.append(info, target);
    container.append(row);
  }
  ui.sourceRelationsList.replaceChildren(container);
}
ui.showSourceRelations.addEventListener("click", () => {
  ui.sourceRelationsDialog.showModal();
  ui.sourceRelationsList.textContent = t("Kaynak ilişkileri kontrol ediliyor…");
  void renderSourceRelations().catch(error => {
    ui.sourceRelationsList.textContent = t("Kaynaklar okunamadı: {0}", error.message);
  });
});
ui.closeSourceRelations.addEventListener("click", () => ui.sourceRelationsDialog.close());

ui.exportLinkedPdf.addEventListener("click", async () => {
  const snapshot = activeWorkspace(workspaces);
  if (!isLinkedOnlyWorkspace(snapshot) || !snapshot.linkedPages.length || linkedExportBusy) return;
  linkedExportBusy = true;
  ui.exportLinkedPdf.disabled = true;
  ui.exportLinkedPdf.textContent = t("PDF hazırlanıyor…");
  const generation = state.generation;
  const revision = workspaceRevision;
  try {
    await waitForWorkspaceSaves();
    const latest = await readWorkspaceData();
    if (latest.revision !== workspaceRevision) throw new Error(t("Çalışma alanı başka sekmede değişti. Önce sayfayı yenile."));
    const bytes = await exportLinkedPages({
      workspace: snapshot, workspaces: latest.state.items, loadFile: loadWorkspacePdf,
      notes: snapshot.notes.filter(note => note.fileName === workspaceDocumentName(snapshot)),
      isCancelled: () => state.generation !== generation || workspaceRevision !== revision
        || activeWorkspace(workspaces)?.id !== snapshot.id,
      onProgress({ completed, total }) {
        ui.exportLinkedPdf.textContent = t("{0}/{1} hazırlanıyor…", completed, total);
        ui.status.textContent = t("PDF dışa aktarılıyor: {0}/{1} sayfa", completed, total);
      },
    });
    const blob = new Blob([bytes], { type: "application/pdf" });
    const safe = snapshot.name.replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(0, 70) || `W${snapshot.id}`;
    if (!await saveFile(blob, safe + t("-sayfalar.pdf"))) return;
    showToast(t("{0} sayfalık gerçek PDF hazır. Kaynak PDF'ler değiştirilmedi.", snapshot.linkedPages.length));
  } catch (error) {
    console.warn("Linked PDF export failed:", error);
    showToast(t("PDF dışa aktarılamadı: {0}", error?.message || error));
  } finally {
    linkedExportBusy = false;
    ui.exportLinkedPdf.textContent = t("PDF dışa aktar");
    renderWorkspaceSidebar();
  }
});

ui.integrityRefresh.addEventListener("click", () => { void refreshIntegrityReport(); });
ui.backupExport.addEventListener("click", async () => {
  if (backupBusy) return;
  setBackupBusy(true, t("PDF'ler ve yer imleri yedekleniyor…"));
  try {
    await waitForWorkspaceSaves();
    const snapshot = await readWorkspaceBundle();
    if (snapshot.revision !== workspaceRevision) throw new Error(t("Başka sekmede kayıt değişmiş. Önce sayfayı yenile."));
    // A backup holds every PDF, also those the app only links to on the disk.
    const records = [];
    const notFound = [];
    for (const record of snapshot.records) {
      if (!record.link) { records.push(record); continue; }
      try {
        const file = await loadWorkspacePdf(record.workspaceId);
        records.push({ ...record, lastModified: file.lastModified, blob: file });
      } catch (error) {
        if (!(error instanceof MissingLinkedPdfError)) throw error;
        notFound.push(record.name);
      }
    }
    const blob = await createWorkspaceBackup(snapshot.state, records);
    if (!await saveFile(blob, `pdf-workspace-${new Date().toISOString().slice(0, 10)}.pdfworkspace`)) {
      ui.backupStatus.textContent = t("Yedekleme iptal edildi.");
      return;
    }
    ui.backupStatus.textContent = t("Yedek hazır · {0} PDF · {1} çalışma alanı · {2}", records.length, snapshot.state.items.length, formatBytes(blob.size))
      + (notFound.length ? " · " + t("Diskte bulunamayan PDF'ler yedeğe girmedi: {0}", notFound.join(", ")) : "");
  } catch (error) {
    console.warn("Workspace backup failed:", error);
    ui.backupStatus.textContent = t("Yedekleme başarısız: {0}", error?.message || error);
  } finally { setBackupBusy(false); }
});
ui.backupImport.addEventListener("click", () => {
  if (!backupBusy) { ui.backupFile.value = ""; ui.backupFile.click(); }
});
ui.backupFile.addEventListener("change", async () => {
  const file = ui.backupFile.files?.[0];
  ui.backupFile.value = "";
  if (!file || backupBusy) return;
  setBackupBusy(true, t("Yedek dosyası ve PDF bütünlükleri doğrulanıyor…"));
  try {
    const parsed = await parseWorkspaceBackup(file);
    const report = await inspectWorkspaceIntegrity(parsed.state, parsed.records);
    const problems = report.missing.length + report.brokenLinks.length;
    const warning = problems ? (t("Yedekte {0} eksik veya bozuk kaynak bağlantısı var.", problems) + "\n") : "";
    if (!await confirmAction({
      eyebrow: t("YEDEĞİ GERİ YÜKLE"), danger: true, confirmLabel: t("Evet, geri yükle"),
      title: t("Mevcut veriler değiştirilsin mi?"),
      message: t("{0} çalışma alanı ve {1} PDF geri yüklenecek.\n{2}MEVCUT TÜM ÇALIŞMA ALANLARI, PDF'LER VE YER İMLERİ DEĞİŞTİRİLECEK.\nDevam etmeden mevcut verilerini ayrıca yedeklediğinden emin misin?", parsed.state.items.length, parsed.records.length, warning),
    })) {
      ui.backupStatus.textContent = t("Geri yükleme iptal edildi. Mevcut veriler korunuyor.");
      return;
    }
    await waitForWorkspaceSaves();
    const revision = await restoreWorkspaceBackup(parsed, workspaceRevision);
    cancelAllWork();
    workspaces = parsed.state;
    libraryBagId = activeWorkspaceBagId(workspaces);
    persistedWorkspaces = parsed.state;
    workspaceRevision = revision;
    workspaceFiles.clear();
    libraryPreviewCache.clear();
    // Workspace ids now belong to the restored PDFs.
    try { localStorage.removeItem(RECENT_OPENS_KEY); } catch { /* Storage blocked */ }
    broadcastWorkspaceRevision();
    applyWorkspaceView();
    renderWorkspaceSidebar();
    await refreshLibrary();
    await restoreWorkspacePdf(workspaces.activeId);
    ui.backupStatus.textContent = t("Yedek geri yüklendi · {0} PDF, {1} çalışma alanı", parsed.records.length, parsed.state.items.length);
    void refreshIntegrityReport();
  } catch (error) {
    console.warn("Backup import failed:", error);
    ui.backupStatus.textContent = t("Geri yükleme başarısız; önceki kayıtlar korundu: {0}", error?.message || error);
  } finally { setBackupBusy(false); }
});

document.addEventListener("click", (event) => {
  // A choice in the menu closes it, like a click anywhere else.
  if (!event.target.closest?.("#libraryMore summary")) ui.libraryMore.open = false;
});
ui.libraryMore.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !ui.libraryMore.open) return;
  event.stopPropagation();
  ui.libraryMore.open = false;
  ui.libraryMore.querySelector("summary").focus();
});
ui.libraryPersist.addEventListener("click", async () => {
  ui.libraryPersist.disabled = true;
  try {
    const allowed = await navigator.storage.persist();
    showToast(allowed ? t("Kalıcı depolama etkinleştirildi.") : t("Tarayıcı kalıcı depolama izni vermedi."));
  } catch {
    showToast(t("Kalıcı depolama isteği başarısız oldu."));
  } finally {
    ui.libraryPersist.disabled = false;
    if (!ui.libraryPage.hidden) void refreshLibrary();
  }
});
ui.cancelDeleteLibraryPdf.addEventListener("click", () => ui.deleteLibraryPdfDialog.close());
ui.cancelDeleteLibraryPdfTop.addEventListener("click", () => ui.deleteLibraryPdfDialog.close());
ui.deleteLibraryPdfDialog.addEventListener("cancel", (event) => {
  if (ui.confirmDeleteLibraryPdf.disabled) event.preventDefault();
});
ui.deleteLibraryPdfDialog.addEventListener("close", () => { pendingLibraryDeletion = null; });
ui.confirmDeleteLibraryPdf.addEventListener("click", () => { void confirmDeleteLibraryPdf(); });
window.addEventListener("storage", (event) => {
  if (event.key === WORKSPACE_STORAGE_KEY && !ui.libraryPage.hidden) void refreshLibrary();
});
function availableTargetBags(workspace) {
  return workspaceBags(workspaces).filter(bag => bag.id !== workspaceBagId(workspace)
    && workspacesInBag(workspaces, bag.id).length < MAX_WORKSPACES);
}

function askMoveWorkspaceToBag(id) {
  if (backupBusy || bagMutationBusy) return;
  const item = workspaces.items.find(entry => entry.id === id);
  if (!item) return;
  pendingMoveWorkspaceId = id;
  ui.moveWorkspaceBagSummary.textContent = `W${id} · ${item.fileName || t("Boş çalışma alanı / sayfa derlemesi")}`;
  const targets = availableTargetBags(item);
  ui.moveWorkspaceBagTarget.replaceChildren(...targets.map(bagOption));
  ui.moveWorkspaceBagTarget.disabled = !targets.length;
  ui.confirmMoveWorkspaceBag.disabled = !targets.length;
  ui.moveWorkspaceBagError.textContent = targets.length ? "" : t("Taşımak için boş yeri olan başka bir çalışma çantası gerekli.");
  ui.moveWorkspaceBagDialog.showModal();
}

async function flushBagMutationSaves() {
  if (lastPageSaveTimer) {
    clearTimeout(lastPageSaveTimer);
    lastPageSaveTimer = 0;
    void persistWorkspaces().catch(() => {});
  }
  await waitForWorkspaceSaves();
}

async function confirmMoveWorkspaceToBag() {
  if (bagMutationBusy || backupBusy || pendingMoveWorkspaceId === null || ui.moveWorkspaceBagTarget.disabled) return;
  const id = pendingMoveWorkspaceId;
  const targetId = Number(ui.moveWorkspaceBagTarget.value);
  bagMutationBusy = true;
  ui.confirmMoveWorkspaceBag.disabled = true;
  ui.cancelMoveWorkspaceBag.disabled = true;
  ui.moveWorkspaceBagTarget.disabled = true;
  ui.moveWorkspaceBagError.textContent = "";
  try {
    await flushBagMutationSaves();
    const next = moveWorkspaceToBag(workspaces, id, targetId);
    if (next === workspaces) throw new Error(t("Hedef çanta dolu veya artık mevcut değil."));
    const revision = await saveWorkspaceData(next, workspaceRevision);
    workspaces = persistedWorkspaces = next;
    workspaceRevision = revision;
    broadcastWorkspaceRevision();
    renderWorkspaceSidebar();
    ui.moveWorkspaceBagDialog.close();
    await refreshLibrary();
    showToast(t("W{0} taşındı. PDF ve yer imleri korundu.", id));
  } catch (error) {
    ui.moveWorkspaceBagError.textContent = error.message || t("Çalışma alanı taşınamadı.");
  } finally {
    bagMutationBusy = false;
    ui.confirmMoveWorkspaceBag.disabled = false;
    ui.cancelMoveWorkspaceBag.disabled = false;
    ui.moveWorkspaceBagTarget.disabled = false;
  }
}

function askDeleteWorkspaceBag() {
  if (backupBusy || bagMutationBusy) return;
  const bag = workspaceBags(workspaces).find(item => item.id === libraryBagId);
  const plan = workspaceBagDeletionPlan(workspaces, libraryBagId);
  if (!bag || !plan) return;
  pendingDeleteBagId = bag.id;
  ui.deleteWorkspaceBagSummary.textContent =
    t("\"{0}\" çantası: {1} çalışma alanı, {2} PDF ve {3} yer imi / vurgu kaydı silinecek.", bag.name, plan.workspaceIds.length, plan.pdfCount, plan.noteCount);
  const affected = new Set(plan.externalLinks.map(link => link.workspaceId)).size;
  ui.deleteWorkspaceBagWarning.hidden = !affected;
  ui.deleteWorkspaceBagWarning.textContent = affected
    ? t("Diğer çantalardaki {0} çalışma alanının {1} kaynak sayfa bağlantısı bozulacak. Bu çalışma alanları ve yer imleri silinmez.", affected, plan.externalLinks.length)
    : "";
  ui.deleteWorkspaceBagAcknowledged.checked = false;
  ui.confirmDeleteWorkspaceBag.disabled = true;
  ui.deleteWorkspaceBagError.textContent = "";
  ui.deleteWorkspaceBagDialog.showModal();
}

async function confirmDeleteWorkspaceBag() {
  if (bagMutationBusy || backupBusy || pendingDeleteBagId === null || !ui.deleteWorkspaceBagAcknowledged.checked) return;
  const bagId = pendingDeleteBagId;
  bagMutationBusy = true;
  ui.confirmDeleteWorkspaceBag.disabled = true;
  ui.cancelDeleteWorkspaceBag.disabled = true;
  ui.deleteWorkspaceBagAcknowledged.disabled = true;
  ui.deleteWorkspaceBagError.textContent = "";
  try {
    await flushBagMutationSaves();
    const previousActive = workspaces.activeId;
    const plan = workspaceBagDeletionPlan(workspaces, bagId);
    const result = await deleteWorkspaceBagData(bagId, workspaceRevision);
    const changedReader = previousActive !== result.state.activeId
      || plan?.externalLinks.some(link => link.workspaceId === previousActive);
    if (changedReader) cancelAllWork();
    cancelLibraryPreviews();
    for (const id of result.deletedIds) {
      workspaceFiles.delete(id);
      libraryPreviewCache.delete(id);
    }
    workspaces = persistedWorkspaces = result.state;
    workspaceRevision = result.revision;
    libraryBagId = MAIN_BAG_ID;
    broadcastWorkspaceRevision();
    if (changedReader) applyWorkspaceView();
    renderWorkspaceSidebar();
    ui.deleteWorkspaceBagDialog.close();
    await refreshLibrary();
    if (changedReader) await restoreWorkspacePdf(workspaces.activeId);
    showToast(t("Çalışma çantası ve içindeki kayıtlar silindi."));
    void refreshIntegrityReport();
  } catch (error) {
    ui.deleteWorkspaceBagError.textContent = error.message || t("Çanta silinemedi.");
  } finally {
    bagMutationBusy = false;
    ui.cancelDeleteWorkspaceBag.disabled = false;
    ui.deleteWorkspaceBagAcknowledged.disabled = false;
    ui.confirmDeleteWorkspaceBag.disabled = !ui.deleteWorkspaceBagAcknowledged.checked;
  }
}

ui.cancelMoveWorkspaceBag.addEventListener("click", () => ui.moveWorkspaceBagDialog.close());
ui.confirmMoveWorkspaceBag.addEventListener("click", () => void confirmMoveWorkspaceToBag());
ui.moveWorkspaceBagDialog.addEventListener("cancel", event => { if (bagMutationBusy) event.preventDefault(); });
ui.moveWorkspaceBagDialog.addEventListener("close", () => { pendingMoveWorkspaceId = null; });
ui.deleteWorkspaceBag.addEventListener("click", askDeleteWorkspaceBag);
ui.cancelDeleteWorkspaceBag.addEventListener("click", () => ui.deleteWorkspaceBagDialog.close());
ui.deleteWorkspaceBagAcknowledged.addEventListener("change", () => {
  ui.confirmDeleteWorkspaceBag.disabled = !ui.deleteWorkspaceBagAcknowledged.checked || bagMutationBusy;
});
ui.confirmDeleteWorkspaceBag.addEventListener("click", () => void confirmDeleteWorkspaceBag());
ui.deleteWorkspaceBagDialog.addEventListener("cancel", event => { if (bagMutationBusy) event.preventDefault(); });
ui.deleteWorkspaceBagDialog.addEventListener("close", () => { pendingDeleteBagId = null; });
for (const select of [ui.libraryBagSelect, ui.sidebarBagSelect, ui.moveWorkspaceBagTarget]) enhanceSelect(select);
ui.libraryBagSelect.addEventListener("change", () => {
  libraryBagId = Number(ui.libraryBagSelect.value);
  void refreshLibrary();
});
ui.sidebarBagSelect.addEventListener("change", () => {
  const target = workspacesInBag(workspaces, Number(ui.sidebarBagSelect.value))[0];
  if (target) changeWorkspace(target.id);
  else renderWorkspaceSidebar();
});
ui.createWorkspaceBag.addEventListener("click", async () => {
  if (backupBusy) return;
  const name = await askText({
    eyebrow: t("ÇALIŞMA ÇANTASI"), title: t("Yeni çalışma çantasının adı"), confirmLabel: t("Oluştur"),
    value: t("Çalışma çantası {0}", workspaceBags(workspaces).length),
  });
  if (!name?.trim()) return;
  try {
    await waitForWorkspaceSaves();
    const next = addWorkspaceBag(workspaces, name);
    if (next === workspaces) return;
    const id = next.bags.at(-1).id;
    updateWorkspaces(next);
    await waitForWorkspaceSaves();
    libraryBagId = id;
    await refreshLibrary();
  } catch (error) { showToast(error.message); }
});
ui.renameWorkspaceBag.addEventListener("click", async () => {
  if (backupBusy) return;
  const bag = workspaceBags(workspaces).find(item => item.id === libraryBagId);
  if (!bag || bag.id === MAIN_BAG_ID) return;
  const name = await askText({
    eyebrow: t("ÇALIŞMA ÇANTASI"), title: t("Çalışma çantasının yeni adı"), confirmLabel: t("Kaydet"), value: bag.name,
  });
  if (!name?.trim()) return;
  try {
    await waitForWorkspaceSaves();
    updateWorkspaces(renameWorkspaceBag(workspaces, bag.id, name));
    await waitForWorkspaceSaves();
    await refreshLibrary();
  } catch (error) { showToast(error.message); }
});
ui.createWorkspace.addEventListener("click", () => {
  const next = addWorkspace(workspaces);
  if (next === workspaces) return;
  cancelAllWork();
  closeLibrary();
  workspaces = next;
  persistWorkspaces();
  applyWorkspaceView();
  renderWorkspaceSidebar();
  // Keep the workspace drawer open so the newly created entry is immediately
  // visible and users can add Workspace 3, 4, etc. without reopening it.
  ui.workspaceList.scrollTop = ui.workspaceList.scrollHeight;
  showToast(t("{0} oluşturuldu.", workspaceDisplayName(activeWorkspace(workspaces))));
});
ui.cancelDeleteWorkspace.addEventListener("click", () => ui.deleteWorkspaceDialog.close());
ui.cancelDeleteWorkspaceTop.addEventListener("click", () => ui.deleteWorkspaceDialog.close());
ui.deleteWorkspaceDialog.addEventListener("close", () => { pendingDeleteWorkspaceId = null; });
ui.deleteWorkspaceDialog.addEventListener("cancel", (event) => { if (ui.confirmDeleteWorkspace.disabled) event.preventDefault(); });
ui.confirmDeleteWorkspace.addEventListener("click", () => { void confirmDeleteWorkspace(); });
ui.cancelReplace.addEventListener("click", () => ui.replaceDialog.close());
ui.cancelReplaceTop.addEventListener("click", () => ui.replaceDialog.close());
ui.replaceDialog.addEventListener("close", () => {
  pendingDropFile = null;
  pendingOpenWorkspaceId = null;
});
ui.confirmReplace.addEventListener("click", () => {
  const file = pendingDropFile;
  const workspaceId = pendingOpenWorkspaceId;
  pendingDropFile = null;
  pendingOpenWorkspaceId = null;
  ui.replaceDialog.close();
  if (file && workspaceId !== null) openPdfForWorkspace(file, workspaceId);
});
ui.input.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  const workspaceId = pickingWorkspaceId;
  pickingWorkspaceId = null;
  if (file && workspaceId !== null) void askToOpen(file, workspaceId);
});
ui.viewer.addEventListener("contextmenu", (event) => {
  const shell = event.target instanceof Element ? event.target.closest(".page-shell") : null;
  if (!state.doc || !shell) { hideSelectionMenu(); return; }
  event.preventDefault();
  const page = Number(shell.dataset.index) + 1;
  const chosen = selectedPdfText();
  if (chosen && chosen.page === page) {
    contextSelection = chosen;
    contextPageBookmark = null;
    showSelectionMenu("text", event.clientX, event.clientY);
  } else {
    // Blank areas of a PDF page use the same bookmark menu as its thumbnail,
    // and can take a comment at the place that was clicked.
    const bounds = shell.querySelector(".page-surface")?.getBoundingClientRect();
    const point = bounds?.width && bounds.height
      ? [(event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height] : null;
    openPageContextMenu(page, event.clientX, event.clientY,
      point && point.every((value) => value >= 0 && value <= 1) ? point : null);
  }
});
if (window.matchMedia("(pointer: coarse)").matches) {
  // Moving the handles of a selection sends no event but this one, and the menu
  // of the first long press is gone by then.
  let settled;
  document.addEventListener("selectionchange", () => {
    clearTimeout(settled);
    settled = setTimeout(() => {
      const chosen = selectedPdfText();
      if (!chosen || presentation || (!ui.selectionMenu.hidden && contextSelection?.text === chosen.text)) return;
      const box = window.getSelection().getRangeAt(0).getBoundingClientRect();
      contextSelection = chosen;
      contextPageBookmark = null;
      showSelectionMenu("text", box.left, box.bottom + SELECTION_HANDLE_HEIGHT);
    }, 350);
  });
  // A long press on selected text would drag it, which looks like a dropped file.
  ui.viewer.addEventListener("dragstart", (event) => event.preventDefault());
}
ui.pdfInfoButton.addEventListener("click", () => { void showPdfInfo(); });
ui.closePdfInfo.addEventListener("click", () => ui.pdfInfoDialog.close());
initAskDialog();
// A click on the backdrop is targeted at the dialog itself. Only close when
// the pointer is outside the rendered dialog rectangle, not on its padding.
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog || event.button !== 0) return;
    if (!isOutsideDialogRect(event.clientX, event.clientY, dialog.getBoundingClientRect())) return;
    if (dialog === ui.deleteWorkspaceDialog && ui.confirmDeleteWorkspace.disabled) return;
    if (dialog === ui.deleteLibraryPdfDialog && ui.confirmDeleteLibraryPdf.disabled) return;
    if (dialog === ui.addLinkedPagesDialog && linkedPickerSession?.saving) return;
    dialog.close();
  });
}

ui.copySelection.addEventListener("click", () => {
  const text = contextSelection?.text;
  hideSelectionMenu();
  if (text) void copyText(text);
});
ui.saveSelection.addEventListener("click", saveContextText);
ui.commentSelection.addEventListener("click", () => void commentContextText());
ui.commentPage.addEventListener("click", () => void commentAtContextPoint());
ui.savePdfButton.addEventListener("click", () => void savePdfWithNotes());
ui.bookmarkPage.addEventListener("click", togglePageBookmark);
ui.moveBookmarkPrevious.addEventListener("click", () => moveContextBookmark(-1));
ui.moveBookmarkNext.addEventListener("click", () => moveContextBookmark(1));
ui.removeBookmarkedPage.addEventListener("click", () => {
  const page = contextPageBookmark;
  if (page) removeBookmarkedPageFromWorkspace(page);
});
ui.removeHighlight.addEventListener("click", () => {
  const noteId = hoveredHighlightNoteId;
  hideHighlightRemove();
  if (noteId) {
    removeWithUndo(removeSelectedText(workspaces, noteId), t("Metin vurgusu yer imlerinden kaldırıldı."));
  }
});
document.addEventListener("pointerdown", (event) => {
  if (!ui.selectionMenu.contains(event.target)) hideSelectionMenu();
});
ui.prev.addEventListener("click", () => goToPage(stepVisiblePage(-1)));
ui.next.addEventListener("click", () => goToPage(stepVisiblePage(1)));
ui.pageInput.addEventListener("input", () => { pageInputEdited = true; syncPageFieldWidth(); });
ui.pageInput.addEventListener("blur", () => { pageInputEdited = false; });
// A new number replaces the old one, however the field was entered.
for (const input of [ui.pageInput, ui.zoomInput]) {
  for (const type of ["focus", "click"]) input.addEventListener(type, () => input.select());
}
function goToTypedPage() {
  pageInputEdited = false;
  goToPage(ui.pageInput.value);
}
ui.pageInput.addEventListener("change", goToTypedPage);
ui.pageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") { goToTypedPage(); ui.pageInput.blur(); }
});
ui.zoomOut.addEventListener("click", () => stepZoom(-1));
ui.zoomIn.addEventListener("click", () => stepZoom(1));
ui.zoomRange.addEventListener("input", () => setScale(Number(ui.zoomRange.value) / 100));
const applyCustomZoom = () => {
  const percent = Number(ui.zoomInput.value);
  if (percent > 0) setScale(percent / 100);
  updateToolbar(); // An empty or out of range number shows the real one again.
};
ui.zoomInput.addEventListener("change", applyCustomZoom);
ui.zoomInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") { event.preventDefault(); applyCustomZoom(); closeViewMenu(true); }
  if (event.key === "Escape") updateToolbar(); // Leaving the field must not apply a half-typed number.
});
const viewMenus = [
  [ui.fitTrigger, ui.fitMenu],
  [ui.direction, ui.directionMenu],
  [ui.thumbnails, ui.thumbsMenu],
];
for (const [trigger, panel] of viewMenus) {
  trigger.addEventListener("click", () => toggleViewMenu(trigger, panel));
}
for (const button of ui.fitButtons) button.addEventListener("click", () => {
  if (state.doc) applyFit(button.dataset.fit);
  else {
    state.fit = button.dataset.fit;
    ui.pages.classList.toggle("fit-height", state.fit === "height");
    updateToolbar();
  }
  persistWorkspaceView(button.dataset.fit);
  closeViewMenu(true);
});
for (const button of ui.directionOptions) button.addEventListener("click", () => {
  updateOrientation(button.dataset.orientation);
  closeViewMenu(true);
});
for (const button of ui.thumbnailOptions) button.addEventListener("click", () => {
  setThumbnailPosition(button.dataset.thumbs);
  closeViewMenu(true);
});
document.addEventListener("pointerdown", (event) => {
  if (openViewPanel && !openViewPanel.contains(event.target) && !openViewTrigger.contains(event.target)) closeViewMenu();
});
document.addEventListener("keydown", (event) => {
  if (openViewPanel && event.key === "Escape") {
    event.preventDefault();
    closeViewMenu(true);
  }
});
document.addEventListener("focusin", (event) => {
  if (openViewPanel && !openViewPanel.contains(event.target) && !openViewTrigger.contains(event.target)) closeViewMenu();
});
window.addEventListener("resize", () => closeViewMenu());
ui.moreButton.addEventListener("click", () => setMoreToolsOpen(!ui.moreTools.classList.contains("is-open")));
// The export button shows its progress, so the menu stays open for it.
ui.moreTools.addEventListener("click", (event) => {
  if (event.target !== ui.moreTools && !ui.exportLinkedPdf.contains(event.target)) setMoreToolsOpen(false);
});
document.addEventListener("pointerdown", (event) => {
  if (!ui.moreTools.contains(event.target) && !ui.moreButton.contains(event.target)) setMoreToolsOpen(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !ui.moreTools.classList.contains("is-open")) return;
  setMoreToolsOpen(false);
  ui.moreButton.focus({ preventScroll: true });
});
for (const screen of [phone, lowScreen]) screen.addEventListener("change", () => {
  arrangeToolbar();
  const view = activeWorkspace(workspaces)?.view || DEFAULT_WORKSPACE_VIEW;
  setThumbnailPosition(view.thumbsVisible && !smallScreen() ? view.thumbPosition : "hidden");
  if (!state.doc) return;
  // The space between the pages differs as well.
  updateVirtualOffsets();
  state.virtualRange = null;
  if (state.fit !== "custom") applyFit(state.fit);
  mountVirtualPages(state.virtualPageOrder.indexOf(state.current));
  goToPage(state.current, false);
});
arrangeToolbar();
ui.app.querySelector(".topbar").addEventListener("scroll", () => closeViewMenu(), { passive: true });
ui.thumbPages.addEventListener("click", () => {
  if (state.outlineOpen) setOutlineVisible(false);
  setThumbnailMode("pages");
});
ui.thumbBookmarks.addEventListener("click", () => {
  if (state.outlineOpen) setOutlineVisible(false);
  setThumbnailMode("bookmarks");
});
ui.thumbOutline.addEventListener("click", () => {
  if (!state.doc) return;
  if (!state.outlineOpen && state.thumbnailMode === "bookmarks") setThumbnailMode("pages");
  setOutlineVisible(!state.outlineOpen);
});
ui.searchToggle.addEventListener("click", () => setSearchVisible(ui.searchPanel.hidden));
ui.searchClose.addEventListener("click", () => setSearchVisible(false));
ui.searchPrev.addEventListener("click", () => selectSearchResult(state.searchIndex - 1));
ui.searchNext.addEventListener("click", () => selectSearchResult(state.searchIndex + 1));
ui.searchQuery.addEventListener("input", () => {
  clearTimeout(state.searchTimer);
  state.searchToken++;
  state.searchTerm = "";
  state.searchResults = [];
  state.searchIndex = -1;
  showSearchResults();
  refreshVisibleSearchHighlights();
  state.searchTimer = setTimeout(() => { void runDocumentSearch(); }, 260);
});
ui.searchQuery.addEventListener("keydown", event => {
  if (event.key === "Enter") {
    event.preventDefault();
    if (state.searchResults.length) selectSearchResult(state.searchIndex + 1);
    else { clearTimeout(state.searchTimer); void runDocumentSearch(); }
  }
  if (event.key === "Escape") {
    event.preventDefault();
    setSearchVisible(false);
  }
});
document.addEventListener("keydown", event => {
  // Both together is the full screen shortcut of macOS.
  if (event.ctrlKey !== event.metaKey && event.key.toLowerCase() === "f"
    && state.doc && ui.libraryPage.hidden) {
    event.preventDefault();
    setSearchVisible(true);
  }
});

ui.viewer.addEventListener("scroll", () => { scheduleScrollUpdate(); hideSelectionMenu(); }, { passive: true });
ui.viewer.addEventListener("wheel", () => { state.programmaticScrollUntil = 0; }, { passive: true });
ui.viewer.addEventListener("touchstart", () => { state.programmaticScrollUntil = 0; }, { passive: true });
ui.thumbList.addEventListener("scroll", () => { hideSelectionMenu(); scheduleThumbnailWindow(); }, { passive: true });
// Clicking a full-size PDF page selects that page without navigating or disturbing text selection.
ui.viewer.addEventListener("pointerdown", (event) => {
  if (!state.doc || event.pointerType !== "mouse" || event.button !== 0) return;
  const shell = event.target instanceof Element ? event.target.closest(".page-shell") : null;
  if (shell && ui.pages.contains(shell)) setCurrentPage(Number(shell.dataset.index), false);
});
ui.viewer.addEventListener("pointermove", handleHighlightHover);
ui.viewer.addEventListener("pointerleave", hideHighlightRemove);
ui.viewer.addEventListener("scroll", hideHighlightRemove, { passive: true });

// Native drag/drop works both for bookmarks and for linked-only page order.
async function reorderLinkedPageAt(source, target, after = false) {
  if (linkedPageReorderBusy || !isLinkedOnlyWorkspace(activeWorkspace(workspaces))
      || state.thumbnailMode !== "pages") return;
  const next = reorderLinkedWorkspacePage(workspaces, source, target, after);
  if (next === workspaces) return;
  linkedPageReorderBusy = true;
  clearTimeout(lastPageSaveTimer);
  lastPageSaveTimer = 0;
  try {
    await waitForWorkspaceSaves();
    ensureWritable();
    workspaces = next;
    await persistWorkspaces();
    renderWorkspaceSidebar();
    await openLinkedWorkspaceReader();
    showToast(t("Sayfa sırası kaydedildi; yer imleri ve okuma konumu taşındı."));
  } catch (error) {
    console.warn("Linked page reorder failed:", error);
    showToast(t("Sayfa sırası kaydedilemedi. Önceki kayıtları korumak için sayfayı yenile."));
  } finally { linkedPageReorderBusy = false; }
}
function isDraggableThumbnailMode() {
  return state.thumbnailMode === "bookmarks"
    || (state.thumbnailMode === "pages" && isLinkedOnlyWorkspace(activeWorkspace(workspaces)));
}
// Native drag/drop reorders bookmarks. Pages mode is always in PDF page order.
function reorderBookmarkAt(source, entry, clientX, clientY) {
  const target = entry ? Number(entry.dataset.index) + 1 : null;
  if (!source || !target || source === target || !isDraggableThumbnailMode()) return;
  const bounds = entry.getBoundingClientRect();
  const after = state.thumbPosition === "bottom"
    ? clientX > bounds.left + bounds.width / 2
    : clientY > bounds.top + bounds.height / 2;
  const workspace = activeWorkspace(workspaces);
  if (state.thumbnailMode === "pages" && isLinkedOnlyWorkspace(workspace)) {
    void reorderLinkedPageAt(source, target, after);
    return;
  }
  const next = reorderBookmarkedPage(workspaces, workspaceDocumentName(workspace), state.pageCount, source, target, after);
  if (next !== workspaces) updateWorkspaces(next);
}
function clearBookmarkDrag() {
  draggingBookmarkPage = null;
  for (const entry of state.thumbEntries) entry?.classList.remove("dragging", "drag-over");
}
ui.thumbList.addEventListener("dragstart", (event) => {
  const entry = event.target instanceof Element ? event.target.closest(".thumb-entry") : null;
  if (!isDraggableThumbnailMode() || !entry) { event.preventDefault(); return; }
  draggingBookmarkPage = Number(entry.dataset.index) + 1;
  entry.classList.add("dragging");
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(draggingBookmarkPage));
  }
  hideSelectionMenu();
});
ui.thumbList.addEventListener("dragover", (event) => {
  const entry = event.target instanceof Element ? event.target.closest(".thumb-entry") : null;
  if (!isDraggableThumbnailMode() || !draggingBookmarkPage || !entry) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  for (const node of state.thumbEntries) node?.classList.remove("drag-over");
  if (Number(entry.dataset.index) + 1 !== draggingBookmarkPage) entry.classList.add("drag-over");
});
ui.thumbList.addEventListener("drop", (event) => {
  if (!isDraggableThumbnailMode() || !draggingBookmarkPage) return;
  event.preventDefault();
  event.stopPropagation();
  const entry = event.target instanceof Element ? event.target.closest(".thumb-entry") : null;
  reorderBookmarkAt(draggingBookmarkPage, entry, event.clientX, event.clientY);
  clearBookmarkDrag();
});
ui.thumbList.addEventListener("dragend", clearBookmarkDrag);

// Touch/pen reorder uses a dedicated grip, keeping one-finger list scrolling natural.
ui.thumbList.addEventListener("pointerdown", (event) => {
  const grip = event.target instanceof Element ? event.target.closest(".thumb-drag-handle") : null;
  if (!grip || !isDraggableThumbnailMode() || event.pointerType === "mouse") return;
  const entry = grip.closest(".thumb-entry");
  if (!entry) return;
  event.preventDefault();
  event.stopPropagation();
  hideSelectionMenu();
  touchBookmarkDrag = { pointerId: event.pointerId, source: Number(entry.dataset.index) + 1 };
  entry.classList.add("dragging");
  grip.setPointerCapture(event.pointerId);
});
ui.thumbList.addEventListener("pointermove", (event) => {
  if (!touchBookmarkDrag || touchBookmarkDrag.pointerId !== event.pointerId) return;
  event.preventDefault();
  const hovered = document.elementFromPoint(event.clientX, event.clientY)?.closest?.(".thumb-entry");
  for (const entry of state.thumbEntries) entry?.classList.remove("drag-over");
  if (hovered && Number(hovered.dataset.index) + 1 !== touchBookmarkDrag.source) hovered.classList.add("drag-over");
});
function finishTouchBookmarkDrag(event) {
  if (!touchBookmarkDrag || touchBookmarkDrag.pointerId !== event.pointerId) return;
  const source = touchBookmarkDrag.source;
  touchBookmarkDrag = null;
  if (event.type === "pointerup") {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest?.(".thumb-entry");
    reorderBookmarkAt(source, target, event.clientX, event.clientY);
  }
  clearBookmarkDrag();
}
ui.thumbList.addEventListener("pointerup", finishTouchBookmarkDrag);
ui.thumbList.addEventListener("pointercancel", finishTouchBookmarkDrag);

// Drag the PDF with a mouse from blank areas; clicks on actual text still select it.
ui.viewer.addEventListener("pointerdown", (event) => {
  if (!state.doc || event.pointerType !== "mouse" || event.button !== 0) return;
  if (event.target instanceof Element && event.target.closest(".textLayer span, .highlight-remove, .pdf-link, .page-comment")) return;
  mousePan = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  ui.viewer.setPointerCapture(event.pointerId);
});
ui.viewer.addEventListener("pointermove", (event) => {
  if (!mousePan || mousePan.id !== event.pointerId) return;
  const dx = event.clientX - mousePan.x;
  const dy = event.clientY - mousePan.y;
  if (!mousePan.moved && Math.hypot(dx, dy) < 4) return;
  mousePan.moved = true;
  ui.viewer.classList.add("is-dragging");
  ui.viewer.scrollLeft -= dx;
  ui.viewer.scrollTop -= dy;
  mousePan.x = event.clientX;
  mousePan.y = event.clientY;
  event.preventDefault();
});
function stopMousePan(event) {
  if (!mousePan || mousePan.id !== event.pointerId) return;
  mousePan = null;
  ui.viewer.classList.remove("is-dragging");
  if (ui.viewer.hasPointerCapture(event.pointerId)) ui.viewer.releasePointerCapture(event.pointerId);
}
ui.viewer.addEventListener("pointerup", stopMousePan);
ui.viewer.addEventListener("pointercancel", stopMousePan);

// Native one-finger touch scrolling is preserved; two fingers pinch the PDF itself.
// Zooming redraws the pages, and touches keep reporting to the element they began
// on, even after it was removed. So listen there: the viewer would hear no more.
function startPinch(touches) {
  endPinch();
  const { distance, x, y } = touchDistanceAndCenter(touches);
  touchPinch = { distance, scale: state.scale, x, y, targets: new Set([...touches].map((touch) => touch.target)) };
  for (const target of touchPinch.targets) {
    target.addEventListener("touchmove", movePinch, { passive: false });
    target.addEventListener("touchend", endPinch);
    target.addEventListener("touchcancel", endPinch);
  }
}
function endPinch() {
  for (const target of touchPinch?.targets ?? []) {
    target.removeEventListener("touchmove", movePinch);
    target.removeEventListener("touchend", endPinch);
    target.removeEventListener("touchcancel", endPinch);
  }
  touchPinch = null;
}
function movePinch(event) {
  if (!touchPinch || !state.doc || event.touches.length !== 2) return;
  event.preventDefault();
  const position = touchDistanceAndCenter(event.touches);
  ui.viewer.scrollLeft -= position.x - touchPinch.x;
  ui.viewer.scrollTop -= position.y - touchPinch.y;
  zoomAtPoint(touchPinch.scale * position.distance / touchPinch.distance, position.x, position.y);
  touchPinch.x = position.x;
  touchPinch.y = position.y;
}
ui.viewer.addEventListener("touchstart", (event) => {
  if (!state.doc || event.touches.length !== 2) { endPinch(); return; }
  event.preventDefault();
  startPinch(event.touches);
}, { passive: false });

// Trackpads emit Ctrl+wheel in Chromium/Firefox and gesture events in Safari.
ui.viewer.addEventListener("wheel", (event) => {
  if (!state.doc) return;
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * .006);
    zoomAtPoint(state.scale * factor, event.clientX, event.clientY);
  } else if (state.orientation === "horizontal" && !event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? ui.viewer.clientWidth : 1;
    ui.viewer.scrollLeft += event.deltaY * unit;
  }
}, { passive: false });
ui.viewer.addEventListener("gesturestart", (event) => {
  if (!state.doc) return;
  event.preventDefault();
  trackpadGestureScale = state.scale;
}, { passive: false });
ui.viewer.addEventListener("gesturechange", (event) => {
  if (!state.doc || trackpadGestureScale === null || !Number.isFinite(event.scale)) return;
  event.preventDefault();
  const bounds = ui.viewer.getBoundingClientRect();
  const x = Number.isFinite(event.clientX) && event.clientX > 0 ? event.clientX : bounds.left + bounds.width / 2;
  const y = Number.isFinite(event.clientY) && event.clientY > 0 ? event.clientY : bounds.top + bounds.height / 2;
  zoomAtPoint(trackpadGestureScale * event.scale, x, y);
}, { passive: false });
ui.viewer.addEventListener("gestureend", () => { trackpadGestureScale = null; }, { passive: true });

document.addEventListener("keydown", (event) => {
  const modifier = event.ctrlKey || event.metaKey;
  if (modifier && event.key.toLowerCase() === "o") {
    event.preventDefault();
    if (!ui.replaceDialog.open) askToOpen();
    return;
  }
  if (modifier && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "p" && state.doc && ui.libraryPage.hidden) {
    event.preventDefault(); // The browser would print the toolbar and one screenful.
    void startPrint();
    return;
  }
  if (event.key === "Escape") {
    hideSelectionMenu();
    if (ui.workspaceSidebar.classList.contains("is-open")) closeSidebar();
  }
  if (!ui.libraryPage.hidden || !state.doc || document.querySelector("dialog[open]") || event.altKey || event.shiftKey || modifier || event.defaultPrevented) return;
  const active = document.activeElement;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(active?.tagName) || active?.isContentEditable) return;
  // The arrow keys move by whole pages in either flow direction; wheel/touch/mouse handle panning.
  const arrowStep = ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1
    : ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : 0;
  if (arrowStep) {
    event.preventDefault();
    goToPage(stepVisiblePage(arrowStep), false);
    return;
  }
  if (event.key === "+" || event.key === "=") { event.preventDefault(); stepZoom(1); }
  else if (event.key === "-") { event.preventDefault(); stepZoom(-1); }
  else if (event.key === "0") { event.preventDefault(); applyFit("page"); }
  else if (event.key === "PageDown") { event.preventDefault(); goToPage(stepVisiblePage(1)); }
  else if (event.key === "PageUp") { event.preventDefault(); goToPage(stepVisiblePage(-1)); }
  else if (event.key === "Home") { event.preventDefault(); goToPage(1); }
  else if (event.key === "End") { event.preventDefault(); goToPage(state.pageCount); }
});

const canPrint = () => Boolean(state.doc && state.pageCount && ui.loading.hidden && ui.libraryPage.hidden && !presentation);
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
    const file = workspaceFiles.get(workspace.id) || await loadWorkspacePdf(workspace.id);
    return file && { blob: file, name: workspace.fileName, password: rememberedPassword(file) };
  }
  if (!isLinkedOnlyWorkspace(workspace)) return null;
  try {
    const bytes = await exportLinkedPages({ workspace, workspaces: workspaces.items, loadFile: loadWorkspacePdf });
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
      const source = await printableSource(activeWorkspace(workspaces));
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
        const workspace = activeWorkspace(workspaces);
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
ui.printButton.addEventListener("click", () => void startPrint());
ui.unlockPdf.addEventListener("click", () => void restoreWorkspacePdf(workspaces.activeId));

function presentationIsCurrent(session, token = session.token) {
  return presentation === session && session.token === token
    && session.doc === state.doc && session.generation === state.generation;
}

function cancelPresentationRender(session) {
  session.token++;
  session.task?.cancel();
  session.task = null;
}

async function renderPresentationSlide(session) {
  if (!presentationIsCurrent(session)) return;
  cancelPresentationRender(session);
  const token = session.token;
  const pageNumber = session.page;
  ui.presentationStage.setAttribute("aria-busy", "true");
  ui.presentationStatus.textContent = t("Slayt {0} / {1} yükleniyor.", pageNumber, session.count);
  // Do not show a previous slide while the next is loading. A separate canvas per
  // render prevents PDF.js from writing into a reused canvas after cancellation.
  ui.presentationStage.replaceChildren();
  let task;
  try {
    const page = await session.doc.getPage(pageNumber);
    if (!presentationIsCurrent(session, token)) return;
    const base = page.getViewport({ scale: 1 });
    const layout = presentationLayout(base.width, base.height,
      ui.presentationStage.clientWidth, ui.presentationStage.clientHeight, window.devicePixelRatio);
    if (!layout) return; // ResizeObserver will retry when the stage has dimensions.
    const canvas = document.createElement("canvas");
    const viewport = page.getViewport({ scale: layout.renderScale });
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    canvas.style.width = `${layout.width}px`;
    canvas.style.height = `${layout.height}px`;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", t("Slayt {0} / {1}", pageNumber, session.count));
    const canvasContext = opaqueContext(canvas);
    if (!canvasContext) throw new Error(t("Canvas açılamadı."));
    task = page.render({ canvasContext, viewport, canvas });
    session.task = task;
    await task.promise;
    if (!presentationIsCurrent(session, token)) return;
    ui.presentationStage.replaceChildren(canvas);
    session.shownPage = pageNumber;
    ui.presentationStatus.textContent = t("Slayt {0} / {1}", pageNumber, session.count);
  } catch (error) {
    if (!presentationIsCurrent(session, token) || error?.name === "RenderingCancelledException") return;
    const message = document.createElement("p");
    message.className = "presentation-error";
    message.textContent = t("Slayt görüntülenemedi. Ok tuşlarıyla başka bir slayta geçebilir veya Esc ile çıkabilirsiniz.");
    ui.presentationStage.replaceChildren(message);
    ui.presentationStatus.textContent = message.textContent;
    console.warn("Presentation slide render failed:", error);
  } finally {
    if (presentationIsCurrent(session, token)) {
      if (session.task === task) session.task = null;
      ui.presentationStage.setAttribute("aria-busy", "false");
    }
  }
}

function queuePresentationRender(session) {
  if (!presentationIsCurrent(session) || session.frame) return;
  session.frame = requestAnimationFrame(() => {
    session.frame = 0;
    void renderPresentationSlide(session);
  });
}

function changePresentationPage(next) {
  const session = presentation;
  if (!session || next === session.page || next < 1 || next > session.count) return;
  session.page = next;
  cancelPresentationRender(session);
  queuePresentationRender(session);
}

function startPresentation() {
  if (presentation || presentationFullscreenPending || !state.doc || !state.pageCount || !ui.libraryPage.hidden || !ui.loading.hidden) return;
  closeViewMenu();
  hideSelectionMenu();
  hideHighlightRemove();
  const session = {
    doc: state.doc, generation: state.generation, count: state.pageCount,
    page: clampPage(state.current, state.pageCount), startPage: state.current,
    shownPage: null, token: 0, task: null, frame: 0, nativeFullscreen: false,
    appWasInert: ui.app.inert, resize: null, touchStart: null,
  };
  presentation = session;
  ui.app.inert = true;
  ui.presentationMode.hidden = false;
  ui.exitPresentation.focus({ preventScroll: true });
  session.resize = new ResizeObserver(() => queuePresentationRender(session));
  session.resize.observe(ui.presentationStage);
  queuePresentationRender(session);
  // Fullscreen must be requested in the confirmation click's user activation.
  // Unsupported/denied fullscreen still uses the viewport-filling overlay.
  if (ui.presentationMode.requestFullscreen && !document.fullscreenElement) {
    presentationFullscreenPending = true;
    try {
      Promise.resolve(ui.presentationMode.requestFullscreen()).then(() => {
        if (presentation === session) session.nativeFullscreen = document.fullscreenElement === ui.presentationMode;
        else if (!presentation && document.fullscreenElement === ui.presentationMode) {
          return document.exitFullscreen().catch(() => {});
        }
      }).catch(() => {}).finally(() => { presentationFullscreenPending = false; });
    } catch {
      presentationFullscreenPending = false;
    }
  }
}

function stopPresentation(restoreReader = true) {
  const session = presentation;
  if (!session) return;
  presentation = null;
  cancelPresentationRender(session);
  if (session.frame) cancelAnimationFrame(session.frame);
  session.resize?.disconnect();
  ui.presentationStage.replaceChildren();
  ui.presentationStage.setAttribute("aria-busy", "false");
  ui.presentationStatus.textContent = "";
  ui.presentationMode.hidden = true;
  ui.app.inert = session.appWasInert;
  if (document.fullscreenElement === ui.presentationMode) {
    void document.exitFullscreen().catch(() => {});
  }
  if (restoreReader && session.doc === state.doc && session.generation === state.generation) {
    const page = session.shownPage ?? session.startPage;
    // A normal bookmark-only view may exclude the last slide; switch its
    // temporary filter to all pages only in that case. Fit and flow stay intact.
    if (state.thumbnailMode === "bookmarks" && !visiblePageNumbers().includes(page)) setThumbnailMode("pages");
    goToPage(page, false);
    ui.presentationButton.focus({ preventScroll: true });
  }
}

ui.presentationButton.addEventListener("click", () => {
  if (!state.doc || !state.pageCount || presentation || presentationFullscreenPending || !ui.loading.hidden) return;
  ui.presentationConfirm.showModal();
});
ui.cancelPresentation.addEventListener("click", () => ui.presentationConfirm.close());
ui.confirmPresentation.addEventListener("click", () => {
  ui.presentationConfirm.close();
  startPresentation();
});
ui.exitPresentation.addEventListener("click", () => stopPresentation());
document.addEventListener("fullscreenchange", () => {
  const session = presentation;
  if (!session) return;
  if (document.fullscreenElement === ui.presentationMode) {
    session.nativeFullscreen = true;
    queuePresentationRender(session);
  } else if (session.nativeFullscreen) stopPresentation();
});
document.addEventListener("keydown", event => {
  const session = presentation;
  if (!session) return;
  // Capture before the normal reader's keyboard handlers.
  event.stopImmediatePropagation();
  if (event.key === "Escape") {
    event.preventDefault();
    stopPresentation();
    return;
  }
  if (event.key === "Tab") {
    event.preventDefault();
    ui.exitPresentation.focus({ preventScroll: true });
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  // Enter/Space on the only button should retain native button activation
  // except Space, which is a standard presentation next-slide key.
  const page = presentationPageForKey(event.key, session.page, session.count);
  if (page !== null) {
    event.preventDefault();
    changePresentationPage(page);
  }
}, true);
ui.presentationStage.addEventListener("pointerdown", event => {
  if (presentation && event.pointerType === "touch" && event.isPrimary) {
    presentation.touchStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
    ui.presentationStage.setPointerCapture(event.pointerId);
  }
});
ui.presentationStage.addEventListener("pointerup", event => {
  const session = presentation;
  const start = session?.touchStart;
  if (!start || start.id !== event.pointerId) return;
  session.touchStart = null;
  const dx = event.clientX - start.x, dy = event.clientY - start.y;
  if (Math.abs(dx) >= 55 && Math.abs(dx) > Math.abs(dy) * 1.3) {
    changePresentationPage(clampPage(session.page + (dx < 0 ? 1 : -1), session.count));
  }
});
ui.presentationStage.addEventListener("pointercancel", () => {
  if (presentation) presentation.touchStart = null;
});

let dragDepth = 0;
window.addEventListener("dragenter", (event) => {
  if (![...event.dataTransfer?.types || []].includes("Files")) return;
  event.preventDefault();
  if (presentation || isLinkedOnlyWorkspace(activeWorkspace(workspaces))) return;
  dragDepth++;
  ui.dropOverlay.hidden = false;
});
window.addEventListener("dragover", (event) => {
  if ([...event.dataTransfer?.types || []].includes("Files")) event.preventDefault();
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) ui.dropOverlay.hidden = true;
});
window.addEventListener("drop", (event) => {
  if (![...event.dataTransfer?.types || []].includes("Files")) return;
  event.preventDefault();
  dragDepth = 0;
  ui.dropOverlay.hidden = true;
  if (presentation) return;
  const files = [...event.dataTransfer?.files || []].filter((candidate) => candidate.name.toLowerCase().endsWith(".pdf") || candidate.type === "application/pdf");
  if (!files.length) {
    showToast(t("Lütfen PDF dosyası bırak."));
    return;
  }
  // Like a file opened from outside: its own workspace, never over another PDF.
  void files.reduce((previous, file) => previous.then(() => openExternalPdf(file)), Promise.resolve());
});

const resizeObserver = new ResizeObserver(() => {
  if (!presentation && state.doc && state.fit !== "custom") applyFit(state.fit);
});
resizeObserver.observe(ui.viewer);

// Native menu entries behave like the matching on-screen control: they do nothing
// while that control is disabled, a dialog is open or a presentation is running.
function hostClick(button) {
  if (!presentation && !document.querySelector("dialog[open]") && !button.disabled) button.click();
}
connectHost({
  openExternalPdf,
  openRecentPdf: ({ workspaceId }) => {
    if (backupBusy || document.querySelector("dialog[open]")) return;
    if (presentation) stopPresentation();
    if (workspaces.items.some(item => item.id === workspaceId && item.fileName)) changeWorkspace(workspaceId);
  },
  openBookmark: async ({ workspaceId, documentName, page }) => {
    if (backupBusy || document.querySelector("dialog[open]")) return;
    if (presentation) stopPresentation();
    await navigateToLibraryBookmark(workspaceId, documentName, page);
  },
  flush: flushPendingSaves,
  toggleLibrary: () => {
    if (document.querySelector("dialog[open]")) return;
    if (ui.libraryPage.hidden) openLibraryPage(); else closeLibrary();
  },
  search: () => {
    if (state.doc && ui.libraryPage.hidden && !presentation && !document.querySelector("dialog[open]")) setSearchVisible(true);
  },
  zoomIn: () => { if (state.doc && !presentation && readerIsLaidOut()) stepZoom(1); },
  zoomOut: () => { if (state.doc && !presentation && readerIsLaidOut()) stepZoom(-1); },
  fitPage: () => { if (state.doc && !presentation) applyFit("page"); },
  fitWidth: () => { if (state.doc && !presentation) applyFit("width"); },
  presentation: () => hostClick(ui.presentationButton),
  print: () => { if (state.doc) void startPrint(); else showToast(t("Önce bir PDF aç.")); },
  pdfInfo: () => { if (state.doc) hostClick(ui.pdfInfoButton); else showToast(t("Önce bir PDF aç.")); },
  savePdf: () => {
    if (!state.doc) showToast(t("Önce bir PDF aç."));
    else if (ui.savePdfButton.hidden) hostClick(ui.exportLinkedPdf);
    else if (ui.savePdfButton.disabled && !savePdfBusy) showToast(t("Kaydedilecek vurgu veya yorum yok"));
    else hostClick(ui.savePdfButton);
  },
  notify: message => showToast(String(message)),
  backup: () => hostClick(ui.backupExport),
});

const themeChoice = $("themeChoice");
themeChoice.value = window.pdfTheme.choice;
enhanceSelect(themeChoice);
themeChoice.addEventListener("change", () => {
  window.pdfTheme.set(themeChoice.value);
  publishTheme(window.pdfTheme.choice);
});
publishTheme(window.pdfTheme.choice);

const languageChoice = $("languageChoice");
languageChoice.value = window.pdfLanguage.choice;
const showLanguageChoice = enhanceSelect(languageChoice);
languageChoice.addEventListener("change", async () => {
  // Texts are chosen while the page loads, so a new language needs a reload.
  try { await flushPendingSaves(); }
  catch (error) {
    languageChoice.value = window.pdfLanguage.choice;
    showLanguageChoice();
    showToast(error.message);
    return;
  }
  window.pdfLanguage.set(languageChoice.value);
  location.reload();
});
publishLanguage(language);

// Only touch screens have a Back button that people use inside an app.
if (window.matchMedia("(pointer: coarse)").matches) {
  const shown = (element, close) => ({ element, isOpen: () => !element.hidden, close });
  const marked = (element, close) => ({ element, isOpen: () => element.classList.contains("is-open"), close });
  connectBackButton([
    shown(ui.libraryPage, closeLibrary),
    shown(ui.searchPanel, () => setSearchVisible(false)),
    marked(ui.workspaceSidebar, closeSidebar),
    marked(ui.moreTools, () => setMoreToolsOpen(false)),
    ...[...document.querySelectorAll(".view-dropdown-panel")].map(panel => shown(panel, () => closeViewMenu())),
    shown(ui.presentationMode, () => stopPresentation()),
    ...[...document.querySelectorAll("dialog")].map(dialog => ({ element: dialog, isOpen: () => dialog.open, close: () => cancelDialog(dialog) })),
  ]);
}

document.body.style.pointerEvents = "none";
const persistenceInitialized = initializePersistence();
// The shell forgets where PDFs were that no workspace links to any more.
if (keepLinkedPdfs) {
  void persistenceInitialized
    .then(() => listWorkspacePdfs())
    .then((records) => keepLinkedPdfs(records.map((record) => record.linkId).filter(Boolean)))
    .catch((error) => console.warn("Linked PDFs could not be tidied:", error));
}
