import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { readFileBytes } from "../src/file-bytes.js";

test("a file is read completely, never more than one block at a time", async () => {
  const content = Uint8Array.from({ length: 1000 }, (_, index) => index % 251);
  for (const block of [1, 7, 250, 999, 1000, 4096]) {
    const file = new Blob([content]);
    const { slice, arrayBuffer } = Blob.prototype;
    file.slice = function (from, to) { assert.ok(to - from <= block); return slice.call(this, from, to); };
    file.arrayBuffer = function () { assert.ok(this.size <= block, "read at once"); return arrayBuffer.call(this); };
    assert.deepEqual(await readFileBytes(file, block), content);
  }
  assert.equal((await readFileBytes(new Blob([]))).length, 0);
});

test("no module reads a whole file at once", () => {
  const folder = new URL("../src/", import.meta.url);
  for (const name of readdirSync(folder).filter(file => file.endsWith(".js") && file !== "file-bytes.js")) {
    assert.doesNotMatch(readFileSync(new URL(name, folder), "utf8"), /\bfile\.arrayBuffer\(\)/, name);
  }
});
