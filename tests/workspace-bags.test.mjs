import test from "node:test";
import assert from "node:assert/strict";
import {
  initialWorkspaces, readWorkspaces, addWorkspace, addWorkspaceBag, renameWorkspaceBag,
  switchWorkspace, removeWorkspace, setWorkspaceFile, savePageBookmark, addLinkedWorkspacePages,
  workspaceBags, workspacesInBag, activeWorkspaceBagId, MAX_WORKSPACES, MAX_WORKSPACE_BAGS,
  moveWorkspaceToBag, workspaceBagDeletionPlan, removeWorkspaceBag, setWorkspaceLastPage, saveSelectedText,
  workspaceForIncomingPdf,
} from "../src/workspace-store.js";
import { libraryWorkspaceSlots, classifyLibraryPdfs } from "../src/library-utils.js";
import { createWorkspaceBackup, parseWorkspaceBackup, inspectWorkspaceIntegrity } from "../src/workspace-data.js";

test("legacy data stays in the main bag without changing IDs or bookmarks", () => {
  let state = setWorkspaceFile(initialWorkspaces(), "lecture.pdf");
  state = savePageBookmark(state, { id: "p", page: 4, fileName: "lecture.pdf", savedAt: 1 });
  const before = readWorkspaces(JSON.stringify(state));
  state = addWorkspaceBag(before, "Physics");
  assert.deepEqual(workspacesInBag(state, 0), before.items);
  assert.equal(state.activeId, before.activeId);
  assert.equal(workspaceBags(state).length, 2);
  assert.deepEqual(readWorkspaces(JSON.stringify(state)), state);
});

test("each bag has 20 independent slots and globally unique IDs", () => {
  let state = initialWorkspaces();
  for (let i = 1; i < MAX_WORKSPACES; i++) state = addWorkspace(state);
  assert.equal(addWorkspace(state), state);
  state = addWorkspaceBag(state, "Research");
  const bag = state.bags[0].id;
  for (let i = 1; i < MAX_WORKSPACES; i++) state = addWorkspace(state, bag);
  assert.equal(addWorkspace(state), state);
  assert.equal(addWorkspace(state, 0), state);
  assert.equal(state.items.length, 40);
  assert.equal(new Set(state.items.map(item => item.id)).size, 40);
  assert.equal(activeWorkspaceBagId(state), bag);
  assert.deepEqual(readWorkspaces(JSON.stringify(state)), state);
  assert.equal(libraryWorkspaceSlots(state, MAX_WORKSPACES, 0).length, 20);
  assert.equal(libraryWorkspaceSlots(state, MAX_WORKSPACES, bag)[0].id, 21);
  assert.equal(libraryWorkspaceSlots(state, MAX_WORKSPACES, 0)[0].id, 1);
});

test("renaming and deleting the last workspace of a bag never affect the other bag", () => {
  let state = addWorkspaceBag(initialWorkspaces(), "Old");
  const bag = state.bags[0].id;
  state = switchWorkspace(state, bag);
  state = setWorkspaceFile(state, "second.pdf");
  state = renameWorkspaceBag(state, bag, "New");
  state = removeWorkspace(state, bag);
  assert.equal(state.activeId, bag);
  assert.equal(workspacesInBag(state, bag).length, 1);
  assert.equal(workspacesInBag(state, bag)[0].fileName, "");
  assert.equal(workspacesInBag(state, 0)[0].id, 1);
  assert.equal(workspaceBags(state)[1].name, "New");
  assert.deepEqual(readWorkspaces(JSON.stringify(state)), state);
});

test("bag count is bounded without modifying existing state", () => {
  let state = initialWorkspaces();
  for (let i = 1; i < MAX_WORKSPACE_BAGS; i++) state = addWorkspaceBag(state, "Bag " + i);
  assert.equal(workspaceBags(state).length, MAX_WORKSPACE_BAGS);
  assert.equal(addWorkspaceBag(state, "Extra"), state);
  assert.deepEqual(readWorkspaces(JSON.stringify(state)), state);
});

