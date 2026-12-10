import React from "react";
import { useTranslation } from "react-i18next";

import { useRelativeTime } from "@/util/useRelativeTime";

import { ValueText } from "../value_text/ValueText";

interface ITimeTextProps {
  /** The time, as milliseconds since the epoch; unset when it isn't known. */
  time: number | undefined;
  /** What to show when it isn't known. */
  missing: string;
}

/** A time relative to now, kept so while it's shown, as its row is drawn again only on a change. */
export const TimeText = ({ time, missing }: ITimeTextProps) => {
  const { t } = useTranslation("mod_management");
  return <ValueText>{useRelativeTime(time, t) ?? missing}</ValueText>;
};
