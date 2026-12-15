import { useEffect, useRef } from "react";

interface IClosedSignalProps {
  /** Called once, a microtask after this unmounts. */
  onClosed?: () => void;
}

/**
 * Calls `onClosed` a microtask after it unmounts. Inside the panel, its cleanup runs after the
 * focus trap's, which wraps it, so its microtask lands after Headless UI puts focus back.
 */
export const ClosedSignal = ({ onClosed }: IClosedSignalProps) => {
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  useEffect(() => () => queueMicrotask(() => onClosedRef.current?.()), []);

  return null;
};
