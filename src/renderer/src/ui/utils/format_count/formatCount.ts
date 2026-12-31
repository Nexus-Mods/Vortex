const formatters = new Map<string, Intl.NumberFormat>();

/** A formatter for the language, made once; the runtime's default when the tag isn't valid. */
const formatterFor = (language: string) => {
  const cached = formatters.get(language);

  if (cached) {
    return cached;
  }

  let formatter: Intl.NumberFormat;

  try {
    formatter = new Intl.NumberFormat(language);
  } catch {
    formatter = new Intl.NumberFormat();
  }

  formatters.set(language, formatter);
  return formatter;
};

interface IFormatCountOptions {
  /** The number to show. */
  count: number;
  /** The UI's language, such as "de"; an invalid tag, like "pt_BR", falls back to the default. */
  language: string;
}

/** A count, grouped for the language, such as 23,757 or 23.757. */
export const formatCount = ({ count, language }: IFormatCountOptions) =>
  formatterFor(language).format(count);
