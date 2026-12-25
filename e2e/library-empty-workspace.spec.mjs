import { test, expect } from "@playwright/test";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";
import { initialWorkspaces, addWorkspaceBag, addWorkspace, switchWorkspace, setWorkspaceFile, savePageBookmark } from "../src/workspace-store.js";

async function openLibrary(page) {
  await page.locator("#menuButton").click();
  await page.locator("#openLibrary").click();
  await expect(page.locator("#libraryWorkspaceGrid")).toHaveAttribute("aria-busy", "false");
}

// Count programmatic requests instead of waiting for a negative file-chooser event.
async function trackAutomaticFilePickers(page) {
  await page.evaluate(() => {
    window.__automaticFilePickerCalls = 0;
    document.querySelector("#fileInput").click = () => {
      window.__automaticFilePickerCalls++;
    };
  });
}

async function expectEmptyWorkspace(page, label) {
  await expect(page.locator("#libraryPage")).toBeHidden();
  await expect(page.locator("#activeWorkspaceLabel")).toHaveText(label);
  await expect(page.locator("#emptyState")).toBeVisible();
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  await expect(page.locator("#emptyAddPagesButton")).toBeVisible();
  await expect(page.locator("#addLinkedPagesDialog")).toBeHidden();
  expect(await page.evaluate(() => window.__automaticFilePickerCalls)).toBe(0);
}

test("Library existing empty workspace opens the reader without prompting for a PDF", async ({ page }) => {
  await page.goto("");
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  await trackAutomaticFilePickers(page);

  await openLibrary(page);
  await expect(page.locator("#libraryWorkspaceGrid .library-workspace-select").first())
    .toContainText("Çalışma alanını aç");
  await page.locator("#libraryWorkspaceGrid .library-workspace-select").first().click();
  await expectEmptyWorkspace(page, "W1");

  // Choosing the page import explicitly still opens the linked-page selector.
  await page.locator("#emptyAddPagesButton").click();
  await expect(page.locator("#addLinkedPagesDialog")).toBeVisible();
  await page.locator("#closeAddLinkedPages").click();

  // Choosing the PDF import explicitly still invokes the native file picker.
  await page.evaluate(() => { delete document.querySelector("#fileInput").click; });
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#emptyOpenButton").click();
  await chooser;
});

test("Library new slot creates an empty workspace and allows both import paths", async ({ page }) => {
  await page.goto("");
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  await trackAutomaticFilePickers(page);

  await openLibrary(page);
  const cards = page.locator("#libraryWorkspaceGrid .library-workspace-select");
  await expect(cards.nth(1)).toHaveAttribute("aria-label", /Yeni çalışma alanı oluştur \(W2\)/);
  await cards.nth(1).click();
  await expectEmptyWorkspace(page, "W2");

  // Reopening either existing workspace does not silently choose an import method.
  await openLibrary(page);
  await page.locator("#libraryWorkspaceGrid .library-workspace-select").first().click();
  await expectEmptyWorkspace(page, "W1");
  await openLibrary(page);
  await page.locator("#libraryWorkspaceGrid .library-workspace-select").nth(1).click();
  await expectEmptyWorkspace(page, "W2");

  await expect.poll(async () => page.evaluate(async () => {
    const { readWorkspaceData } = await import("/pdf/src/workspace-data.js");
    return (await readWorkspaceData()).state.items.length;
  })).toBe(2);
  const state = await page.evaluate(async () => {
    const { readWorkspaceData } = await import("/pdf/src/workspace-data.js");
    return (await readWorkspaceData()).state;
  });
  expect(state.items.find(item => item.id === 2)?.fileName).toBe("");
});

test("Library bags show independent grids and survive reload", async ({ page }) => {
  await page.goto("");
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  await openLibrary(page);
  const cards = page.locator("#libraryWorkspaceGrid .library-workspace-select");
  await expect(cards).toHaveCount(2);
  await page.locator("#createWorkspaceBag").click();
  await page.locator("#askDialogInput").fill("Discarded");
  await page.keyboard.press("Escape");
  await expect(page.locator("#libraryBagSelect option")).toHaveCount(1);
  await page.locator("#createWorkspaceBag").click();
  await page.locator("#askDialogInput").fill("Research");
  await page.keyboard.press("Enter");
  await expect(page.locator("#libraryBagSelect")).toHaveValue("2");
  await expect(page.locator("#libraryWorkspaceCount")).toHaveText("1 / 20");
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toHaveAttribute("aria-label", /^W2:/);
  await page.locator("#libraryBagSelect").selectOption("0");
  await expect(cards.first()).toHaveAttribute("aria-label", /^W1:/);
  await page.locator("#libraryBagSelect").selectOption("2");
  await expect(cards.first()).toHaveAttribute("aria-label", /^W2:/);
  await cards.nth(1).click();
  await expect(page.locator("#activeWorkspaceLabel")).toHaveText("W3");
  await expect.poll(async () => page.evaluate(async () => {
    const { readWorkspaceData } = await import("/pdf/src/workspace-data.js");
    return (await readWorkspaceData()).state.items.length;
  })).toBe(3);
  await page.reload();
  await expect(page.locator("#activeWorkspaceLabel")).toHaveText("W3");
  await openLibrary(page);
  await expect(page.locator("#libraryBagSelect")).toHaveValue("2");
  await expect(page.locator("#libraryWorkspaceCount")).toHaveText("2 / 20");
  await expect(cards).toHaveCount(3);
  await page.locator("#libraryBagSelect").selectOption("0");
  await expect(page.locator("#libraryWorkspaceCount")).toHaveText("1 / 20");
  await expect(cards.first()).toHaveAttribute("aria-label", /^W1:/);
});

