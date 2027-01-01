import { t } from "./i18n.js";
const DB_NAME = "pdf-viewer-workspace-files-v1";
const STORE_NAME = "pdfs";
let databasePromise;

export function openDatabase() {
  if (databasePromise) return databasePromise;
  if (typeof indexedDB === "undefined") return Promise.reject(new Error(t("Kayıt alanı kullanılamıyor")));
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: "workspaceId" });
      if (!db.objectStoreNames.contains("workspace-metadata")) db.createObjectStore("workspace-metadata", { keyPath: "key" });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); databasePromise = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error(t("PDF depolaması açılamadı")));
    request.onblocked = () => reject(new Error(t("PDF depolaması başka sekmede kilitlendi")));
  }).catch((error) => {
    databasePromise = null;
    throw error;
  });
  return databasePromise;
}

/**
 * A desktop shell can keep a PDF where the user has it: the record then holds a
 * link to that file instead of a copy. A File with a `pdfLink` property, as the
 * shell hands it over, is stored that way.
 */
let linkedReader = null;

/** `reader(linkId)` resolves to the file as it is now on the disk, or rejects. */
export function setLinkedPdfReader(reader) {
  linkedReader = reader;
}

export function pdfRecord(workspaceId, file) {
  const record = {
    workspaceId, name: file.name, type: file.type || "application/pdf",
    lastModified: file.lastModified || Date.now(),
  };
  const linkId = file.pdfLink?.id;
  return typeof linkId === "string" && linkId
    ? { ...record, link: { id: linkId, size: file.size } }
    : { ...record, blob: file };
}

/** The size of the stored PDF, whether it is a copy or a link. */
export function recordSize(record) {
  return record?.blob?.size ?? record?.link?.size ?? record?.size ?? 0;
}

async function transaction(mode, requestFactory) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    let result;
    let request;
    try {
      request = requestFactory(tx.objectStore(STORE_NAME));
    } catch (error) {
      tx.abort();
      reject(error);
      return;
    }
    request.onsuccess = () => { result = request.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || new Error(t("PDF depolaması başarısız")));
    tx.onabort = () => reject(tx.error || new Error(t("PDF işlemi iptal edildi")));
  });
}

export async function saveWorkspacePdf(workspaceId, file) {
  if (!Number.isSafeInteger(workspaceId) || workspaceId < 1 || !file) throw new Error(t("Çalışma alanının PDF'si geçersiz"));
  await transaction("readwrite", (store) => store.put(pdfRecord(workspaceId, file)));
}

/**
 * Replace a PDF only when its associated localStorage metadata can be written.
 *
 * Writing metadata from the IDB put request's success callback allows aborting
 * the still-open transaction if localStorage rejects. The previously committed
 * PDF then remains unchanged. If IDB aborts after metadata was written, attempt
 * a compensating localStorage rollback before reporting the failure.
 */
export function replaceWorkspacePdfInDatabase(db, workspaceId, file, metadata) {
  if (!Number.isSafeInteger(workspaceId) || workspaceId < 1 || !file ||
    typeof metadata?.commit !== "function" || typeof metadata.rollback !== "function") {
    throw new Error(t("Geçersiz PDF değiştirme işlemi"));
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    let metadataCommitted = false;
    let primaryError = null;
    const request = tx.objectStore(STORE_NAME).put(pdfRecord(workspaceId, file));
    request.onsuccess = () => {
      try {
        metadata.commit();
        metadataCommitted = true;
      } catch (error) {
        primaryError = error;
        try { tx.abort(); } catch { /* Already aborted */ }
      }
    };
    request.onerror = () => { primaryError = request.error; };
    tx.oncomplete = () => resolve();
    tx.onabort = () => {
      if (metadataCommitted) {
        try { metadata.rollback(); } catch (rollbackError) {
          reject(new AggregateError(
            [primaryError || tx.error || new Error(t("PDF işlemi iptal edildi")), rollbackError],
            t("PDF kaydı geri alındı ancak çalışma alanının bilgileri geri alınamadı"),
          ));
          return;
        }
      }
      reject(primaryError || tx.error || new Error(t("PDF kaydı iptal edildi; önceki PDF korundu")));
    };
    tx.onerror = () => { primaryError ||= tx.error; };
  });
}

