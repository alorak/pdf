/**
 * In-page replacements for window.confirm() and window.prompt().
 * Desktop web views do not provide them reliably: some return null for prompt()
 * and some make confirm() asynchronous, so `if (!confirm())` never cancels.
 * Anything except an explicit press of the confirm button counts as a cancel.
 */
import { t } from "./i18n.js";
const $ = (id) => document.getElementById(id);
let settle = null;

export function isAskDialogOpen() {
  return Boolean($("askDialog")?.open);
}

function ask({ eyebrow = t("ONAY"), title, message = "", confirmLabel = t("Devam et"), danger = false, value = null, maxLength = 80, password = false, multiline = false }) {
  const dialog = $("askDialog");
  if (dialog.open) return Promise.resolve(null);
  const isPrompt = value !== null;
  const field = $("askDialogField");
  const line = $("askDialogInput");
  const area = $("askDialogText");
  // Long texts such as comments get a box with several lines.
  const input = multiline ? area : line;
  line.hidden = multiline;
  area.hidden = !multiline;
  (multiline ? line : area).disabled = true;
  const confirm = $("askDialogConfirm");
  $("askDialogEyebrow").textContent = eyebrow;
  $("askDialogTitle").textContent = title;
  $("askDialogMessage").textContent = message;
  $("askDialogMessage").hidden = !message;
  field.hidden = !isPrompt;
  input.disabled = !isPrompt;
  if (!multiline) input.type = password ? "password" : "text";
  input.maxLength = maxLength;
  input.value = value ?? "";
  confirm.textContent = confirmLabel;
  confirm.className = danger ? "danger-button" : "primary-button";
  dialog.returnValue = "";
  return new Promise((resolve) => {
    settle = () => {
      const answer = dialog.returnValue === "confirm" ? (isPrompt ? input.value : true) : null;
      input.value = ""; // Never leave a password behind in the page.
      resolve(answer);
    };
    dialog.showModal();
    if (isPrompt) input.select();
    else $("askDialogCancel").focus();
  });
}

export async function confirmAction(options) {
  return await ask(options) === true;
}

/** Resolves to the entered text, or null when cancelled. */
export function askText({ value = "", ...options }) {
  return ask({ ...options, value });
}

export function initAskDialog() {
  const dialog = $("askDialog");
  $("askDialogForm").addEventListener("submit", (event) => {
    event.preventDefault();
    dialog.close("confirm");
  });
  $("askDialogCancel").addEventListener("click", () => dialog.close(""));
  // A line break is typed with Enter; Command or Control with Enter confirms.
  $("askDialogText").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      dialog.close("confirm");
    }
  });
  dialog.addEventListener("cancel", () => { dialog.returnValue = ""; });
  dialog.addEventListener("close", () => {
    const done = settle;
    settle = null;
    done?.();
  });
}
