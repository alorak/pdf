import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseAst } from "vite";
import { format } from "../src/i18n.js";

const LANGUAGES = ["en", "de", "es", "fr", "it"];
const dictionaries = Object.fromEntries(await Promise.all(LANGUAGES.map(async language =>
  [language, (await import(`../src/locales/${language}.js`)).default])));
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

/** Texts alorak/alpdf puts into index.html in place of the browser wording. */
const DESKTOP_TEXTS = [
  "PDF dosyaları ve yer imleri bu uygulamada her workspace için ayrı saklanır. Uygulamayı kaldırmadan önce yedek al.",
  "içindeki PDF ve kaydedilmiş tüm metin yer imleri bu uygulamadan silinecek. Diğer workspace'ler korunacak.",
  "İşletim sisteminin bu uygulamaya ayırdığı tahmini alan.",
  "Depolama kotası",
  "Depolama kotası · tahmini",
];
/** Names that read the same in every language. */
const NAMES = new Set(["pdf", "W1", "English", "Türkçe", "Deutsch", "Español", "Français", "Italiano"]);

function sourceTexts() {
  const texts = new Set();
  for (const name of readdirSync(new URL("../src/", import.meta.url)).filter(file => file.endsWith(".js") && file !== "i18n.js")) {
    (function visit(node) {
      if (!node || typeof node !== "object") return;
      if (node.type === "CallExpression" && node.callee.name === "t") {
        const [source] = node.arguments;
        assert.equal(typeof source?.value, "string", `${name}: t() needs a plain text`);
        texts.add(source.value);
      }
      for (const key in node) if (key !== "type") visit(node[key]);
    })(parseAst(read(`../src/${name}`)));
  }
  return texts;
}

function pageTexts() {
  const html = read("../index.html").replace(/<!--[\s\S]*?-->|<(script|style)[\s\S]*?<\/\1>/g, "");
  const texts = [...html.matchAll(/\s(?:title|aria-label|placeholder)="([^"]+)"/g)].map(match => match[1]);
  texts.push(...html.replace(/<[^>]+>/g, "\0").split("\0").map(text => text.trim().replace(/\s+/g, " ")));
  return texts.map(text => text.replaceAll("&amp;", "&").replaceAll("&gt;", ">").replaceAll("&lt;", "<"))
    .filter(text => /\p{L}{2}/u.test(text) && !NAMES.has(text));
}

const used = new Set([...sourceTexts(), ...pageTexts(), ...DESKTOP_TEXTS]);
const placeholders = text => [...new Set([...text.matchAll(/\{(\d+)[|}]/g)].map(match => match[1]))].sort();

for (const language of LANGUAGES) {
  test(`${language} has every text of the interface, and nothing else`, () => {
    const dictionary = dictionaries[language];
    assert.deepEqual([...used].filter(text => !dictionary[text]), [], "missing");
    assert.deepEqual(Object.keys(dictionary).filter(text => !used.has(text)), [], "unused");
    for (const [source, translated] of Object.entries(dictionary)) {
      assert.deepEqual(placeholders(translated), placeholders(source), source);
      assert.doesNotMatch(translated, /[ğışİĞŞ]/, `still Turkish: ${source}`);
    }
  });
}

test("numbers choose between singular and plural", () => {
  const rules = new Intl.PluralRules("en");
  const text = "{0} {0|page|pages} in {1}";
  assert.equal(format(text, [1, "a.pdf"], rules), "1 page in a.pdf");
  assert.equal(format(text, [2, "a.pdf"], rules), "2 pages in a.pdf");
  assert.equal(format("{0} {0|page|pages}", [0], new Intl.PluralRules("fr")), "0 page");
  assert.equal(format("“{0}”", ["{1}"], rules), "“{1}”", "values are not filled in again");
});