export async function replaceWorkspacePdfWithMetadata(workspaceId, file, metadata) {
  const db = await openDatabase();
  return replaceWorkspacePdfInDatabase(db, workspaceId, file, metadata);
}

export async function loadWorkspacePdf(workspaceId) {
  if (!Number.isSafeInteger(workspaceId) || workspaceId < 1) return null;
  const record = await transaction("readonly", (store) => store.get(workspaceId));
  if (record?.link) return loadLinkedPdf(record);
  if (!record?.blob) return null;
  return new File([record.blob], record.name, {
    type: record.type || "application/pdf",
    lastModified: record.lastModified || Date.now(),
  });
}

/** Error of a linked PDF that is no longer where it was. */
export class MissingLinkedPdfError extends Error {
  constructor(name, linkId) {
    super(t("“{0}” diskte bulunamadı. Taşındıysa yerini göster.", name));
    this.name = "MissingLinkedPdfError";
    this.linkId = linkId;
  }
}

/**
 * Read a linked PDF from the disk. When the file changed there since it was
 * stored, the record follows it and the file is marked `changedOnDisk`, so the
 * page can say that highlights may no longer sit on their text.
 */
async function loadLinkedPdf(record) {
  if (!linkedReader) throw new MissingLinkedPdfError(record.name, record.link.id);
  let disk;
  try {
    disk = await linkedReader(record.link.id);
  } catch (error) {
    if (error?.missing) throw new MissingLinkedPdfError(record.name, record.link.id);
    throw error;
  }
  const file = new File([disk], record.name, { type: record.type || "application/pdf", lastModified: disk.lastModified });
  file.pdfLink = { id: record.link.id };
  if (file.size !== record.link.size || file.lastModified !== record.lastModified) {
    file.changedOnDisk = true;
    await transaction("readwrite", (store) => store.put(pdfRecord(record.workspaceId, file)));
  }
  return file;
}

export async function deleteWorkspacePdf(workspaceId) {
  if (!Number.isSafeInteger(workspaceId) || workspaceId < 1) return;
  await transaction("readwrite", (store) => store.delete(workspaceId));
}

/** Enumerate stored PDF metadata; the Blob is not read into an ArrayBuffer. */
export async function listWorkspacePdfs() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const records = [];
    const tx = db.transaction(STORE_NAME, "readonly");
    const request = tx.objectStore(STORE_NAME).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const item = cursor.value;
      records.push({
        workspaceId: item.workspaceId,
        name: typeof item.name === "string" ? item.name : "",
        size: recordSize(item),
        linkId: item.link?.id || null,
        lastModified: item.lastModified ?? 0,
      });
      cursor.continue();
    };
    tx.oncomplete = () => resolve(records);
    tx.onerror = () => reject(tx.error || new Error(t("PDF listesi okunamadı")));
    tx.onabort = () => reject(tx.error || new Error(t("PDF listesi iptal edildi")));
  });
}

/** Prevent deletion when the underlying PDF was changed after the confirmation dialog opened. */
export async function deleteWorkspacePdfIfMatches(workspaceId, expected) {
  if (!Number.isSafeInteger(workspaceId) || workspaceId < 1 || !expected
    || typeof expected.name !== "string" || !Number.isFinite(expected.size)) {
    throw new Error(t("Geçersiz PDF kaydı"));
  }
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let removed = false;
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(workspaceId);
    request.onsuccess = () => {
      const item = request.result;
      if (item && item.name === expected.name
        && recordSize(item) === expected.size
        && (item.lastModified ?? 0) === expected.lastModified) {
        store.delete(workspaceId);
        removed = true;
      }
    };
    tx.oncomplete = () => resolve(removed);
    tx.onerror = () => reject(tx.error || new Error(t("PDF silinemedi")));
    tx.onabort = () => reject(tx.error || new Error(t("PDF silme işlemi iptal edildi")));
  });
}
