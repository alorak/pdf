import test from "node:test";
import assert from "node:assert/strict";
import { presentationLayout, presentationPageForKey } from "../src/presentation-layout.js";

test("landscape slides use the largest contained rectangle without distortion", () => {
  const layout = presentationLayout(1600, 900, 1280, 900, 2);
  assert.equal(layout.width, 1280);
  assert.equal(layout.height, 720);
  assert.equal(layout.renderScale, 1.6);
  const wide = presentationLayout(1600, 900, 2560, 720, 1);
  assert.equal(wide.width, 1280);
  assert.equal(wide.height, 720);
});

test("portrait and rotated aspect ratios fit and high DPI rendering is bounded", () => {
  const layout = presentationLayout(595, 842, 1920, 1080, 3);
  assert.equal(layout.height, 1080);
  assert.ok(Math.abs(layout.width / layout.height - 595 / 842) < 1e-10);
  const large = presentationLayout(1600, 900, 7680, 4320, 4);
  assert.ok(1600 * large.renderScale <= 4096);
  assert.ok(1600 * 900 * large.renderScale ** 2 <= 12_000_000);
  assert.equal(presentationLayout(595, 842, 0, 1080), null);
});

test("presentation keyboard navigation is bounded and independent of reader flow", () => {
  for (const key of ["ArrowRight", "ArrowDown", "PageDown", " "]) {
    assert.equal(presentationPageForKey(key, 2, 5), 3);
    assert.equal(presentationPageForKey(key, 5, 5), 5);
  }
  for (const key of ["ArrowLeft", "ArrowUp", "PageUp"]) {
    assert.equal(presentationPageForKey(key, 2, 5), 1);
    assert.equal(presentationPageForKey(key, 1, 5), 1);
  }
  assert.equal(presentationPageForKey("Home", 3, 5), 1);
  assert.equal(presentationPageForKey("End", 3, 5), 5);
  assert.equal(presentationPageForKey("Escape", 3, 5), null);
});
