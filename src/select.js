// Draws a <select> as a button with the app's own list, because the browser's
// list cannot be styled. The <select> stays in the page and keeps the options,
// the value and the change event, so the code that uses it does not change.
// Keyboard and screen reader behaviour follow the ARIA select-only combobox.

let openSelect = null; // { close, contains }

/** Returns a function that redraws the button after `select.value` was set by code. */
export function enhanceSelect(select) {
  const box = document.createElement("div");
  const button = document.createElement("button");
  const list = document.createElement("div");
  const listId = `${select.id}List`;
  box.className = "select-box";
  button.type = "button";
  button.id = `${select.id}Button`;
  button.className = "select-button";
  button.setAttribute("role", "combobox");
  button.setAttribute("aria-haspopup", "listbox");
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", listId);
  list.id = listId;
  list.className = "select-list";
  list.setAttribute("role", "listbox");
  list.popover = "manual"; // Above dialogs, and not clipped by the sidebar.

  const label = document.querySelector(`label[for="${select.id}"]`);
  if (label) label.htmlFor = button.id;
  const name = select.getAttribute("aria-label") ?? label?.textContent.trim();
  if (name) list.setAttribute("aria-label", name);
  if (select.hasAttribute("aria-label")) {
    button.setAttribute("aria-label", name);
    select.removeAttribute("aria-label");
  }
  select.before(box);
  box.append(select, button, list);
  select.classList.add("select-source");
  select.tabIndex = -1;
  select.setAttribute("aria-hidden", "true");

  let active = -1;
  let typed = "";
  let typedAt = 0;
  const isOpen = () => openSelect?.button === button;

  function fill(target, option) {
    const text = document.createElement("span");
    text.className = "select-text";
    text.textContent = option?.dataset.name ?? option?.textContent ?? "";
    if (option?.lang) text.lang = option.lang;
    target.replaceChildren(text);
    if (option?.dataset.detail) {
      const detail = document.createElement("span");
      detail.className = "select-detail";
      detail.textContent = option.dataset.detail;
      target.append(detail);
    }
  }

  function refresh() {
    fill(button, select.selectedOptions[0]);
    button.disabled = select.disabled;
    if (!isOpen()) return;
    // The page may redraw its options while the list is open.
    if (button.disabled || !select.options.length) { close(); return; }
    fillList();
    place();
    setActive(active);
  }

  function setActive(index) {
    active = Math.max(0, Math.min(index, list.children.length - 1));
    for (const [position, row] of [...list.children].entries()) row.classList.toggle("is-active", position === active);
    const row = list.children[active];
    if (!row) return;
    button.setAttribute("aria-activedescendant", row.id);
    row.scrollIntoView({ block: "nearest" });
  }

  function fillList() {
    list.replaceChildren(...[...select.options].map((option, index) => {
      const row = document.createElement("div");
      row.id = `${listId}-${index}`;
      row.className = "select-option";
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(option.selected));
      fill(row, option);
      row.addEventListener("pointermove", () => { if (active !== index) setActive(index); });
      row.addEventListener("click", () => choose(index));
      return row;
    }));
  }

  function open() {
    if (button.disabled || !select.options.length) return;
    openSelect?.close();
    fillList();
    list.showPopover();
    openSelect = { button, close, place, contains: target => box.contains(target) };
    button.setAttribute("aria-expanded", "true");
    place();
    setActive(select.selectedIndex);
  }

  function place() {
    const gap = 5;
    const edge = 8;
    const anchor = button.getBoundingClientRect();
    list.style.minWidth = `${anchor.width}px`;
    list.style.maxHeight = "";
    const below = innerHeight - anchor.bottom - gap - edge;
    const above = anchor.top - gap - edge;
    const upwards = list.offsetHeight > below && above > below;
    list.style.maxHeight = `${Math.min(list.offsetHeight, upwards ? above : below)}px`;
    list.style.top = `${upwards ? anchor.top - gap - list.offsetHeight : anchor.bottom + gap}px`;
    list.style.left = `${Math.max(edge, Math.min(anchor.left, innerWidth - list.offsetWidth - edge))}px`;
  }

  function close() {
    if (!isOpen()) return;
    openSelect = null;
    list.hidePopover();
    button.setAttribute("aria-expanded", "false");
    button.removeAttribute("aria-activedescendant");
  }

  function choose(index) {
    close();
    if (index < 0 || index === select.selectedIndex) return;
    select.selectedIndex = index;
    refresh();
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function typeAhead(key) {
    const now = performance.now();
    typed = now - typedAt > 700 ? key : typed + key;
    typedAt = now;
    const rows = [...select.options].map(option => option.textContent.trim().toLocaleLowerCase());
    // A single letter moves on to the next match, as in a native list.
    const start = typed.length === 1 ? active + 1 : active;
    const order = rows.map((_, offset) => (start + offset) % rows.length);
    const match = order.find(index => rows[index].startsWith(typed.toLocaleLowerCase()));
    if (match !== undefined) setActive(match);
  }

  button.addEventListener("click", () => {
    button.focus(); // Safari does not focus a clicked button.
    if (isOpen()) close(); else open();
  });
  button.addEventListener("blur", close);
  // Keep the focus on the button while the list is used.
  list.addEventListener("pointerdown", event => event.preventDefault());
  list.addEventListener("mousedown", event => event.preventDefault());
  button.addEventListener("keydown", event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const { key } = event;
    const letter = key.length === 1 && key !== " ";
    if (!isOpen()) {
      if (!letter && !["ArrowDown", "ArrowUp", "Enter", " "].includes(key)) return;
      open();
      if (letter && isOpen()) typeAhead(key);
    } else if (key === "Tab") {
      close();
      return;
    } else if (key === "Escape") close();
    else if (key === "Enter" || key === " ") choose(active);
    else if (key === "ArrowDown") setActive(active + 1);
    else if (key === "ArrowUp") setActive(active - 1);
    else if (key === "Home" || key === "PageUp") setActive(0);
    else if (key === "End" || key === "PageDown") setActive(list.children.length - 1);
    else if (letter) typeAhead(key);
    else return;
    // Escape must not also close the dialog or the sidebar, nor an arrow turn the page.
    event.preventDefault();
    event.stopPropagation();
  });
  select.addEventListener("change", refresh);
  new MutationObserver(refresh).observe(select, { childList: true, attributes: true, attributeFilter: ["disabled"] });
  refresh();
  return refresh;
}

addEventListener("pointerdown", event => { if (openSelect && !openSelect.contains(event.target)) openSelect.close(); }, true);
addEventListener("scroll", event => { if (openSelect && !openSelect.contains(event.target)) openSelect.place(); }, true);
addEventListener("resize", () => openSelect?.close());
