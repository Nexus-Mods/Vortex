import numeral from "numeral";

/** A count cut down to one decimal, such as 19.9k for 19,990, as the website shows it. */
export const formatShortCount = (count: number) => numeral(count).format("0.[0]a", Math.floor);
