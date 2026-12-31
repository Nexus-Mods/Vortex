import { useState } from "react";

import type { IFilterChoice } from "../filter_choices_menu/FilterChoicesMenu";

/** The id of the one row for ticked choices no longer there, which no choice's can be. */
export const GONE_CHOICE = ":gone";

interface IUseGoneChoiceOptions {
  /** The ids ticked. */
  ticked: string[];
  /** Whether a ticked id is no longer there. */
  isGone: (id: string) => boolean;
  /** What the row for those no longer there says. */
  label: string;
  /** That row's test id. */
  testId: string;
  /** Takes the ids ticked after one's toggled. */
  onChange: (ticked: string[]) => void;
}

/**
 * A choices menu's ticks, with one row standing for any ticked that are no longer there, which
 * unticks them all. `kept` holds the ids ticked now or when the menu opened, whose rows stay until
 * it opens again; `ticked` and `onChange` go to the menu in place of the filter's own.
 */
export const useGoneChoice = ({
  ticked,
  isGone,
  label,
  testId,
  onChange,
}: IUseGoneChoiceOptions) => {
  const [tickedOnOpen] = useState(ticked);
  const kept = new Set([...tickedOnOpen, ...ticked]);
  const goneIds = [...kept].filter(isGone);
  const isGoneTicked = ticked.some(isGone);

  const gone: IFilterChoice[] = goneIds.length
    ? [{ id: GONE_CHOICE, label, count: 0, testId }]
    : [];

  return {
    kept,
    gone,
    ticked: isGoneTicked ? [...ticked.filter((id) => !isGone(id)), GONE_CHOICE] : ticked,
    onChange: (next: string[]) =>
      onChange([
        ...next.filter((id) => id !== GONE_CHOICE),
        ...(next.includes(GONE_CHOICE) ? goneIds : []),
      ]),
  };
};
