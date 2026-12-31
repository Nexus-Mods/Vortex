import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { browseModsTracking } from "@/test-utils/browseModsTracking";

import { ModSearchBox } from "./ModSearchBox";

type ISearch = React.ComponentProps<typeof ModSearchBox>["search"];

/** The search, searching for this text in this view. */
const searching = (searchText: string, viewId = "trending"): ISearch => ({
  searchText,
  viewId,
  trackedView: "trending",
  setSearchText: vi.fn(),
});

/** The box, opened and closed by its caller as the toolbar does. */
const Harness = ({ search }: { search: ISearch }) => {
  const [isOpen, setIsOpen] = useState(false);

  return <ModSearchBox isOpen={isOpen} search={search} onOpenChange={setIsOpen} />;
};

/** Renders the box over the search, with a tracker whose events it returns by name. */
const renderBox = (search: ISearch) => {
  const tracking = browseModsTracking();
  const view = render(<Harness search={search} />, { wrapper: tracking.wrapper });

  return {
    rerender: (next: ISearch) => view.rerender(<Harness search={next} />),
    propertiesOf: (eventName: string) =>
      tracking.tracked(eventName).map(({ properties }) => properties),
  };
};

const box = () => screen.getByRole("textbox", { name: "Search mods..." });

/** Opens the box from its button, as it starts closed while nothing's searched for. */
const openBox = async () => {
  await userEvent.click(screen.getByTestId("mod-search"));
};

describe("ModSearchBox", () => {
  it("starts as a button while nothing's searched for, opening the box focused", async () => {
    renderBox(searching(""));
    expect(screen.queryByRole("textbox")).toBeNull();

    await openBox();

    expect(box()).toHaveFocus();
  });

  it("searches on Enter, counting how long the search is", async () => {
    const search = searching("");
    const { propertiesOf } = renderBox(search);
    await openBox();

    await userEvent.type(box(), "skyui{Enter}");

    expect(search.setSearchText).toHaveBeenCalledWith("skyui");
    expect(propertiesOf("browse_mods_search_submitted")).toEqual([
      { view: "trending", query_length: 5 },
    ]);
  });

  it("says a search is too short on Enter, without searching, until the text changes", async () => {
    const search = searching("");
    const { propertiesOf } = renderBox(search);
    await openBox();

    await userEvent.type(box(), "a{Enter}");

    expect(search.setSearchText).not.toHaveBeenCalled();
    expect(propertiesOf("browse_mods_search_submitted")).toEqual([]);
    expect(box()).toHaveAttribute("aria-invalid", "true");

    await userEvent.type(box(), "b");

    expect(box()).not.toHaveAttribute("aria-invalid", "true");
  });

  it("closes and drops the edit on blur with a term too short", async () => {
    const search = searching("chest");
    renderBox(search);
    await openBox();
    await userEvent.clear(box());
    await userEvent.type(box(), "a");

    await userEvent.tab();
    await userEvent.tab();

    expect(screen.queryByRole("textbox")).toBeNull();
    expect(search.setSearchText).toHaveBeenCalledTimes(1);
    await openBox();
    expect(box()).toHaveValue("chest");
  });

  it("searches and closes on blur with a term long enough, counting it", async () => {
    const search = searching("");
    const { propertiesOf } = renderBox(search);
    await openBox();
    await userEvent.type(box(), "skyui");

    await userEvent.tab();
    await userEvent.tab();

    expect(search.setSearchText).toHaveBeenCalledWith("skyui");
    expect(propertiesOf("browse_mods_search_submitted")).toEqual([
      { view: "trending", query_length: 5 },
    ]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("stays open with the hint on Enter with a term too short", async () => {
    renderBox(searching(""));
    await openBox();

    await userEvent.type(box(), "a{Enter}");

    expect(box()).toHaveAttribute("aria-invalid", "true");
  });

  it("clears the search on Enter with only spaces, counting it", async () => {
    const search = searching("chest");
    const { propertiesOf } = renderBox(search);
    await openBox();

    await userEvent.type(box(), "   {Enter}", { initialSelectionStart: 0, initialSelectionEnd: 5 });

    expect(search.setSearchText).toHaveBeenCalledWith("");
    expect(propertiesOf("browse_mods_search_cleared")).toEqual([
      { view: "trending", source: "box" },
    ]);
  });

  it("neither searches nor counts Enter on what's already searched for", async () => {
    const search = searching("chest");
    const { propertiesOf } = renderBox(search);
    await openBox();

    await userEvent.type(box(), " {Enter}");

    expect(search.setSearchText).not.toHaveBeenCalled();
    expect(propertiesOf("browse_mods_search_submitted")).toEqual([]);
  });

  it("clears the search at once when the box is emptied, counting it", async () => {
    const search = searching("skyui");
    const { propertiesOf } = renderBox(search);
    await openBox();

    await userEvent.clear(box());

    expect(search.setSearchText).toHaveBeenCalledWith("");
    expect(propertiesOf("browse_mods_search_cleared")).toEqual([
      { view: "trending", source: "box" },
    ]);
  });

  it("counts no clearing when there was no search to clear", async () => {
    const search = searching("");
    const { propertiesOf } = renderBox(search);
    await openBox();

    await userEvent.type(box(), "a{Backspace}");

    expect(search.setSearchText).not.toHaveBeenCalled();
    expect(propertiesOf("browse_mods_search_cleared")).toEqual([]);
  });

  it("follows the text searched for when it changes from outside the box", async () => {
    const { rerender } = renderBox(searching("skyui"));

    rerender(searching(""));
    await openBox();

    expect(box()).toHaveValue("");
  });

  it("drops an edit not yet searched for when another view opens", async () => {
    const { rerender } = renderBox(searching("chest"));
    await openBox();
    await userEvent.type(box(), " xyz");

    rerender(searching("chest", "new"));

    expect(box()).toHaveValue("chest");
  });

  it("closes once a search runs on Enter", async () => {
    renderBox(searching(""));
    await openBox();

    await userEvent.type(box(), "skyui{Enter}");

    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("takes no more than the API searches for", async () => {
    renderBox(searching(""));
    await openBox();

    expect(box()).toHaveAttribute("maxlength", "100");
  });
});