test("move preserves real PDF and bookmarks; bag deletion is scoped and atomic", async ({ page }) => {
  const pdf = createPdfFixture(3, { prefix: "BAG OPERATIONS" });
  let snapshot = setWorkspaceFile(initialWorkspaces(), "main.pdf");
  snapshot = addWorkspaceBag(snapshot, "Research");
  snapshot = switchWorkspace(snapshot, 2);
  snapshot = setWorkspaceFile(snapshot, "move.pdf");
  snapshot = savePageBookmark(snapshot, { id: "saved", page: 2, fileName: "move.pdf", savedAt: 1 });
  snapshot = addWorkspace(snapshot);
  snapshot = setWorkspaceFile(snapshot, "delete.pdf");
  snapshot = switchWorkspace(snapshot, 1);
  await page.goto("");
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  await page.evaluate(async ({ snapshot, bytes }) => {
    const mod = await import("/pdf/src/workspace-data.js");
    const { revision } = await mod.readWorkspaceData();
    const records = ["main.pdf", "move.pdf", "delete.pdf"].map((name, index) => ({
      workspaceId: index + 1, name, lastModified: 123,
      type: "application/pdf", blob: new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
    }));
    await mod.restoreWorkspaceBackup({ state: snapshot, records }, revision);
  }, { snapshot, bytes: [...pdf] });
  await page.reload();
  await expect(page.locator("#pageTotal")).toHaveText("3");
  await openLibrary(page);
  await expect(page.locator("#deleteWorkspaceBag")).toBeDisabled();
  await page.locator("#libraryBagSelect").selectOption("2");
  await page.getByRole("button", { name: "W2: Başka çantaya taşı", exact: true }).click();
  await expect(page.locator("#moveWorkspaceBagDialog")).toBeVisible();
  await page.locator("#moveWorkspaceBagTarget").selectOption("0");
  await page.locator("#confirmMoveWorkspaceBag").click();
  await expect(page.locator("#moveWorkspaceBagDialog")).toBeHidden();
  await expect(page.locator("#libraryWorkspaceCount")).toHaveText("1 / 20");
  await page.locator("#libraryBagSelect").selectOption("0");
  await expect(page.locator("#libraryWorkspaceCount")).toHaveText("2 / 20");
  await expect(page.locator("#libraryWorkspaceGrid")).toContainText("move.pdf");
  await page.locator("#libraryBagSelect").selectOption("2");
  await expect(page.locator("#libraryWorkspaceGrid")).toContainText("delete.pdf");
  await page.locator("#deleteWorkspaceBag").click();
  await expect(page.locator("#deleteWorkspaceBagSummary")).toContainText("1 çalışma alanı, 1 PDF");
  await expect(page.locator("#confirmDeleteWorkspaceBag")).toBeDisabled();
  await page.locator("#cancelDeleteWorkspaceBag").click();
  await expect(page.locator("#libraryWorkspaceGrid")).toContainText("delete.pdf");

  // A stale revision must leave both metadata and PDF blobs untouched.
  expect(await page.evaluate(async () => {
    const mod = await import("/pdf/src/workspace-data.js");
    const before = await mod.readWorkspaceBundle();
    try { await mod.deleteWorkspaceBagData(2, before.revision - 1); return false; }
    catch (error) {
      const after = await mod.readWorkspaceBundle();
      return error.name === "WorkspaceConflictError" && before.revision === after.revision
        && after.records.length === 3 && after.state.bags.length === 1;
    }
  })).toBe(true);

  await page.locator("#deleteWorkspaceBag").click();
  await page.locator("#deleteWorkspaceBagAcknowledged").check();
  await page.locator("#confirmDeleteWorkspaceBag").click();
  await expect(page.locator("#deleteWorkspaceBagDialog")).toBeHidden();
  await expect(page.locator("#libraryBagSelect")).toHaveValue("0");
  await expect(page.locator("#libraryBagSelect option")).toHaveCount(1);
  const result = await page.evaluate(async () => {
    const { readWorkspaceBundle } = await import("/pdf/src/workspace-data.js");
    const bundle = await readWorkspaceBundle();
    return { ids: bundle.state.items.map(item => item.id),
      notes: bundle.state.items.find(item => item.id === 2).notes.map(note => note.id),
      records: await Promise.all(bundle.records.map(async record => ({
        id: record.workspaceId, bytes: [...new Uint8Array(await record.blob.arrayBuffer())],
      }))) };
  });
  expect(result.ids).toEqual([1, 2]);
  expect(result.notes).toEqual(["saved"]);
  expect(result.records).toEqual([{ id: 1, bytes: [...pdf] }, { id: 2, bytes: [...pdf] }]);
  await page.reload();
  await expect(page.locator("#pageTotal")).toHaveText("3");
  await openLibrary(page);
  await expect(page.locator("#libraryWorkspaceCount")).toHaveText("2 / 20");
  await expect(page.locator("#libraryBagSelect option")).toHaveCount(1);
});
