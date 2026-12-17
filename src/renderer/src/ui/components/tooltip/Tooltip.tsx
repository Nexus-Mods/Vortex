import {
  arrow,
  autoUpdate,
  flip,
  FloatingArrow,
  FloatingPortal,
  limitShift,
  offset,
  type OpenChangeReason,
  type Placement,
  safePolygon,
  shift,
  size,
  useDelayGroup,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useMergeRefs,
  useRole,
  useTransitionStyles,
} from "@floating-ui/react";
import React, {
  cloneElement,
  type CSSProperties,
  isValidElement,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  OVERLAY_ARROW_HEIGHT,
  OVERLAY_ARROW_STROKE_WIDTH,
  OVERLAY_ARROW_WIDTH,
} from "@/ui/components/overlay_arrow/OverlayArrow";
import { joinClasses } from "@/ui/utils/joinClasses";
import type { XOr } from "@/ui/utils/types";

/** Portalling here is what lets tooltips escape `overflow: hidden` ancestors. */
const OVERLAY_HOST_ID = "overlays";

const TRIGGER_GAP = 8;
/** Gap kept between the tooltip and the window edges. */
const COLLISION_PADDING = 8;
/** Floor for the reported height, so a cramped corner scrolls rather than collapses. */
const MIN_AVAILABLE_HEIGHT = 96;
/** Keeps the arrow off the tooltip's rounded corners. */
const ARROW_PADDING = 8;
const TRANSITION_MS = 30;

export type ITooltipPlacement = Placement;

/** Whether a tooltip is up, which the next Escape closes wherever focus is. */
export const hasOpenTooltip = (doc: Document) =>
  doc.querySelector(`#${OVERLAY_HOST_ID} [role="tooltip"]`) !== null;

export type ITooltipDelay = number | { close?: number; open?: number };

interface ITooltipBaseProps {
  /**
   * What it points at, if not its whole trigger: an element inside it, such as the one whose
   * title it shows. Hover and focus still open it from the trigger. `null` for the trigger.
   */
  anchor?: Element | null;
  /** The trigger. Must forward a ref to a DOM node — wrap bare text in a `span`. */
  children: ReactElement;
  /** Classes for the tooltip's box, such as one that restyles it. */
  className?: string;
  /**
   * Closes when the trigger is pressed, so it never covers a menu the trigger opens.
   * Turn off for a trigger whose press changes what the tooltip describes.
   */
  closeOnPress?: boolean;
  /** Hover delays in ms. A single number sets both open and close. */
  delay?: ITooltipDelay;
  /** Renders the trigger untouched, with no tooltip attached. */
  disabled?: boolean;
  /** Lets the pointer travel into the tooltip and use its content. */
  interactive?: boolean;
  /** Controlled open state. Omit to let hover and focus own it. */
  open?: boolean;
  /**
   * For a tooltip that shows itself rather than answering a hover: a press anywhere, or a
   * neighbour in the same delay group opening, leaves it up. Escape still closes it.
   */
  persistent?: boolean;
  /** Preferred side. Flips and slides automatically when it would overflow. */
  placement?: ITooltipPlacement;
  /** Classes for the positioned layer, which owns the stacking, e.g. a lower z-index. */
  positionerClassName?: string;
  /** Whether it has a beak pointing at its trigger. Default true. */
  showArrow?: boolean;
  /** Inline styles for the tooltip's box, such as a custom property its class reads. */
  style?: CSSProperties;
  /** Every open and close, with Floating UI's reason for it. */
  onOpenChange?: (open: boolean, reason?: OpenChangeReason) => void;
}

export type ITooltipProps = ITooltipBaseProps &
  XOr<{ content: string }, { customContent: ReactNode }>;

/**
 * Collision-aware tooltip: flips, slides and clamps against the window, and
 * renders into the overlay host so nothing clips it.
 */
