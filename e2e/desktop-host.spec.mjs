import { test, expect } from "@playwright/test";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";
import { createLinkedPdf, lockedPdf } from "../tests/helpers/feature-fixtures.mjs";

// Stand in for the desktop shell by replacing the same module it replaces.
async function openWithHost(page) {
  await page.route("**/pdf/src/platform.js*", route => route.fulfill({
    contentType: "text/javascript",
    body: `export const saveFile = async (blob, name) => { window.saved = { name, size: blob.size }; return window.allowSave !== false; };
      export const connectHost = actions => { window.host = actions; };
      export const publishRecents = recents => { window.recents = recents; };
      export const publishLanguage = language => { window.hostLanguage = language; };
      export const publishTheme = choice => { window.hostTheme = choice; };
      export const openExternalUrl = async url => { window.openedUrl = url; };
      export const printPdf = async ({ blob, name, password }) => {
        window.printed = { name, password, bytes: Array.from(new Uint8Array(await blob.arrayBuffer())) };
      };
      export const readLinkedPdf = async id => {
        const disk = JSON.parse(sessionStorage.getItem("disk") || "{}")[id];
        if (!disk) throw Object.assign(new Error("missing"), { missing: true });
        return new File([Uint8Array.from(atob(disk.base64), char => char.charCodeAt(0))], "disk.pdf", { lastModified: disk.lastModified });
      };
      export const keepLinkedPdfs = ids => { window.keptLinks = ids; };
      export const locateLinkedPdf = async id => {
        window.located = id;
        const disk = JSON.parse(sessionStorage.getItem("disk") || "{}");
        disk[id] = JSON.parse(sessionStorage.getItem("moved"));
        sessionStorage.setItem("disk", JSON.stringify(disk));
        return true;
      };`,
  }));
  await page.goto("");
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
}
const openBytes = (page, name, buffer) => page.evaluate(async ([fileName, base64]) => {
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  await window.host.openExternalPdf(new File([bytes], fileName, { type: "application/pdf" }));
}, [name, Buffer.from(buffer).toString("base64")]);
const openExternal = (page, name, pages) =>
  openBytes(page, name, createPdfFixture(pages, { prefix: name.replace(/\W/g, " ").toUpperCase() }));
const label = page => page.locator("#activeWorkspaceLabel");

test("a PDF opened by the system never replaces an existing one", async ({ page }) => {
  await openWithHost(page);
  await openExternal(page, "first.pdf", 3);
  await expect(page.locator("#pageTotal")).toHaveText("3");
  await expect(label(page)).toHaveText("W1");
  await openExternal(page, "second.pdf", 4);
  await expect(page.locator("#pageTotal")).toHaveText("4");
  await expect(label(page)).toHaveText("W2");
  await openExternal(page, "first.pdf", 3);
  await expect(page.locator("#pageTotal")).toHaveText("3");
  await expect(label(page)).toHaveText("W1");
  expect(await page.evaluate(async () => {
    const { readWorkspaceData } = await import("/pdf/src/workspace-data.js");
    return (await readWorkspaceData()).state.items.map(item => item.fileName);
  })).toEqual(["first.pdf", "second.pdf"]);
});

test("a dropped PDF gets its own workspace like one opened by the system", async ({ page }) => {
  await openWithHost(page);
  await openExternal(page, "first.pdf", 3);
  await expect(page.locator("#pageTotal")).toHaveText("3");
  await page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "dropped.pdf", { type: "application/pdf" }));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  }, Buffer.from(createPdfFixture(2, { prefix: "DROPPED" })).toString("base64"));
  await expect(page.locator("#pageTotal")).toHaveText("2");
  await expect(label(page)).toHaveText("W2");
  await expect(page.locator("#replaceDialog")).toBeHidden();
  expect(await page.evaluate(async () => {
    const { readWorkspaceData } = await import("/pdf/src/workspace-data.js");
    return (await readWorkspaceData()).state.items.map(item => item.fileName);
  })).toEqual(["first.pdf", "dropped.pdf"]);
});

