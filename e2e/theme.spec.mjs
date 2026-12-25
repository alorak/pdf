import { test, expect } from "@playwright/test";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";

const theme = page => page.evaluate(() => document.documentElement.dataset.theme);
const background = (page, selector) => page.locator(selector).first()
  .evaluate(element => getComputedStyle(element).backgroundColor);
const choose = async (page, name) => {
  await page.locator("#menuButton").click();
  await page.locator("#themeChoiceButton").click();
  await page.getByRole("option", { name, exact: true }).click();
  await page.locator("#closeSidebar").click();
};

test("the theme follows the system until one is chosen, and the choice is kept", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("");
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  expect(await theme(page)).toBe("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => theme(page)).toBe("light");

  await choose(page, "Koyu");
  expect(await theme(page)).toBe("dark");
  await page.reload();
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  expect(await theme(page)).toBe("dark");
  await expect(page.locator("#themeChoiceButton")).toHaveText("Koyu");

  await choose(page, "Sistem teması");
  expect(await theme(page)).toBe("light");
});

test("language and theme share a row and their texts fit in every language", async ({ page }) => {
  await page.goto("");
  for (const language of ["system", "tr", "en", "de", "es", "fr", "it"]) {
    await page.evaluate(value => window.pdfLanguage.set(value), language);
    await page.evaluate(() => localStorage.setItem("pdf-viewer-theme", "light"));
    await page.reload();
    await page.locator("#menuButton").click();
    const [first, second] = [await page.locator("#languageChoiceButton").boundingBox(), await page.locator("#themeChoiceButton").boundingBox()];
    expect(second.y).toBe(first.y);
    expect(second.x).toBeGreaterThan(first.x + first.width);
    const cut = await page.evaluate(() => {
      // The longest texts are the system choices.
      for (const id of ["languageChoice", "themeChoice"]) {
        const text = document.querySelector(`#${id}Button .select-text`);
        text.textContent = document.querySelector(`#${id} option[value="system"]`).textContent;
        if (text.scrollWidth > text.clientWidth) return `${text.textContent}: ${text.scrollWidth} > ${text.clientWidth}`;
      }
      return "";
    });
    expect(cut, language).toBe("");
  }
});

test("dark theme leaves the PDF page white and the file size is real", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("");
  const buffer = Buffer.from(createPdfFixture(2, { prefix: "THEME" }));
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#emptyOpenButton").click();
  await (await chooser).setFiles({ name: "theme.pdf", mimeType: "application/pdf", buffer });
  await page.locator("#confirmReplace").click();
  await expect(page.locator("#pageTotal")).toHaveText("2");
  expect(await background(page, ".topbar")).toBe("rgb(26, 32, 44)");
  expect(await background(page, ".page-surface")).toBe("rgb(255, 255, 255)");

  await page.locator("#pdfInfoButton").click();
  await expect(page.locator("#pdfInfoDetails")).toContainText(`(${new Intl.NumberFormat("tr-TR").format(buffer.length)} bayt)`);
});
