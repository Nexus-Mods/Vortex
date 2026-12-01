import React from "react";

import { Typography } from "@/ui/components/typography/Typography";

interface IFilterNoMatchesProps {
  /** What it says, such as "No matches". */
  label: string;
}

/**
 * Where a filter menu's choices would be when its search matches none of them: a row's worth of
 * text, lined up with the rows' labels, and announced as it appears.
 */
export const FilterNoMatches = ({ label }: IFilterNoMatchesProps) => (
  <Typography
    appearance="subdued"
    className="mx-1 flex h-8 shrink-0 items-center px-2"
    data-testid="filter-no-matches"
    role="status"
    typographyType="body-sm"
  >
    {label}
  </Typography>
);
