import { type RefObject, useLayoutEffect, useRef } from "react";

import { REDUCE_MOTION_ATTRIBUTE } from "@/util/reduceMotion";

/** What a symbol is drawn as. */
export interface IDrawnSymbol {
  /** The symbol's name. */
  name: string;
  /** Its font axes, as `font-variation-settings`. */
  variation?: string;
  /** Its rotation, in degrees. */
  rotation?: number;
}

interface IUseSymbolChangeOptions {
  /** The symbol's element. */
  ref: RefObject<HTMLElement | null>;
  /** What it's drawn as now. */
  symbol: IDrawnSymbol;
  /** `false` lets every change happen at once. */
  animated: boolean;
}

interface IChangeStep {
  /** The symbol's element. */
  element: HTMLElement;
  /** What it was drawn as before the change. */
  before: IDrawnSymbol;
  /** What it's drawn as now. */
  now: IDrawnSymbol;
  /** The animations' timing. */
  options: KeyframeAnimationOptions;
}

const BLURRED: Keyframe = { opacity: 0, filter: "blur(2px)", scale: "0.75" };
const SHARP: Keyframe = { opacity: 1, filter: "blur(0)", scale: "1" };

/** How long a change takes, in ms: next to none while the app turns motion down. */
const duration = () =>
  document.documentElement.dataset[REDUCE_MOTION_ATTRIBUTE] === "true" ? 0.01 : 150;

/** Draws the old symbol over the element and blurs it away, dropping it once it's gone. */
const blurAway = ({ element, before, options }: IChangeStep) => {
  const leaving = document.createElement("span");
  leaving.className = "nxm-icon-leaving";
  leaving.dataset.symbol = before.name;
  leaving.style.fontVariationSettings = before.variation ?? "";
  element.append(leaving);

  const animation = leaving.animate([SHARP, BLURRED], options);
  void animation.finished.then(
    () => leaving.remove(),
    () => undefined,
  );
  return { leaving, animation };
};

/** Fades the fill and turns the rotation from what they were. */
const restyle = ({ element, before, now, options }: IChangeStep) =>
  element.animate(
    [before, now].map(({ variation, rotation }) => ({
      fontVariationSettings: variation ?? "normal",
      rotate: `${rotation ?? 0}deg`,
    })),
    options,
  );

/**
 * Plays animations held at their start from two frames on. A long task, such as a click that
 * re-renders a table, leaves the next frame's time stale, which would run them out unseen.
 */
const playSoon = (animations: Animation[]) => {
  animations.forEach((animation) => animation.pause());
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => animations.forEach((animation) => animation.play()));
  });
  return () => cancelAnimationFrame(frame);
};

/**
 * Blurs a symbol into a new name as the old one blurs away over it, and fades a new fill or
 * turns a new rotation in. Animates the element itself, so it never renders again.
 */
export const useSymbolChange = ({ ref, symbol, animated }: IUseSymbolChangeOptions) => {
  const lastRef = useRef(symbol);
  const { name, variation, rotation } = symbol;

  useLayoutEffect(() => {
    const before = lastRef.current;
    const now = { name, variation, rotation };
    lastRef.current = now;

    const element = ref.current;
    const isRenamed = before.name !== name;
    const isRestyled = before.variation !== variation || before.rotation !== rotation;
    if (!animated || !element?.animate || (!isRenamed && !isRestyled)) {
      return undefined;
    }

    const step: IChangeStep = {
      element,
      before,
      now,
      options: { duration: duration(), easing: "ease-out" },
    };
    const animations: Animation[] = [];
    let leaving: HTMLElement | undefined;

    if (isRenamed) {
      const away = blurAway(step);
      leaving = away.leaving;
      animations.push(
        away.animation,
        element.animate([BLURRED, SHARP], { ...step.options, pseudoElement: "::before" }),
      );
    }

    if (isRestyled) {
      animations.push(restyle(step));
    }

    const cancelPlay = playSoon(animations);
    return () => {
      cancelPlay();
      animations.forEach((animation) => animation.cancel());
      leaving?.remove();
    };
  }, [ref, name, variation, rotation, animated]);
};
