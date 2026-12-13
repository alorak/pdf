import test from "node:test";
import assert from "node:assert/strict";
import {
  initialWorkspaces, readWorkspaces, addWorkspace, addWorkspaceBag, renameWorkspaceBag,
  switchWorkspace, removeWorkspace, setWorkspaceFile, savePageBookmark, addLinkedWorkspacePages,
  workspaceBags, workspacesInBag, activeWorkspaceBagId, MAX_WORKSPACES, MAX_WORKSPACE_BAGS,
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
