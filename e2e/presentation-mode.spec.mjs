import { test, expect } from "@playwright/test";
import { PDFDocument, rgb } from "pdf-lib";

async function openSlides(page, { fallback = false } = {}) {
  if (fallback) await page.addInitScript(() => {
    Element.prototype.requestFullscreen = function () { return Promise.reject(new Error("Fullscreen denied")); };
  });
  const pdf = await PDFDocument.create();
  for (let i = 1; i <= 3; i++) {
    const slide = pdf.addPage([960, 540]);
    slide.drawRectangle({ x: 0, y: 0, width: 960, height: 540, color: rgb(i / 5, 0.3, 0.6) });
    slide.drawText("SLIDE " + i, { x: 80, y: 380, size: 42, color: rgb(1, 1, 1) });
  }
  await page.goto("");
  await expect(page.locator("#presentationButton")).toBeDisabled();
  const chooserPromise = page.waitForEvent("filechooser");
  await page.locator("#emptyOpenButton").click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name: "slides.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await expect(page.locator("#replaceDialog")).toBeVisible();
  await page.locator("#confirmReplace").click();
  await expect(page.locator("#presentationButton")).toBeEnabled();
  await expect(page.locator("#pageTotal")).toHaveText("3");
}

async function expectSlide(page, number) {
  const stage = page.locator("#presentationStage");
  await expect(stage.locator("canvas")).toHaveCount(1);
  await expect(stage.locator("canvas")).toHaveAttribute("aria-label", "Slayt " + number + " / 3");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  // A viewport resize re-renders through ResizeObserver + requestAnimationFrame.
  // Until that frame runs, the previous slide canvas is still attached with the
  // same label and aria-busy="false", so measure until the settled layout holds.
  await expect(async () => {
    const dimensions = await stage.evaluate(el => {
      const canvas = el.querySelector("canvas");
      const r = canvas.getBoundingClientRect(), s = el.getBoundingClientRect();
      return { width: r.width, height: r.height, stageWidth: s.width, stageHeight: s.height,
        label: canvas.getAttribute("aria-label"), busy: el.getAttribute("aria-busy"),
        inside: r.left >= s.left - 1 && r.right <= s.right + 1 && r.top >= s.top - 1 && r.bottom <= s.bottom + 1 };
    });
    expect(dimensions.label).toBe("Slayt " + number + " / 3");
    expect(dimensions.busy).toBe("false");
    expect(dimensions.inside).toBe(true);
    expect(Math.abs(dimensions.width / dimensions.height - 16 / 9)).toBeLessThan(0.01);
    expect(Math.min(Math.abs(dimensions.width - dimensions.stageWidth),
      Math.abs(dimensions.height - dimensions.stageHeight))).toBeLessThan(2);
  }).toPass({ timeout: 10_000 });
}

test("confirmation, landscape containment, navigation and exit preserve reader view", async ({ page }) => {
  await openSlides(page);
  await page.locator("#pageInput").fill("2");
  await page.locator("#pageInput").press("Enter");
  await expect(page.locator("#pageInput")).toHaveValue("2");
  const fit = await page.locator("#fitMenuButton").getAttribute("title");
  const flow = await page.locator("#directionButton").getAttribute("title");
  const thumb = await page.locator("#thumbsToggle").getAttribute("title");
  await page.locator("#presentationButton").click();
  await expect(page.locator("#presentationConfirm")).toBeVisible();
  await page.locator("#cancelPresentation").click();
  await expect(page.locator("#presentationMode")).toBeHidden();

  await page.locator("#presentationButton").click();
  await page.locator("#confirmPresentation").click();
  await expect(page.locator("#presentationMode")).toBeVisible();
  await expect(page.locator("#app")).toHaveAttribute("inert", "");
  await expectSlide(page, 2);
  await page.keyboard.press("ArrowRight");
  await expectSlide(page, 3);
  await page.keyboard.press("ArrowDown");
  await expectSlide(page, 3);
  await page.keyboard.press("ArrowLeft");
  await expectSlide(page, 2);
  await page.keyboard.press("ArrowUp");
  await expectSlide(page, 1);
  await page.keyboard.press("ArrowUp");
  await expectSlide(page, 1);
  await page.keyboard.press("ArrowRight");
  await expectSlide(page, 2);
  await page.locator("#exitPresentation").click();
  await expect(page.locator("#presentationMode")).toBeHidden();
  await expect(page.locator("#app")).not.toHaveAttribute("inert", "");
  await expect(page.locator("#pageInput")).toHaveValue("2");
  await expect(page.locator("#fitMenuButton")).toHaveAttribute("title", fit);
  await expect(page.locator("#directionButton")).toHaveAttribute("title", flow);
  await expect(page.locator("#thumbsToggle")).toHaveAttribute("title", thumb);
});

test("fullscreen denial falls back to viewport overlay and Escape restores last slide", async ({ page }) => {
  await openSlides(page, { fallback: true });
  await page.locator("#presentationButton").click();
  await page.locator("#confirmPresentation").click();
  await expectSlide(page, 1);
  await page.keyboard.press("PageDown");
  await expectSlide(page, 2);
  await page.keyboard.press("End");
  await expectSlide(page, 3);
  await page.setViewportSize({ width: 1024, height: 600 });
  await expectSlide(page, 3);
  await page.keyboard.press("Escape");
  await expect(page.locator("#presentationMode")).toBeHidden();
  await expect(page.locator("#pageInput")).toHaveValue("3");
  await expect.poll(async () => page.evaluate(async () => {
    const { readWorkspaceData } = await import("/pdf/src/workspace-data.js");
    return (await readWorkspaceData()).state.items[0].lastPage;
  })).toBe(3);
});
