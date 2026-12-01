import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as PropTypes from "prop-types";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ModalPanel, ModalWrapper } from "@/ui/components/modal/Modal";

import { MainContext } from "../contexts/main_context/MainContext";
import type { IComponentContext } from "../types/IComponentContext";
import { ComponentEx } from "./ComponentEx";
import Modal from "./Modal";

const appLayer = document.createElement("div");
const context: IComponentContext = {
  api: { events: {} } as unknown as IComponentContext["api"],
  menuLayer: appLayer,
  getModifiers: () => undefined,
};

let overlays: HTMLElement;

beforeEach(() => {
  // the dialog mounts into the app's overlay host
  overlays = document.createElement("div");
  overlays.id = "overlays";
  document.body.appendChild(overlays);
});

afterEach(() => {
  // This hook runs before testing-library's own cleanup (after-hooks run last-registered
  // first), so unmount the dialog here, while the host it's mounted in is still attached.
  cleanup();
  overlays.remove();
});

// A menu opened inside a dialog goes on the dialog's own menu layer, so it sits above the
// dialog instead of behind it.
describe("Modal", () => {
  it("gives what's inside it the dialog's menu layer and the app's api", () => {
    let seen: IComponentContext;
    class Inside extends ComponentEx<{}, {}> {
      public render() {
        seen = this.context;
        return null;
      }
    }

    render(
      <MainContext.Provider value={context}>
        <Modal show={true} onHide={() => undefined}>
          <Inside />
        </Modal>
      </MainContext.Provider>,
    );

    expect(seen.api).toBe(context.api);
    expect(seen.menuLayer).toBe(document.querySelector(".modal .menu-layer"));
  });

  it("gives the same to a component that reads old-style context", () => {
    let seen: Partial<IComponentContext>;
    class LegacyContextExtension extends React.Component {
      public static contextTypes = { api: PropTypes.object, menuLayer: PropTypes.object };

      public render() {
        seen = this.context;
        return null;
      }
    }

    render(
      <MainContext.Provider value={context}>
        <Modal show={true} onHide={() => undefined}>
          <LegacyContextExtension />
        </Modal>
      </MainContext.Provider>,
    );

    expect(seen.menuLayer).toBe(document.querySelector(".modal .menu-layer"));
  });
});

// A dialog asking for input is drawn by the new modal, so it can open over a legacy one, as
// "Add Group" opens over the plugin group editor. Each traps focus, so they must not fight.
describe("Modal under a new modal", () => {
  const NameModal = () => {
    const inputRef = React.useRef<HTMLInputElement>(null);
    const [name, setName] = React.useState("");

    return (
      <ModalWrapper initialFocusRef={inputRef} isOpen onClose={() => undefined}>
        <ModalPanel title="Add Group">
          <input
            aria-label="Group Name"
            ref={inputRef}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </ModalPanel>
      </ModalWrapper>
    );
  };

  it("keeps focus inside itself while nothing is open over it", () => {
    render(
      <MainContext.Provider value={context}>
        <button>outside</button>
        <Modal show={true} onHide={() => undefined}>
          <button>inside</button>
        </Modal>
      </MainContext.Provider>,
    );

    screen.getByText("outside").focus();

    expect(document.querySelector(".modal").contains(document.activeElement)).toBe(true);
  });

  it("closes on Escape while nothing is open over it", () => {
    const onHide = vi.fn();
    render(
      <MainContext.Provider value={context}>
        <Modal show={true} onHide={onHide}>
          <button>inside</button>
        </Modal>
      </MainContext.Provider>,
    );

    fireEvent.keyDown(screen.getByText("inside"), { key: "Escape", code: "Escape", keyCode: 27 });

    expect(onHide).toHaveBeenCalledTimes(1);
  });

  it("lets the user type into a new modal opened over it", async () => {
    const user = userEvent.setup();
    render(
      <MainContext.Provider value={context}>
        <Modal show={true} onHide={() => undefined}>
          <button>inside</button>
        </Modal>
        <NameModal />
      </MainContext.Provider>,
    );

    const input = await screen.findByLabelText("Group Name");
    await waitFor(() => expect(input).toHaveFocus());
    await user.type(input, "Weapons");

    expect(input).toHaveValue("Weapons");
  });

  it("stays open when Escape is pressed in a new modal opened over it", async () => {
    const onHide = vi.fn();
    const { rerender } = render(
      <MainContext.Provider value={context}>
        <Modal show={true} onHide={onHide}>
          <button>inside</button>
        </Modal>
      </MainContext.Provider>,
    );

    // Opened afterwards, as "Add Group" is opened from the group editor.
    rerender(
      <MainContext.Provider value={context}>
        <Modal show={true} onHide={onHide}>
          <button>inside</button>
        </Modal>
        <NameModal />
      </MainContext.Provider>,
    );

    const input = await screen.findByLabelText("Group Name");
    await waitFor(() => expect(input).toHaveFocus());
    // react-bootstrap reads keyCode, which user-event leaves out, so the key is sent as Chromium
    // sends it.
    fireEvent.keyDown(input, { key: "Escape", code: "Escape", keyCode: 27 });

    expect(onHide).not.toHaveBeenCalled();
  });
});
