import { test, expect } from "@playwright/test";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";

const OPEN = { en: "Open PDF", tr: "PDF aç", de: "PDF öffnen", es: "Abrir PDF", fr: "Ouvrir un PDF", it: "Apri PDF" };

for (const [locale, language] of [["en-US", "en"], ["tr-TR", "tr"], ["de-AT", "de"], ["es-MX", "es"], ["fr-FR", "fr"], ["it-IT", "it"], ["ja-JP", "en"]]) {
  test.describe(locale, () => {
    test.use({ locale });
    test(`opens in ${language}`, async ({ page }) => {
      await page.goto("");
      await expect(page.locator("#emptyOpenButton")).toContainText(OPEN[language]);
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.locator("#languageChoice")).toHaveValue("system");
      if (language === "tr") return;

      const chooser = page.waitForEvent("filechooser");
      await page.locator("#emptyOpenButton").click();
      await (await chooser).setFiles({ name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from(createPdfFixture(3)) });
      await page.locator("#confirmReplace").click();
      await expect(page.locator("#pageTotal")).toHaveText("3");
      await page.locator("#menuButton").click();
      await page.locator("#openLibrary").click();
      await expect(page.locator(".library-workspace-card").first()).toBeVisible();
      // Every text and label on the page, hidden dialogs included.
      const turkish = await page.evaluate(() => {
        const found = [];
        const texts = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) {
          if (!/^(SCRIPT|STYLE|OPTION)$/.test(texts.currentNode.parentElement.tagName)) found.push(texts.currentNode.data);
        }
        for (const element of document.querySelectorAll("*")) {
          for (const name of ["title", "aria-label", "placeholder"]) found.push(element.getAttribute(name) || "");
        }
        return found.filter(text => /[ğışİĞŞ]|\b(sayfa|yer imi|dosya|metin|kaynak|anahtar)\b/i.test(text));
      });
      expect(turkish).toEqual([]);
    });
  });
}

test("a chosen language is kept and the system language can be restored", async ({ page }) => {
  await page.goto("");
  await page.locator("#menuButton").click();
  await page.getByRole("combobox", { name: "Dil", exact: true }).click();
  await page.getByRole("option", { name: "Deutsch" }).click();
  await expect(page.locator("#emptyOpenButton")).toContainText(OPEN.de);
  await page.reload();
  await expect(page.locator("#emptyOpenButton")).toContainText(OPEN.de);
  await page.locator("#menuButton").click();
  await page.getByRole("combobox", { name: "Sprache", exact: true }).click();
  await page.getByRole("listbox", { name: "Sprache" }).getByRole("option").first().click();
  await expect(page.locator("#emptyOpenButton")).toContainText(OPEN.tr);
});
