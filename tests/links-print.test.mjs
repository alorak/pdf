import test from "node:test";
import assert from "node:assert/strict";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { createLinkedPdf, lockedPdf } from "./helpers/feature-fixtures.mjs";
import { safeLinkUrl, linkTargets, resolveDestination } from "../src/pdf-links.js";
import { parsePageRange } from "../src/print-pages.js";
import { loadPdf, rememberedPassword } from "../src/pdf-open.js";

test("only web and mail addresses become links", () => {
  assert.equal(safeLinkUrl("https://example.com/a?b=1"), "https://example.com/a?b=1");
  assert.equal(safeLinkUrl("mailto:a@example.com"), "mailto:a@example.com");
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "tauri://localhost", "makale", "", null]) {
    assert.equal(safeLinkUrl(url), null);
  }
});

test("link areas follow wrapped lines and destinations resolve to page and height", async () => {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(createLinkedPdf()), verbosity: 0 }).promise;
  const page = await doc.getPage(1);
  const targets = linkTargets(await page.getAnnotations(), page.getViewport({ scale: 1 }));
  assert.equal(targets.length, 3, "the script link is dropped");
  assert.equal(targets[0].url, "https://example.com/makale?id=1");
  assert.equal(targets[0].boxes.length, 2);
  assert.ok(Math.abs(targets[0].boxes[0].top - 100 * (842 - 630) / 842) < 0.01);
  assert.deepEqual(await resolveDestination(doc, targets[1].dest), { page: 3, top: 700 });
  assert.equal(targets[2].action, "NextPage");
  assert.equal(await resolveDestination(doc, "missing"), null);
});

test("page ranges accept lists and reject anything outside the document", () => {
  assert.deepEqual(parsePageRange("1-3, 8,2", 10), [1, 2, 3, 8]);
  assert.deepEqual(parsePageRange("4 – 5", 10), [4, 5]);
  for (const bad of ["", "0", "3-1", "9-11", "a", "1-", "1;2"]) assert.equal(parsePageRange(bad, 10), null);
});

test("a protected PDF asks again after a wrong password and remembers the right one", async () => {
  const file = { name: "locked.pdf", size: 1, lastModified: 2 };
  const open = ask => loadPdf(pdfjs, file, new Uint8Array(lockedPdf()), ask).promise;
  await assert.rejects(open(null), { name: "PasswordException" });
  await assert.rejects(open(async () => null), { name: "PasswordException" });
  assert.equal(rememberedPassword(file), null);
  const asked = [];
  const answers = ["yanlis", "gizli-parola"];
  assert.equal((await open(async ({ wrong }) => { asked.push(wrong); return answers.shift(); })).numPages, 2);
  assert.deepEqual(asked, [false, true]);
  assert.equal((await open(null)).numPages, 2, "previews can use it without asking");
  assert.equal(rememberedPassword({ ...file, size: 3 }), null);
});
