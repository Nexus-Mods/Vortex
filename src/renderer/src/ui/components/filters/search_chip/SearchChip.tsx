import React from "react";

import { SplitButton, SplitButtonAction } from "@/ui/components/split_button/SplitButton";

interface ISearchChipProps {
  /** What was searched for, cut off with an ellipsis past about 80px. */
  term: string;
  /** The chip's accessible name, saying it edits the search, with the term in full. */
  editLabel: string;
  /** The × button's accessible name. */
  removeLabel: string;
  /** Reopens the search, with the term in it. */
  onEdit: () => void;
  /** Clears the search. */
  onRemove: () => void;
  /** A `data-testid` for the chip; its × gets the same with `-remove`. */
  testId?: string;
}

/**
 * A search that's been made, as a filter chip: the search icon and the term, which reopens the
 * search to edit it, with a × that clears it. A long term is cut off at about 80px; its
 * accessible name, `editLabel`, holds it in full.
 */
export const SearchChip = ({
  term,
  editLabel,
  removeLabel,
  onEdit,
  onRemove,
  testId,
}: ISearchChipProps) => (
  <SplitButton
    action={
      <SplitButtonAction
        data-testid={testId ? `${testId}-remove` : undefined}
        icon="close"
        label={removeLabel}
        onClick={onRemove}
      />
    }
    appearance="subdued"
    aria-label={editLabel}
    brand="neutral"
    className="max-w-36"
    data-testid={testId}
    leftIcon="search"
    size="sm"
    onClick={onEdit}
  >
    {term}
  </SplitButton>
);
