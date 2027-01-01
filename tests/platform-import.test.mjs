import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// alorak/alpdf swaps the host module only where main.js imports it, so any other
// module that imported it would get the browser's behaviour inside the app.
test("only main.js imports the host module; the others get its functions passed in", () => {
  const folder = new URL("../src/", import.meta.url);
  const importers = readdirSync(folder).filter(name => name.endsWith(".js")
    && /from\s+["']\.\/platform\.js["']/.test(readFileSync(new URL(name, folder), "utf8")));
  assert.deepEqual(importers, ["main.js"]);
});
