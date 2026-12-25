/**
 * One place that opens PDF files: same decoders and fonts for every view, and
 * passwords for protected files. Passwords live in this tab's memory only; they
 * are never written next to the PDF they protect.
 */
const passwords = new Map();
const fileKey = file => JSON.stringify([file?.name, file?.size, file?.lastModified]);

function documentOptions() {
  const base = import.meta.env?.BASE_URL;
  if (!base) return { isEvalSupported: false };
  return {
    isEvalSupported: false,
    wasmUrl: `${base}pdfjs-wasm/`,
    standardFontDataUrl: `${base}pdfjs-standard-fonts/`,
    cMapUrl: `${base}pdfjs-cmaps/`, cMapPacked: true,
    iccUrl: `${base}pdfjs-iccs/`,
  };
}

export function isPasswordError(error) {
  return error?.name === "PasswordException";
}

export function rememberedPassword(file) {
  return passwords.get(fileKey(file)) ?? null;
}

/**
 * Returns the PDF.js loading task. `askPassword({ fileName, wrong })` resolves to
 * the entered text or null; without it a protected file fails right away, which
 * is what background previews want.
 */
export function loadPdf(pdfjs, file, data, askPassword = null) {
  const key = fileKey(file);
  let entered = passwords.get(key);
  const task = pdfjs.getDocument({ data, password: entered, ...documentOptions() });
  if (askPassword) {
    task.onPassword = async (respond, reason) => {
      let answer = null;
      try {
        answer = await askPassword({ fileName: file.name, wrong: reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD });
      } catch (error) { console.warn("Password prompt failed:", error); }
      if (answer === null) return respond(new Error("Password prompt cancelled"));
      entered = answer;
      respond(answer);
    };
  }
  task.promise.then(() => { if (entered !== undefined) passwords.set(key, entered); }, () => {});
  return task;
}
