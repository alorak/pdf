import { test, expect } from "@playwright/test";

/** One page whose word changes font twice, as Turkish letters do in many Word and LaTeX PDFs. */
function splitFontPdf() {
  const stream = "BT 60 700 Td /F1 18 Tf (SUR) Tj /F2 18 Tf (RO) Tj /F1 18 Tf (GATE model) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>",
  ];
  let source = "%PDF-1.4\n";
  const offsets = objects.map((body, index) => {
    const offset = source.length;
    source += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = source.length;
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  return Buffer.from(`${source}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, "ascii");
}

test("a word drawn with several fonts is found and highlighted", async ({ page }) => {
  await page.goto("");
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#emptyOpenButton").click();
  await (await chooser).setFiles({ name: "split.pdf", mimeType: "application/pdf", buffer: splitFontPdf() });
  await page.locator("#confirmReplace").click();
  await expect(page.locator("#pageTotal")).toHaveText("1");
  await expect(page.locator(".textLayer span").first()).toBeAttached();
  await page.locator("#searchToggle").click();
  await page.locator("#searchQuery").fill("surrogate model");
  await expect(page.locator("#searchResults .search-result")).toHaveCount(1);
  await expect(page.locator(".page-search-highlight").first()).toBeVisible();
});