test("a full collection opens the next PDF in a new one instead of refusing it", async ({ page }) => {
  test.setTimeout(120_000);
  await openWithHost(page);
  for (let number = 1; number <= 21; number++) {
    await openExternal(page, `file-${number}.pdf`, 1);
    await expect(page.locator("#fileLabel")).toHaveText(`file-${number}.pdf`);
  }
  const state = await page.evaluate(async () => {
    const { readWorkspaceData } = await import("/pdf/src/workspace-data.js");
    return (await readWorkspaceData()).state;
  });
  expect(state.items).toHaveLength(21);
  expect(state.bags.map(bag => bag.name)).toEqual(["Açılan PDF'ler"]);
  expect(state.items.at(-1)).toMatchObject({ fileName: "file-21.pdf", bagId: state.bags[0].id });
  expect(state.activeId).toBe(state.items.at(-1).id);
});

test("a linked PDF is read from the disk, follows changes and can be found again after a move", async ({ page }) => {
  await openWithHost(page);
  const first = Buffer.from(createPdfFixture(3, { prefix: "ON DISK" })).toString("base64");
  await page.evaluate(async base64 => {
    sessionStorage.setItem("disk", JSON.stringify({ a1: { base64, lastModified: 1000 } }));
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const file = new File([bytes], "linked.pdf", { type: "application/pdf", lastModified: 1000 });
    file.pdfLink = { id: "a1" };
    await window.host.openExternalPdf(file);
  }, first);
  await expect(page.locator("#pageTotal")).toHaveText("3");
  const record = () => page.evaluate(() => new Promise(resolve => {
    indexedDB.open("pdf-viewer-workspace-files-v1").onsuccess = event => {
      event.target.result.transaction("pdfs").objectStore("pdfs").get(1).onsuccess = got => {
        const value = got.target.result;
        resolve({ link: value.link, hasCopy: Boolean(value.blob), lastModified: value.lastModified });
      };
    };
  }));
  expect(await record()).toMatchObject({ link: { id: "a1" }, hasCopy: false, lastModified: 1000 });

  // A changed file opens in its new form, and the record follows it.
  await page.evaluate(base64 => sessionStorage.setItem("disk", JSON.stringify({ a1: { base64, lastModified: 2000 } })),
    Buffer.from(createPdfFixture(4, { prefix: "ON DISK" })).toString("base64"));
  await page.reload();
  await expect(page.locator("#pageTotal")).toHaveText("4");
  await expect(page.locator("#toast")).toContainText("diskte değişmiş");
  expect((await record()).lastModified).toBe(2000);

  // A moved file keeps its bookmarks and opens again once its place is shown.
  await page.evaluate(() => {
    sessionStorage.setItem("moved", JSON.parse(sessionStorage.getItem("disk")).a1 && JSON.stringify(JSON.parse(sessionStorage.getItem("disk")).a1));
    sessionStorage.setItem("disk", "{}");
  });
  await page.reload();
  await expect(page.locator("#toast")).toContainText("diskte bulunamadı");
  await page.locator("#toast button").click();
  await expect(page.locator("#pageTotal")).toHaveText("4");
  expect(await page.evaluate(() => window.located)).toBe("a1");
});

test("recent PDFs and bookmarks are published and lead back to their page", async ({ page }) => {
  await openWithHost(page);
  await openExternal(page, "first.pdf", 3);
  await expect(page.locator("#pageTotal")).toHaveText("3");
  await page.locator("#pageInput").fill("3");
  await page.locator("#pageInput").press("Enter");
  // The menu closes while the reader is still scrolling to the page.
  await expect(async () => {
    await page.locator('.page-shell[data-index="2"]').click({ button: "right", position: { x: 20, y: 200 } });
    await page.locator("#bookmarkPage").click({ timeout: 500 });
  }).toPass();
  await openExternal(page, "second.pdf", 4);
  await expect(page.locator("#pageTotal")).toHaveText("4");
  await expect.poll(() => page.evaluate(() => window.recents)).toEqual({
    pdfs: [{ workspaceId: 2, fileName: "second.pdf" }, { workspaceId: 1, fileName: "first.pdf" }],
    bookmarks: [{ workspaceId: 1, documentName: "first.pdf", page: 3, title: "first.pdf", text: "" }],
  });
  await page.evaluate(() => window.host.openBookmark(window.recents.bookmarks[0]));
  await expect(label(page)).toHaveText("W1");
  await expect(page.locator("#pageInput")).toHaveValue("3");
  await page.evaluate(() => window.host.openRecentPdf({ workspaceId: 2 }));
  await expect(page.locator("#pageTotal")).toHaveText("4");
});

