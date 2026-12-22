import type { Locator, Page } from "@playwright/test";

export class DashboardPage {
  readonly page: Page;
  readonly whatsNew: Locator;
  readonly latestNews: Locator;
  readonly setupTodo: Locator;
  readonly customiseButton: Locator;
  readonly doneButton: Locator;
  readonly getStartedSection: Locator;
  readonly introductionVideo: Locator;
  readonly videoPopover: Locator;
  readonly videoCloseButton: Locator;

  constructor(page: Page) {
    this.page = page;
    // Dashlets are found by their title: "Latest Mods" shares the News dashlet's class.
    const dashlet = (className: string, title: string): Locator =>
      page
        .locator(`.dashlet.${className}`)
        .filter({ has: page.locator(".dashlet-title", { hasText: title }) });
    this.whatsNew = dashlet("dashlet-changelog", "What's New");
    this.latestNews = dashlet("dashlet-news", "Latest News");
    this.setupTodo = dashlet("dashlet-todo", "Let's get you set up");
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