export const Tooltip = ({
  anchor,
  children,
  className,
  closeOnPress = true,
  content,
  customContent,
  delay = { close: 50, open: 250 },
  disabled = false,
  interactive = false,
  open: controlledOpen,
  persistent = false,
  placement = "top",
  positionerClassName,
  showArrow = true,
  style,
  onOpenChange,
}: ITooltipProps) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;

  const setOpen = (next: boolean, reason?: OpenChangeReason) => {
    setUncontrolledOpen(next);
    onOpenChange?.(next, reason);
  };

  // Disabling unregisters the trigger as Floating UI's reference, so a tooltip left open
  // across it would come back unplaced — in the window's corner — once re-enabled.
  const [wasDisabled, setWasDisabled] = useState(disabled);

  if (disabled !== wasDisabled) {
    setWasDisabled(disabled);

    if (disabled) {
      setUncontrolledOpen(false);
    }
  }

  // Until it first opens or its trigger is pressed, see useHover's `move` below.
  const [opensOnMove, setOpensOnMove] = useState(!open);

  if (open && opensOnMove) {
    setOpensOnMove(false);
  }

  const arrowRef = useRef<SVGSVGElement>(null);
  const referenceRef = useRef<HTMLElement | null>(null);

  const focusCheckRef = useRef<number | null>(null);

  const cancelFocusCheck = () => {
    if (focusCheckRef.current !== null) {
      cancelAnimationFrame(focusCheckRef.current);
      focusCheckRef.current = null;
    }
  };

  useEffect(() => cancelFocusCheck, []);

  // Guarded despite the types, so an absent or empty body gives a bare trigger.
  const body = customContent ?? content;
  const canOpen = !disabled && Boolean(body);

  // A check left pending across this would open it anyway, and unplaced, as wasDisabled says.
  useLayoutEffect(() => {
    if (!canOpen) {
      cancelFocusCheck();
    }
  }, [canOpen]);

  // Headless UI refocuses its own trigger when its panel closes and the browser calls that
  // :focus-visible, so only its data-focus — React Aria's modality tracking — means keyboard.
  // It's set by a render after the focus event, hence the wait of a frame before reading it.
  const handleOpenChange = (next: boolean, _event?: Event, reason?: OpenChangeReason) => {
    cancelFocusCheck();

    const element = referenceRef.current;

    if (next && reason === "focus" && element?.hasAttribute("data-headlessui-state") === true) {
      focusCheckRef.current = requestAnimationFrame(() => {
        focusCheckRef.current = null;

        if (element.hasAttribute("data-focus") && element.ownerDocument.activeElement === element) {
          setOpen(true, reason);
        }
      });

      return;
    }

    setOpen(next, reason);
  };

  const { context, floatingStyles, refs } = useFloating({
    middleware: [
      offset(showArrow ? TRIGGER_GAP + OVERLAY_ARROW_HEIGHT : TRIGGER_GAP),
      // Swap sides rather than overflow. crossAxis off so shift handles the other axis,
      // or a trigger near an edge flips to an unasked-for side when a nudge would do.
      flip({ crossAxis: false, fallbackAxisSideDirection: "start", padding: COLLISION_PADDING }),
      // Slide along the edge; limitShift stops it detaching from the trigger.
      shift({ limiter: limitShift(), padding: COLLISION_PADDING }),
      size({
        // Annotated because pnpm keeps @floating-ui/dom out of reach here, so the
        // re-exported middleware options widen to `any`.
        apply({
          availableHeight,
          availableWidth,
          elements,
        }: {
          availableHeight: number;
          availableWidth: number;
          elements: { floating: HTMLElement };
        }) {
          // Hard limits only. The design cap is `max-width` on .nxm-tooltip
          // inside this element, so the narrower of the two wins on its own.
          Object.assign(elements.floating.style, {
            maxHeight: `${Math.max(availableHeight, MIN_AVAILABLE_HEIGHT)}px`,
            maxWidth: `${availableWidth}px`,
          });
        },
        padding: COLLISION_PADDING,
      }),
      showArrow ? arrow({ element: arrowRef, padding: ARROW_PADDING }) : null,
    ],
    open,
    placement,
    onOpenChange: handleOpenChange,
    whileElementsMounted: autoUpdate,
  });

  // Only where it's placed moves to the anchor; the trigger keeps the hover and focus. A null
  // anchor goes back to the trigger, as null alone would leave nothing to place it by.
  useLayoutEffect(() => {
    if (anchor !== undefined) {
      refs.setPositionReference(anchor ?? referenceRef.current);
    }
  }, [anchor, refs]);

  // Inside a TooltipDelayGroup the group owns the timing once something is open,
  // so moving along a row swaps instantly. Standalone, currentId stays null.
  // A persistent tooltip leaves the group, which closes whichever member is not current.
  const groupContext = useDelayGroup(context, { enabled: !disabled && !persistent });
  const hoverDelay = groupContext.currentId === null ? delay : groupContext.delay;

  const { isMounted, styles: transitionStyles } = useTransitionStyles(context, {
    duration: groupContext.isInstantPhase
      ? { close: groupContext.currentId === context.floatingId ? TRANSITION_MS : 0, open: 0 }
      : TRANSITION_MS,
    initial: { opacity: 0, transform: "scale(0.90)" },
  });

  // A disabled tooltip that still listened would claim the delay group and close the real one.
  const interactions = useInteractions([
    useHover(context, {
      delay: hoverDelay,
      enabled: !disabled,
      handleClose: interactive ? safePolygon({ blockPointerEvents: false }) : null,
      // A move opens it too at first, for a trigger mounted under a resting pointer, which sees
      // no enter. Then enter only, or a nudge reopens what Escape or a press just closed.
      move: opensOnMove,
    }),
    useFocus(context, { enabled: !disabled }),
    // Escape stays either way: a tooltip with no way to dismiss it is a trap.
    useDismiss(context, { enabled: !disabled, outsidePress: !persistent }),
    useRole(context, { role: "tooltip" }),
  ]);

  // `ref` isn't on ReactElement until React 19, and isValidElement leaves `props` as
  // any, so pin both once here. Merging refs keeps any the caller set on the trigger.
  const trigger = children as ReactElement<Record<string, unknown>> & { ref?: Ref<unknown> };
  const triggerRef = useMergeRefs([refs.setReference, referenceRef, trigger.ref]);

  if (!canOpen || !isValidElement(children)) {
    // Kept as the reference so a tooltip re-enabled mid-close has somewhere to be placed.
    // cloneElement is the only way to put a ref on a caller's element before React 19.
    return isValidElement(children) ? cloneElement(trigger, { ref: triggerRef }) : children;
  }

  const referenceProps = interactions.getReferenceProps({ ref: triggerRef, ...trigger.props });

  // Close on press, so the tooltip never sits over a menu or popover the same
  // trigger opens. With `move` off it stays closed until the pointer re-enters.
  const handlePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    (
      referenceProps.onPointerDown as ((event: ReactPointerEvent<HTMLElement>) => void) | undefined
    )?.(event);

    if (persistent || !closeOnPress) {
      return;
    }

    setOpensOnMove(false);
    // Through Floating UI, so a hover open still waiting out its delay is dropped too.
    context.onOpenChange(false, event.nativeEvent, "reference-press");
  };

  return (
    <>
      {/* Floating UI's documented trigger pattern, for the reason given above. */}
      {cloneElement(trigger, { ...referenceProps, onPointerDown: handlePointerDown })}

      {isMounted && (
        <FloatingPortal id={OVERLAY_HOST_ID}>
          <div
            className={joinClasses(["nxm-tooltip-positioner", positionerClassName], {
              "nxm-tooltip-positioner-interactive": interactive,
            })}
            ref={refs.setFloating}
            style={floatingStyles}
            {...interactions.getFloatingProps()}
          >
            <div
              className={joinClasses(["nxm-tooltip", className])}
              style={{ ...style, ...transitionStyles }}
            >
              {/* The wrapper stays for both: it carries the scroll clamp, which
                  can't sit on .nxm-tooltip without clipping the arrow. */}
              <div
                className={joinClasses("nxm-tooltip-body", {
                  "nxm-tooltip-content": !customContent,
                })}
              >
                {body}
              </div>

              {showArrow && (
                <FloatingArrow
                  className="nxm-overlay-arrow"
                  context={context}
                  height={OVERLAY_ARROW_HEIGHT}
                  ref={arrowRef}
                  strokeWidth={OVERLAY_ARROW_STROKE_WIDTH}
                  width={OVERLAY_ARROW_WIDTH}
                />
              )}
            </div>
          </div>
        </FloatingPortal>
      )}
    </>
  );
};
