import { test, expect } from "@playwright/test";

const button = page => page.locator("#libraryBagSelectButton");
const list = page => page.locator("#libraryBagSelectList");
const options = page => list(page).getByRole("option");

async function addBag(page, name) {
  await page.locator("#createWorkspaceBag").click();
  await page.locator("#askDialogInput").fill(name);
  await page.keyboard.press("Enter");
  await expect(button(page)).toContainText(name);
}

test("the collection list works with the mouse and the keyboard", async ({ page }) => {
  await page.goto("");
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  await page.locator("#menuButton").click();
  await page.locator("#openLibrary").click();
  await addBag(page, "Research");
  await addBag(page, "Taxes");

  await button(page).click();
  await expect(options(page)).toHaveCount(3);
  await expect(options(page).nth(2)).toHaveAttribute("aria-selected", "true");
  await options(page).nth(1).click();
  await expect(list(page)).toBeHidden();
  await expect(button(page)).toContainText("Research");
  await expect(page.locator("#libraryBagSelect")).toHaveValue("2");
  await expect(button(page)).toBeFocused();

  await page.keyboard.press("ArrowDown");
  await expect(list(page)).toBeVisible();
  await page.keyboard.press("End");
  await expect(button(page)).toHaveAttribute("aria-activedescendant", "libraryBagSelectList-2");
  await page.keyboard.press("Escape");
  await expect(list(page)).toBeHidden();
  await expect(button(page)).toContainText("Research");
  await page.keyboard.press("t");
  await page.keyboard.press("Enter");
  await expect(button(page)).toContainText("Taxes");

  await button(page).click();
  await page.locator("#libraryPage h1, #libraryPage h2").first().click();
  await expect(list(page)).toBeHidden();
  await button(page).click();
  await button(page).click();
  await expect(list(page)).toBeHidden();
});

test("the list stays inside a small window, and Escape leaves the dialog and sidebar open", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 420 });
  await page.goto("");
  await expect(page.locator("#emptyOpenButton")).toBeVisible();
  await page.locator("#menuButton").click();
  const sidebar = page.locator("#sidebarBagSelectButton");
  await sidebar.click();
  const box = await page.locator("#sidebarBagSelectList").boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(420);
  expect(box.y + box.height).toBeLessThanOrEqual(420);
  await page.keyboard.press("Escape");
  await expect(page.locator("#sidebarBagSelectList")).toBeHidden();
  await expect(page.locator("#workspaceSidebar")).toHaveClass(/is-open/);

  await page.locator("#openLibrary").click();
  await addBag(page, "Research");
  await button(page).click();
  await options(page).first().click();
  await page.locator(".library-workspace-move:not(:disabled)").first().click();
  await page.locator("#moveWorkspaceBagTargetButton").click();
  await expect(page.locator("#moveWorkspaceBagTargetList")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#moveWorkspaceBagTargetList")).toBeHidden();
  await expect(page.locator("#moveWorkspaceBagDialog")).toBeVisible();
});
