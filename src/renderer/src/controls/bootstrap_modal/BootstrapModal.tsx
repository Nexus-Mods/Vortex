import * as React from "react";
import { Modal } from "react-bootstrap";

import {
  useIsModalOpenOver,
  useOpenedAt,
} from "@/ui/components/modal/use_open_modals/useOpenModals.hook";

// react-bootstrap's Modal pulls focus back into itself whenever it leaves, and closes on Escape,
// unless another react-bootstrap Modal is on top. A new modal opened over it isn't one of those, so
// the two would take focus from each other, leaving nothing in the new one to type in, and Escape
// there would close this one behind it. While a new modal is open over it, this one leaves both to
// it.
//
// The other way round, a new modal underneath closes on any Escape that reaches the window, so this
// one marks the Escape it closes on as handled, which the new modal skips.
export const BootstrapModal = (props: React.ComponentProps<typeof Modal>) => {
  const { onEscapeKeyDown, onHide } = props;
  const openedAt = useOpenedAt(props.show === true);
  const isModalOpenOver = useIsModalOpenOver(openedAt);

  // react-overlays calls onHide straight after onEscapeKeyDown, without the event.
  const isRepeatedEscape = React.useRef(false);

  // The typings call the argument a node, but react-overlays passes the keydown event.
  const handleEscapeKeyDown = (event: KeyboardEvent) => {
    event.preventDefault();
    // Holding Escape in a new modal over this one closes it on the first keydown, after which
    // this one takes Escape again. The auto-repeats that follow must not close this one too.
    isRepeatedEscape.current = event.repeat;
    if (!event.repeat) {
      onEscapeKeyDown?.(event as unknown as HTMLElement);
    }
  };

  const handleHide = () => {
    if (isRepeatedEscape.current) {
      isRepeatedEscape.current = false;
      return;
    }

    onHide();
  };

  return (
    <Modal
      {...props}
      enforceFocus={props.enforceFocus !== false && !isModalOpenOver}
      keyboard={props.keyboard !== false && !isModalOpenOver}
      onEscapeKeyDown={handleEscapeKeyDown as unknown as (node: HTMLElement) => void}
      onHide={handleHide}
    />
  );
};
