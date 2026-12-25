import test from "node:test";
import assert from "node:assert/strict";
import { readRecentOpens, recordRecentOpen, recentPdfs, recentBookmarks } from "../src/recents.js";

const workspace = (id, fileName, notes = [], extra = {}) => ({ id, fileName, mode: fileName ? "pdf" : "empty", notes, linkedPages: [], ...extra });
const note = (page, savedAt, fileName, text = "") => ({ id: `${page}-${savedAt}`, kind: text ? "text" : "page", text, page, savedAt, fileName });

test("recent opens survive corrupt storage and keep each workspace once", () => {
  assert.deepEqual(readRecentOpens("{bad"), []);
  assert.deepEqual(readRecentOpens('{"a":1}'), []);
  assert.deepEqual(readRecentOpens('[3,"x",-1,2]'), [3, 2]);
  assert.deepEqual(recordRecentOpen([3, 2, 1], 2), [2, 3, 1]);
});

test("recent PDFs follow open order, skip emptied workspaces and stop at five", () => {
  const items = [1, 2, 3, 4, 5, 6, 7].map(id => workspace(id, id === 6 ? "" : `${id}.pdf`));
  assert.deepEqual(recentPdfs({ items }, [6, 7, 99, 1, 2, 3, 4, 5]).map(item => item.fileName),
    ["7.pdf", "1.pdf", "2.pdf", "3.pdf", "4.pdf"]);
});

test("recent bookmarks are newest first, limited to five and ignore stale files", () => {
  const items = [
    workspace(1, "a.pdf", [note(1, 10, "a.pdf"), note(2, 60, "a.pdf", "iki  satır\nmetin"), note(3, 99, "eski.pdf")]),
    workspace(2, "b.pdf", [note(4, 50, "b.pdf"), note(5, 20, "b.pdf"), note(6, 30, "b.pdf"), note(7, 40, "b.pdf")]),
  ];
  const result = recentBookmarks({ items });
  assert.deepEqual(result.map(item => item.page), [2, 4, 7, 6, 5]);
  assert.deepEqual(result[0], { workspaceId: 1, documentName: "a.pdf", page: 2, title: "a.pdf", text: "iki satır metin" });
});
