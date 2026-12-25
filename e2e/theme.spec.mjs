import { test, expect } from "@playwright/test";
import { createPdfFixture } from "../tests/helpers/pdf-fixtures.mjs";

const theme = page => page.evaluate(() => document.documentElement.dataset.theme);
const background = (page, selector) => page.locator(selector).first()
  .evaluate(element => getComputedStyle(element).backgroundColor);
const choose = async (page, name) => {
  await page.locator("#menuButton").click();
  await page.getByRole("radio", { name, exact: true }).check();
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
  await expect(page.locator('#themeChoice input[value="dark"]')).toBeChecked();

  await choose(page, "Sistem");
  expect(await theme(page)).toBe("light");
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