test("backup preserves more than 20 workspaces, cross-bag links, bookmarks and PDF ownership", async () => {
  let state = setWorkspaceFile(initialWorkspaces(), "lecture.pdf");
  state = savePageBookmark(state, { id: "p", page: 4, fileName: "lecture.pdf", savedAt: 1 });
  for (let i = 1; i < MAX_WORKSPACES; i++) state = addWorkspace(state);
  state = addWorkspaceBag(state, "Research");
  const bag = state.bags[0].id;
  state = switchWorkspace(state, bag);
  state = addLinkedWorkspacePages(state, {
    sourceWorkspaceId: 1, sourceFileName: "lecture.pdf", sourceSize: 6,
    sourceLastModified: 101, pages: [2, 4],
  });
  state = addWorkspace(state, bag);
  state = setWorkspaceFile(state, "lecture.pdf");
  const records = [
    { workspaceId: 1, name: "lecture.pdf", lastModified: 101, blob: new Blob(["%PDF-1"]) },
    { workspaceId: state.activeId, name: "lecture.pdf", lastModified: 102, blob: new Blob(["%PDF-2"]) },
  ];
  const restored = await parseWorkspaceBackup(await createWorkspaceBackup(state, records));
  assert.deepEqual(restored.state, state);
  assert.deepEqual(await inspectWorkspaceIntegrity(restored.state, restored.records), { missing: [], orphan: [], brokenLinks: [] });
  assert.deepEqual(classifyLibraryPdfs(restored.records, restored.state.items).map(r => r.orphan), [false, false]);
  assert.deepEqual(await Promise.all(restored.records.map(r => r.blob.text())), ["%PDF-1", "%PDF-2"]);
});

test("moving a workspace keeps ID, bookmarks, PDF identity and cross-bag references", async () => {
  let state = setWorkspaceFile(initialWorkspaces(), "source.pdf");
  state = savePageBookmark(state, { id: "p", page: 4, fileName: "source.pdf", savedAt: 1 });
  state = setWorkspaceLastPage(state, 8);
  state = addWorkspaceBag(state, "Research");
  const bag = state.bags[0].id;
  state = switchWorkspace(state, bag);
  state = addLinkedWorkspacePages(state, {
    sourceWorkspaceId: 1, sourceFileName: "source.pdf", sourceSize: 6,
    sourceLastModified: 101, pages: [2, 4],
  });
  const old = state.items.find(item => item.id === 1);
  const moved = moveWorkspaceToBag(state, 1, bag);
  assert.deepEqual(moved.items.find(item => item.id === 1), { ...old, bagId: bag });
  assert.deepEqual(moved.items.find(item => item.id === bag), state.items.find(item => item.id === bag));
  assert.equal(moved.activeId, state.activeId);
  assert.equal(workspacesInBag(moved, 0).length, 1);
  assert.notEqual(workspacesInBag(moved, 0)[0].id, 1);
  assert.deepEqual(readWorkspaces(JSON.stringify(moved)), moved);
  const record = { workspaceId: 1, name: "source.pdf", lastModified: 101, blob: new Blob(["%PDF-1"]) };
  assert.deepEqual(await inspectWorkspaceIntegrity(moved, [record]), { missing: [], orphan: [], brokenLinks: [] });
  const back = moveWorkspaceToBag(moved, 1, 0);
  assert.deepEqual(back.items.find(item => item.id === 1), old);
});

test("move rejects full, missing and identical bags without mutation", () => {
  let state = addWorkspaceBag(initialWorkspaces(), "Full");
  const bag = state.bags[0].id;
  for (let i = 1; i < MAX_WORKSPACES; i++) state = addWorkspace(state, bag);
  assert.equal(moveWorkspaceToBag(state, 1, bag), state);
  assert.equal(moveWorkspaceToBag(state, 1, 0), state);
  assert.equal(moveWorkspaceToBag(state, 1, 999), state);
  assert.equal(moveWorkspaceToBag(state, 999, 0), state);
});