test("the workspace list names the PDF, and warns where there is none", async ({ page }) => {
  await openWithHost(page);
  const rows = page.locator(".workspace-choice");
  await page.locator("#menuButton").click();
  await expect(rows).toHaveText(["W1 - PDF yok"]);
  await expect(rows.locator("svg")).toHaveCount(1);
  await page.locator("#closeSidebar").click();
  await openExternal(page, "first.pdf", 3);
  await openExternal(page, "second.pdf", 4);
  await expect(page.locator("#pageTotal")).toHaveText("4");
  await page.locator("#menuButton").click();
  await page.locator("#createWorkspace").click();
  if (!(await page.locator("#workspaceSidebar").evaluate(el => el.classList.contains("is-open")))) await page.locator("#menuButton").click();
  await expect(rows).toHaveText([
    "W1 - first.pdf", "W2 - second.pdf", "W3 - PDF yok",
  ]);
  await expect(rows.locator("small")).toHaveCount(0);
});

test("a cancelled save is not reported as a finished backup", async ({ page }) => {
  await openWithHost(page);
  await page.evaluate(() => { window.allowSave = false; window.host.backup(); });
  await expect(page.locator("#backupStatus")).toHaveText("Yedekleme iptal edildi.");
});

test("the shell opens web links and prints the original file with its password", async ({ page }) => {
  await openWithHost(page);
  await openBytes(page, "links.pdf", createLinkedPdf());
  await page.locator(".pdf-link").first().click();
  await expect(page.locator("#askDialogMessage")).toHaveText("https://example.com/makale?id=1");
  expect(await page.evaluate(() => window.openedUrl)).toBeUndefined();
  await page.locator("#askDialogConfirm").click();
  await expect.poll(() => page.evaluate(() => window.openedUrl)).toBe("https://example.com/makale?id=1");
  expect(page.context().pages()).toHaveLength(1);

  const opening = openBytes(page, "locked.pdf", lockedPdf());
  await page.locator("#askDialogInput").fill("gizli-parola");
  await page.keyboard.press("Enter");
  await opening;
  await expect(page.locator("#pageTotal")).toHaveText("2");
  await page.evaluate(() => window.host.print());
  await expect.poll(() => page.evaluate(() => window.printed?.name)).toBe("locked.pdf");
  const printed = await page.evaluate(() => window.printed);
  expect(printed.password).toBe("gizli-parola");
  expect(Buffer.from(printed.bytes).equals(lockedPdf())).toBe(true);
});

test("a compilation with a protected source prints from rendered pages and maps its links", async ({ page }) => {
  await openWithHost(page);
  await openBytes(page, "links.pdf", createLinkedPdf());
  await expect(page.locator("#pageTotal")).toHaveText("3");
  const opening = openBytes(page, "locked.pdf", lockedPdf());
  await page.locator("#askDialogInput").fill("gizli-parola");
  await page.keyboard.press("Enter");
  await opening;
  await expect(page.locator("#pageTotal")).toHaveText("2");
  // Workspace 3 holds page 1 and 3 of links.pdf and page 2 of locked.pdf.
  await page.evaluate(async () => {
    const store = await import("/pdf/src/workspace-store.js");
    const { readWorkspaceData, saveWorkspaceData } = await import("/pdf/src/workspace-data.js");
    const { loadWorkspacePdf } = await import("/pdf/src/pdf-storage.js");
    const data = await readWorkspaceData();
    let state = store.addWorkspace(data.state);
    for (const [id, pages] of [[1, [1, 3]], [2, [2]]]) {
      const file = await loadWorkspacePdf(id);
      state = store.addLinkedWorkspacePages(state, { sourceWorkspaceId: id, sourceFileName: file.name,
        sourceSize: file.size, sourceLastModified: file.lastModified, pages });
    }
    await saveWorkspaceData(state, data.revision);
  });
  await page.reload();
  await page.locator("#askDialogInput").fill("gizli-parola");
  await page.keyboard.press("Enter");
  await expect(page.locator("#pageTotal")).toHaveText("3");
  await page.getByTitle("Belgedeki yerine git").first().click(); // page 3 of the source is page 2 here
  await expect(page.locator("#pageInput")).toHaveValue("2");

  await page.evaluate(() => window.host.print());
  await page.locator("#confirmPrint").click();
  await expect.poll(() => page.evaluate(() => Boolean(window.printed))).toBe(true);
  const bytes = await page.evaluate(() => window.printed.bytes);
  const paper = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  expect(paper.numPages).toBe(3);
});
