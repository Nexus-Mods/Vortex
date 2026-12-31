import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import React, {
  type KeyboardEvent,
  type MouseEvent,
  type PropsWithChildren,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";

import { Icon } from "@/ui/components/icon/Icon";
import { useTrackOpenModal } from "@/ui/components/modal/use_open_modals/useOpenModals.hook";
import { joinClasses } from "@/ui/utils/joinClasses";

type IModalSize = "sm" | "md" | "lg" | "xl";

type IModalProps = PropsWithChildren<{
  className?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  isOpen: boolean;
  size?: IModalSize;
  // Without it, Escape and clicks outside leave the modal open: only its own buttons answer it.
  onClose?: () => void;
}>;

const ignoreClose = () => undefined;

// Headless UI blurs the focused element on Escape before it calls onClose, so a modal that ignores
// Escape would still lose its focus. It skips an Escape already marked as handled.
// React bubbles keys up from portaled children too, so only mark Escapes from inside this dialog:
// a modal opened within it renders elsewhere in the DOM and still closes on its own Escape.
const keepFocusOnEscape = (event: KeyboardEvent<HTMLElement>) => {
  if (event.key === "Escape" && event.currentTarget.contains(event.target as Node)) {
    event.preventDefault();
  }
};

export const ModalWrapper = ({
  children,
  className,
  initialFocusRef,
  isOpen = false,
  size,
  onClose,
}: IModalProps) => {
  // Legacy modals underneath read this to leave focus and Escape to this one while it's open.
  useTrackOpenModal(isOpen);

  return (
    <Dialog
      className={joinClasses([`nxm-modal nxm-modal-${size}`, className])}
      initialFocus={initialFocusRef}
      open={isOpen}
      onClose={onClose ?? ignoreClose}
      onKeyDown={onClose === undefined ? keepFocusOnEscape : undefined}
    >
      <DialogBackdrop className="nxm-modal-overlay" />

      {children}
    </Dialog>
  );
};

// Runs before DialogPanel's own onClick stops the click, so react-bootstrap's rootClose still sees
// it. That order is Headless UI's, not ours to rely on: the popover cases in Modal.test guard it.
const letClickReachDocument = (event: MouseEvent<HTMLDivElement>) => {
  const nativeEvent = event.nativeEvent;
  nativeEvent.stopPropagation = () => {
    Reflect.deleteProperty(nativeEvent, "stopPropagation");
  };
};

type IModalPanelProps = {
  className?: string;
  // For a panel with legacy rootClose popovers inside. Off by default, as the click then also
  // closes a rootClose popover the modal was opened from.
  passClicksToDocument?: boolean;
  showCloseButton?: boolean;
  title?: string;
  onClose?: () => void;
};

export const ModalPanel = ({
  className,
  children,
  passClicksToDocument = false,
  showCloseButton = true,
  title,
  onClose,
}: PropsWithChildren<IModalPanelProps>) => {
  const { t } = useTranslation();

  return (
    <DialogPanel
      className={joinClasses(["nxm-modal-panel", className])}
      onClick={passClicksToDocument ? letClickReachDocument : undefined}
    >
      {!!title && (
        <DialogTitle
          as="div"
          className={joinClasses(["nxm-modal-title"], {
            "mr-7": showCloseButton,
          })}
        >
          {title}
        </DialogTitle>
      )}

      {showCloseButton && (
        <button aria-label={t("Close")} className="nxm-modal-close" onClick={onClose}>
          <Icon name="close" />
        </button>
      )}

      {children}
    </DialogPanel>
  );
};

export const Modal = ({
  children,
  showCloseButton,
  title,
  onClose,
  ...props
}: IModalProps & IModalPanelProps & { onClose: () => void }) => (
  <ModalWrapper {...props} onClose={onClose}>
    <ModalPanel showCloseButton={showCloseButton} title={title} onClose={onClose}>
      {children}
    </ModalPanel>
  </ModalWrapper>
);
