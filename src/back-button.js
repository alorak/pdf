/**
 * The Back button or gesture of a phone closes what is open on top (a menu, a
 * dialog, the sidebar, the library) before it leaves the page.
 *
 * Every open layer has one history entry. Whatever opens or closes a layer does
 * not need to know: the entries follow the attributes of the watched elements.
 */

/** @param layers {{ element: Element, isOpen: () => boolean, close: () => void }[]} from bottom to top */
export function connectBackButton(layers, { history = window.history, target = window } = {}) {
  const openLayers = () => layers.filter((layer) => layer.isOpen());
  let entries = 0; // Ours, below and including the current one.
  let leaving = false; // Our own history.go() is under way.

  const removeEntries = (count) => {
    leaving = true;
    history.go(-count);
  };

  function sync() {
    if (leaving) return;
    const open = openLayers().length;
    while (entries < open) history.pushState({ layers: ++entries }, "");
    if (entries > open) removeEntries(entries - open);
  }

  target.addEventListener("popstate", (event) => {
    entries = event.state?.layers ?? 0;
    if (leaving) leaving = false;
    else for (const layer of openLayers().slice(entries).reverse()) layer.close();
    // Also covers a layer that refused to close, and Forward after one was closed.
    sync();
  });

  const observer = new MutationObserver(sync);
  for (const { element } of layers) {
    observer.observe(element, { attributes: true, attributeFilter: ["hidden", "open", "class"] });
  }
  // A reload keeps the entries of the layers that were open before it.
  if (history.state?.layers) removeEntries(history.state.layers);
  else sync();
}

/** Closes a dialog the way Escape does: its "cancel" listeners may refuse. */
export function cancelDialog(dialog) {
  if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
}
