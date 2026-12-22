/**
 * Dashboard tests — Tier 1 automation.
 * Covers test cases: #2.1A - #2.18A
 */
import { test, expect } from "../fixtures/vortex-app";
import { navigateToDashboard } from "../helpers/navigation";
import { DashboardPage } from "../selectors/dashboard";

// A session starts on the Games page; every test here opens the Dashboard first.
test.beforeEach(async ({ vortexWindow }) => {
  await navigateToDashboard(vortexWindow);
});

test.describe("Dashboard", () => {
  test('"Lets get you setup" area is visible on fresh dashboard', async ({ vortexWindow }) => {
    const dashboard = new DashboardPage(vortexWindow);

    await test.step("Verify the setup to-do list shows its steps", async () => {
      await expect(dashboard.setupTodo).toBeVisible();
      await expect(dashboard.setupTodo.locator(".todo").first()).toBeVisible();
    });
  });

  test('"What\'s New" section renders @smoke', async ({ vortexWindow }) => {
    const dashboard = new DashboardPage(vortexWindow);

    await test.step("Verify What's New is visible", async () => {
      await expect(dashboard.whatsNew).toBeVisible();
    });
  });

  test('"Latest News" section renders', async ({ vortexWindow }) => {
    const dashboard = new DashboardPage(vortexWindow);

    await test.step("Verify Latest News is visible", async () => {
      await expect(dashboard.latestNews).toBeVisible();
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
