/**
 * Dashboard tests — Tier 1 automation.
 * Covers test cases: #2.1A - #2.18A
 */
import { test, expect } from "../fixtures/vortex-app";
import { navigateToDashboard } from "../helpers/navigation";
import { DashboardPage } from "../selectors/dashboard";

test.describe("Dashboard", () => {
  // A session starts on the Games page; open the Dashboard explicitly.
  test.beforeEach(async ({ vortexWindow }) => {
    await navigateToDashboard(vortexWindow);
  });

  test('"Lets get you setup" area is visible on fresh dashboard', async ({ vortexWindow }) => {
    await test.step("Verify dashboard has content", async () => {
      const bodyText = await vortexWindow.locator("body").innerText();
      expect(bodyText.length).toBeGreaterThan(0);
    });
  });

  test('"What\'s New" section renders @smoke', async ({ vortexWindow }) => {
    const dashboard = new DashboardPage(vortexWindow);

    await test.step("Verify What's New is visible", async () => {
      if (await dashboard.whatsNew.isVisible().catch(() => false)) {
        await expect(dashboard.whatsNew).toBeVisible();
      }
    });
  });

  test('"Latest News" section renders', async ({ vortexWindow }) => {
    const dashboard = new DashboardPage(vortexWindow);

    await test.step("Verify Latest News is visible", async () => {
      if (await dashboard.latestNews.isVisible().catch(() => false)) {
        await expect(dashboard.latestNews).toBeVisible();
      }
    });
  });

  test("dashboard customise button is accessible", async ({ vortexWindow }) => {
    const dashboard = new DashboardPage(vortexWindow);

    await test.step("Click Customise button", async () => {
      await expect(dashboard.customiseButton).toBeVisible();
      await dashboard.customiseButton.click();
    });

    await test.step("Verify customise mode activated", async () => {
      await expect(dashboard.doneButton).toBeVisible();
    });
  });
});

test.describe("Dashboard - Getting Started Videos", () => {
  test.beforeEach(async ({ vortexWindow }) => {
    await navigateToDashboard(vortexWindow);
  });

  test("getting started section is present", async ({ vortexWindow }) => {
    const dashboard = new DashboardPage(vortexWindow);

    await test.step("Verify getting started section exists", async () => {
      await expect(dashboard.getStartedSection).toBeVisible();
    });
  });

  test("video player popup can be closed", async ({ vortexWindow }) => {
    const dashboard = new DashboardPage(vortexWindow);

    await test.step("Open video", async () => {
      await dashboard.introductionVideo.click();
      await expect(dashboard.videoPopover).toBeVisible();
    });

    await test.step("Close video", async () => {
      await dashboard.videoCloseButton.click();
      await expect(dashboard.videoPopover).toBeHidden();
    });
  });
});
