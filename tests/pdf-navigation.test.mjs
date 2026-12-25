import test from "node:test";
import assert from "node:assert/strict";
import { findTextMatches, searchableText, evictDistantPages, flattenOutline } from "../src/pdf-navigation.js";

test("PDF search finds text without runaway memory", () => {
  const content = searchableText({ items: [
    { str: "SURROGATE", hasEOL: false }, { str: "MODEL", hasEOL: true },
    { str: "and validation" },
  ] });
  assert.match(content, /SURROGATE MODEL/);
  assert.deepEqual(findTextMatches(content, "surrogate model", 8).map(item => item.page), [8]);
  assert.equal(findTextMatches("test TEST test", "test", 1, 2).length, 2);
  assert.deepEqual(findTextMatches("alpha", "", 1), []);
  assert.deepEqual(findTextMatches("alpha", "X".repeat(161), 1), []);
  assert.equal(findTextMatches("İstanbul", "istanbul", 1).length, 1);
});

test("words drawn with several fonts stay searchable, separate columns stay apart", () => {
  const at = (str, x, width, y = 700, hasEOL = false) => ({ str, width, height: 16, hasEOL, transform: [16, 0, 0, 16, x, y] });
  const text = searchableText({ items: [
    at("do", 60, 17.8), at("ğ", 77.8, 10.2), at("ru", 88, 14.2), at(" ", 102.2, 4.4), at("yön", 106.6, 25, 700, true),
    at("sol", 60, 20, 680), at("sağ", 300, 26, 680), at("önce", 200, 30, 680), at("2", 230.2, 5, 686),
  ] });
  assert.match(text, /^doğru +yön\nsol sağ önce2$/);
  assert.equal(findTextMatches(text, "DOĞRU YÖN", 1).length, 1);
  assert.equal(findTextMatches(text, "solsağ", 1).length, 0);
  // Text rotated by 90 degrees advances along y.
  const up = (str, y, width) => ({ str, width, height: 16, transform: [0, 16, -16, 0, 50, y] });
  assert.equal(searchableText({ items: [up("ça", 100, 17), up("ğ", 117, 10), up("rı", 127, 9)] }), "çağrı");
});

test("rendered page and thumbnail eviction protects visible items", () => {
  const rendered = Array.from({ length: 60 }, (_, index) => index);
  const evicted = evictDistantPages(rendered, new Set([1, 2, 3]), 2, 12);
  assert.equal(evicted.length, 48);
  assert.equal(evicted.includes(2), false);
  assert.equal(evicted.includes(3), false);
  assert.equal(evicted.includes(59), true);
  assert.deepEqual(evictDistantPages([1, 2], new Set([2]), 2, 12), []);
});

test("PDF outline depth/length capped and nested section titles retained", () => {
  const outline = [{ title: "Chapter 1", dest: [{ num: 1 }, { name: "Fit" }], items: [
    { title: "Methods", dest: "methods", items: [{ title: "Data", dest: "data" }] },
  ] }, { title: "Appendix", url: "https://example.com" }];
  const flattened = flattenOutline(outline);
  assert.deepEqual(flattened.map(item => [item.title, item.depth]),
    [["Chapter 1", 0], ["Methods", 1], ["Data", 2], ["Appendix", 0]]);
  assert.equal(flattenOutline(outline, 2).length, 2);
  assert.equal(flattenOutline(outline, 10, 0).length, 2);
});
