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

/** The animations a symbol is running, which a change mid-way picks up from. */
interface IRunning {
  /** The new symbol sharpening in. */
  enter: Animation[];
  /** The fill fading and the rotation turning, each apart so one can change as the other runs. */
  restyle: Partial<Record<keyof IAxes, Animation[]>>;
}

interface IAnimateLook {
  /** The element to animate. */
  target: Element;
  /** How it looks as it starts. */
  from: Keyframe;
  /** How it looks as it ends. */
  to: Keyframe;
  /** The animation's timing, less its easing. */
  options: KeyframeAnimationOptions;
}

interface IBlurAway {
  /** The symbol's element, which the old symbol is drawn over. */
  element: HTMLElement;
  /** The symbol to blur away. */
  symbol: IDrawnSymbol;
  /** How it looks as it starts: sharp, or part-way in from a change before. */
  from: Keyframe;
  /** The animation's timing, less its easing. */
  options: KeyframeAnimationOptions;
}

const BLURRED: Keyframe = { opacity: 0, filter: "blur(2px)" };
const SHARP: Keyframe = { opacity: 1, filter: "blur(0)" };

/** How long a change takes, in ms: next to none while the app turns motion down. */
const duration = () =>
  document.documentElement.dataset[REDUCE_MOTION_ATTRIBUTE] === "true" ? 0.01 : 250;

/** Properties that move, eased to settle fast; the rest fade with plain `ease`. */
const MOVES = new Set(["rotate"]);
const SETTLE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** Whether animations are under way or held at their start, so they show something of their own. */
const isActive = (animations: Animation[]) =>
  animations.some(({ playState }) => playState === "running" || playState === "paused");

/** Keyframe values for just the properties `keep` picks. */
const pick = (frame: Keyframe, keep: (property: string) => boolean): Keyframe =>
  Object.fromEntries(Object.entries(frame).filter(([property]) => keep(property)));

/** Animates the properties that move apart from the ones that fade, each with its own easing. */
const animateLook = ({ target, from, to, options }: IAnimateLook) =>
  [
    { keep: (property: string) => MOVES.has(property), easing: SETTLE },
    { keep: (property: string) => !MOVES.has(property), easing: "ease" },
  ]
    .map(({ keep, easing }) => ({ keyframes: [pick(from, keep), pick(to, keep)], easing }))
    .filter(({ keyframes }) => !!Object.keys(keyframes[1]).length)
    .map(({ keyframes, easing }) => target.animate(keyframes, { ...options, easing }));

/** A symbol's fill and rotation, as keyframe values. */
interface IAxes {
  /** Its fill, grade and optical size. */
  fontVariationSettings: string;
  /** Its rotation. */
  rotate: string;
}

const axesOf = ({ variation, rotation }: IDrawnSymbol): IAxes => ({
  fontVariationSettings: variation ?? "normal",
  rotate: `${rotation ?? 0}deg`,
});

/** A computed value, or the fallback where it's unset or `none`. */
const shownOr = (value: string, fallback: string) => {
  if (!value || value === "none") {
    return fallback;
  }

  return value;
};

/** The fill and rotation the element shows right now, part-way through a change. */
const shownAxes = (element: HTMLElement): IAxes => {
  const style = getComputedStyle(element);
  return {
    fontVariationSettings: shownOr(style.fontVariationSettings, "normal"),
    rotate: shownOr(style.rotate, "0deg"),
  };
};

/** How sharp the symbol shows right now, part-way in. */
const shownLook = (element: HTMLElement): Keyframe => {
  const style = getComputedStyle(element, "::before");
  return {
    opacity: shownOr(style.opacity, "1"),
    filter: shownOr(style.filter, "blur(0)"),
  };
};

/** Draws a symbol over the element and blurs it away, dropping it once it's gone. */
const blurAway = ({ element, symbol, from, options }: IBlurAway) => {
  const leaving = document.createElement("span");
  leaving.className = "nxm-icon-leaving";
  leaving.dataset.symbol = symbol.name;
  leaving.style.fontVariationSettings = symbol.variation ?? "";
  element.append(leaving);

  const animations = animateLook({ target: leaving, from, to: BLURRED, options });
  const drop = () => leaving.remove();
  void Promise.all(animations.map(({ finished }) => finished)).then(drop, drop);
  return animations;
};

/**
 * Blurs a symbol into a new name as the old one blurs away over it, and fades a new fill or
 * turns a new rotation in. A change mid-way starts from what's shown, and a symbol already
 * blurring away carries on. Animates the element itself, so it never renders again.
 *
 * Changes are held at their start and played two frames after the last one: a long task, such
 * as a click that re-renders a table, leaves the next frame's time stale, which would run them
 * out unseen. Unmounted or hidden by Suspense before then, it finishes them, as left held they'd
 * stay at their start once shown again.
 */
export const useSymbolChange = ({ ref, symbol, animated }: IUseSymbolChangeOptions) => {
  const lastRef = useRef(symbol);
  const runningRef = useRef<IRunning>({ enter: [], restyle: {} });
  const heldRef = useRef<Animation[]>([]);
  const frameRef = useRef<number>(undefined);
  const { name, variation, rotation } = symbol;

  useLayoutEffect(
    () => () => {
      if (frameRef.current !== undefined) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = undefined;
      }
      heldRef.current.forEach((animation) => animation.finish());
      heldRef.current = [];
    },
    [],
  );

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

    const running = runningRef.current;
    const options = { duration: duration() };
    const animations: Animation[] = [];

    if (isRenamed) {
      const from = isActive(running.enter) ? shownLook(element) : SHARP;
      running.enter.forEach((animation) => animation.cancel());
      running.enter = animateLook({
        target: element,
        from: BLURRED,
        to: SHARP,
        options: { ...options, pseudoElement: "::before" },
      });
      animations.push(...blurAway({ element, symbol: before, from, options }), ...running.enter);
    }

    if (isRestyled) {
      const [was, next] = [axesOf(before), axesOf(now)];
      const changed = (Object.keys(next) as Array<keyof IAxes>).filter(
        (axis) => was[axis] !== next[axis],
      );
      changed.forEach((axis) => {
        const runningAxis = running.restyle[axis] ?? [];
        const from = isActive(runningAxis) ? shownAxes(element)[axis] : was[axis];
        runningAxis.forEach((animation) => animation.cancel());
        running.restyle[axis] = animateLook({
          target: element,
          from: { [axis]: from },
          to: { [axis]: next[axis] },
          options,
        });
        animations.push(...running.restyle[axis]);
      });
    }

    animations.forEach((animation) => animation.pause());
    heldRef.current = [
      ...heldRef.current.filter((animation) => animation.playState === "paused"),
      ...animations,
    ];

    if (frameRef.current !== undefined) {
      cancelAnimationFrame(frameRef.current);
    }
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = undefined;
        heldRef.current.forEach((animation) => animation.play());
        heldRef.current = [];
      });
    });

    return undefined;
  }, [ref, name, variation, rotation, animated]);
};
