import en from "./locales/en.js";
import de from "./locales/de.js";
import es from "./locales/es.js";
import fr from "./locales/fr.js";
import it from "./locales/it.js";

// Turkish is the source language: its texts are the keys of every dictionary.
const dictionaries = { en, de, es, fr, it };
// Outside a browser (unit tests) there is no public/language.js.
export const language = globalThis.pdfLanguage?.current ?? "tr";
const plural = new Intl.PluralRules(language);
/** For numbers, sizes and sorting. */
export const locale = globalThis.navigator?.language?.startsWith(language) ? navigator.language : language;

/** Fills "{0}" with a value and "{0|page|pages}" with the form that value needs. */
export function format(text, values, rules = plural) {
  return text.replace(/\{(\d+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g, (_match, index, one, other) =>
    one === undefined ? String(values[index]) : rules.select(Number(values[index])) === "one" ? one : other);
}

export function t(source, ...values) {
  return format(dictionaries[language]?.[source] ?? (language === "tr" ? source : en[source] ?? source), values);
}

const ATTRIBUTES = ["title", "aria-label", "placeholder"];

/** Replaces the Turkish texts of index.html. Runs once, before anything else is added to the page. */
export function translatePage() {
  if (language !== "tr") {
    const texts = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const node = texts.currentNode;
      const source = node.data.trim().replace(/\s+/g, " ");
      if (!source || /^(SCRIPT|STYLE)$/.test(node.parentElement.tagName)) continue;
      const translated = t(source);
      if (translated !== source) node.data = node.data.replace(node.data.trim(), () => translated);
    }
    for (const element of document.querySelectorAll(ATTRIBUTES.map(name => `[${name}]`).join())) {
      for (const name of ATTRIBUTES) {
        if (element.hasAttribute(name)) element.setAttribute(name, t(element.getAttribute(name)));
      }
    }
  }
  delete document.documentElement.dataset.translating;
}
