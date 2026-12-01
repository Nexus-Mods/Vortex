import * as React from "react";
import { Modal } from "react-bootstrap";

import { useIsNewModalOpen } from "@/ui/components/modal/use_open_modals/useOpenModals.hook";

// react-bootstrap's Modal pulls focus back into itself whenever it leaves, and closes on Escape,
// unless another react-bootstrap Modal is on top. A new modal on top isn't one of those, so the two
// would take focus from each other, leaving nothing in the new one to type in, and Escape there
// would close this one behind it. While a new modal is open, this one leaves both to it.
export const BootstrapModal = (props: React.ComponentProps<typeof Modal>) => {
  const isNewModalOpen = useIsNewModalOpen();

  return (
    <Modal
      {...props}
      enforceFocus={props.enforceFocus !== false && !isNewModalOpen}
      keyboard={props.keyboard !== false && !isNewModalOpen}
    />
  );
};
