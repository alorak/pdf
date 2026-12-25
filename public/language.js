// Interface language. A classic script in <head>, like theme.js: index.html is
// written in Turkish and stays hidden until src/i18n.js has translated it.
(() => {
  const KEY = "pdf-viewer-language";
  const SUPPORTED = ["en", "tr", "de", "es", "fr", "it"];
  const root = document.documentElement;
  const valid = (value) => (SUPPORTED.includes(value) ? value : "system");
  let choice = "system";
  try { choice = valid(localStorage.getItem(KEY)); } catch { /* Storage blocked */ }

  const system = (navigator.language || "").slice(0, 2).toLowerCase();
  const current = choice !== "system" ? choice : SUPPORTED.includes(system) ? system : "en";
  root.lang = current;
  if (current !== "tr") root.dataset.translating = "";

  window.pdfLanguage = {
    get choice() { return choice; },
    current,
    /** Takes effect when the page is loaded again. */
    set(value) {
      choice = valid(value);
      try {
        if (choice === "system") localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, choice);
      } catch { /* Storage blocked */ }
    },
  };
})();
