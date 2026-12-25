import test from "node:test";
import assert from "node:assert/strict";
import { isLinuxWebKit, opaqueContext } from "../src/canvas-context.js";

test("only WebKit on Linux draws its canvases in memory", () => {
  assert.equal(isLinuxWebKit("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15"), true);
  for (const other of [
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
    "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
  ]) assert.equal(isLinuxWebKit(other), false, other);
});

test("a page canvas is opaque", () => {
  const calls = [];
  opaqueContext({ getContext: (...args) => calls.push(args) });
  assert.equal(calls[0][0], "2d");
  assert.equal(calls[0][1].alpha, false);
});
