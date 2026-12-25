// Colour theme. A classic script in <head>: modules run after the first paint,
// which would flash the light page. style.css holds the colours.
(() => {
  const KEY = "pdf-viewer-theme";
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: dark)");
  const valid = (value) => (value === "light" || value === "dark" ? value : "system");
  let choice = "system";
  try { choice = valid(localStorage.getItem(KEY)); } catch { /* Storage blocked */ }

  const apply = () => {
    const dark = choice === "dark" || (choice === "system" && system.matches);
    root.dataset.theme = dark ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#12161f" : "#f5f7fb");
  };
  apply();
  system.addEventListener?.("change", apply);

  window.pdfTheme = {
    get choice() { return choice; },
    set(value) {
      choice = valid(value);
      apply();
      try {
        if (choice === "system") localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, choice);
      } catch { /* Storage blocked: the choice lasts until the page closes. */ }
    },
  };
})();