test("bag deletion counts external links and preserves other bags and annotations", () => {
  let state = addWorkspaceBag(initialWorkspaces(), "Delete");
  const bag = state.bags[0].id;
  state = switchWorkspace(state, bag);
  state = setWorkspaceFile(state, "source.pdf");
  state = savePageBookmark(state, { id: "p", page: 4, fileName: "source.pdf", savedAt: 1 });
  state = addWorkspace(state, bag);
  const secondId = state.activeId;
  state = switchWorkspace(state, 1);
  state = addLinkedWorkspacePages(state, { sourceWorkspaceId: bag, sourceFileName: "source.pdf",
    sourceSize: 6, sourceLastModified: 101, pages: [2, 4] });
  const surviving = state.items.find(item => item.id === 1);
  const plan = workspaceBagDeletionPlan(state, bag);
  assert.deepEqual(plan.workspaceIds, [bag, secondId]);
  assert.equal(plan.pdfCount, 1);
  assert.equal(plan.noteCount, 1);
  assert.equal(plan.externalLinks.length, 2);
  assert.equal(workspaceBagDeletionPlan(state, 0), null);
  assert.equal(removeWorkspaceBag(state, 0), state);
  const removed = removeWorkspaceBag(switchWorkspace(state, bag), bag);
  assert.deepEqual(removed.items, [surviving]);
  assert.equal(removed.activeId, 1);
  assert.equal(removed.nextId, state.nextId);
  assert.deepEqual(readWorkspaces(JSON.stringify(removed)), removed);
});

/** A bag whose every workspace holds a PDF. */
function fillBag(state, bagId) {
  let next = switchWorkspace(state, workspacesInBag(state, bagId)[0].id);
  next = setWorkspaceFile(next, `pdf-${next.activeId}.pdf`);
  while (workspacesInBag(next, bagId).length < MAX_WORKSPACES) next = setWorkspaceFile(addWorkspace(next, bagId), `pdf-${next.nextId}.pdf`);
  return next;
}

test("a PDF from outside never goes over another PDF, and a full bag is no dead end", () => {
  let state = initialWorkspaces();
  assert.deepEqual(workspaceForIncomingPdf(state, "Opened"), { state, workspaceId: 1 }, "the blank active workspace");
  state = setWorkspaceFile(state, "a.pdf");
  let place = workspaceForIncomingPdf(state, "Opened");
  assert.equal(place.state.activeId, 1, "the reader stays where it is until the PDF opens");
  assert.equal(place.workspaceId, 2);
  assert.equal(workspacesInBag(place.state, 0).length, 2);

  state = fillBag(state, 0);
  place = workspaceForIncomingPdf(state, "Opened");
  assert.equal(workspaceBags(place.state).at(-1).name, "Opened");
  assert.equal(place.state.items.find(item => item.id === place.workspaceId).bagId, place.state.bags.at(-1).id);

  // A bag with room comes before a new bag, and a new bag never repeats a name.
  state = addWorkspaceBag(state, "Opened");
  state = fillBag(state, state.bags[0].id);
  place = workspaceForIncomingPdf(state, "Opened");
  assert.equal(workspaceBags(place.state).at(-1).name, "Opened 2");
  const bag = place.state.bags.at(-1).id;
  place = workspaceForIncomingPdf(fillBag(place.state, bag), "Opened");
  assert.equal(workspaceBags(place.state).at(-1).name, "Opened 3");

  for (let i = workspaceBags(state).length; i < MAX_WORKSPACE_BAGS; i++) {
    state = addWorkspaceBag(state, `Bag ${i}`);
    state = fillBag(state, state.bags.at(-1).id);
  }
  assert.equal(workspaceForIncomingPdf(state, "Opened"), null, "only when every bag is full");
});
