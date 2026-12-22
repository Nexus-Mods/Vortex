import type { Locator, Page } from "@playwright/test";

export class DashboardPage {
  readonly page: Page;
  readonly whatsNew: Locator;
  readonly latestNews: Locator;
  readonly customiseButton: Locator;
  readonly doneButton: Locator;
  readonly getStartedSection: Locator;
  readonly introductionVideo: Locator;
  readonly videoPopover: Locator;
  readonly videoCloseButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.whatsNew = page.getByText("What's New").first();
    this.latestNews = page.getByText("Latest News").first();
    // Edit-bar toggle, labelled "Customize your dashboard"; in edit mode it is
    // replaced by a "Done" button.
    this.customiseButton = page.getByRole("button", { name: /customi[sz]e your dashboard/i });
    this.doneButton = page.locator(".dashboard-editbar").getByRole("button", {
      name: "Done",
      exact: true,
    });
    this.getStartedSection = page.locator(".dashlet-onboarding");
    // "Introduction Video" item of the "Let's get you set up" to-do dashlet; it
    // toggles the documentation extension's tutorial popover.
    this.introductionVideo = page
      .locator(".dashlet-todo .todo")
      .filter({ hasText: "Introduction Video" });
    this.videoPopover = page.locator(".tutorial-popover");
    this.videoCloseButton = this.videoPopover.getByRole("button", { name: "Dismiss" });
  }
}
