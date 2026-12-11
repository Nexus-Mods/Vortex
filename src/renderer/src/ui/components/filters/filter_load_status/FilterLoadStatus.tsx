import React from "react";

import { Icon } from "@/ui/components/icon/Icon";
import { Typography } from "@/ui/components/typography/Typography";

/** Where a filter's choices are while they aren't there: still loading, or failed to. */
export interface IFilterLoadStatus {
  /** Whether they're loading, which shows a spinner, or failed to. */
  status: "loading" | "error";
  /** What it says, such as "Loading categories...". */
  label: string;
}

/**
 * Where a filter menu's choices would be while they load, with a spinner, or once they've failed
 * to: a row's worth of text, lined up with the rows' labels, and announced as it changes.
 */
export const FilterLoadStatus = ({ status, label }: IFilterLoadStatus) => (
  <Typography
    appearance="subdued"
    className="mx-1 flex h-8 shrink-0 items-center gap-x-2 px-2"
    data-status={status}
    data-testid="filter-load-status"
    role="status"
    typographyType="body-sm"
  >
    {status === "loading" && <Icon className="animate-spin" name="progress_activity" size="sm" />}
    {label}
  </Typography>
);
