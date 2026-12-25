import { test, expect } from "@playwright/test";

test("opening the library with the keyboard moves the focus to its title without a frame", async ({ page }) => {
  await page.goto("");
  await page.locator("#menuButton").click();
  await page.locator("#openLibrary").focus();
  await page.keyboard.press("Enter");
  const title = page.locator("#libraryTitle");
  await expect(title).toBeFocused();
  expect(await title.evaluate(element => element.matches(":focus-visible"))).toBe(true);
  await expect(title).toHaveCSS("outline-style", "none");
});
