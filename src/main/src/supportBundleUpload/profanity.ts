/**
 * Masks profanity in a support bundle description before it reaches the staff who read it in
 * Sentry. English only, and deliberately basic: it spares readers the words, it is not moderation.
 * A match is masked rather than refused, so a frustrated user can still report the bug.
 */
import {
  asteriskCensorStrategy,
  englishDataset,
  englishRecommendedTransformers,
  keepStartCensorStrategy,
  RegExpMatcher,
  TextCensor,
} from "obscenity";

export interface IMaskedText {
  text: string;
  /** Whether anything was masked, so the report can say its text was changed. */
  masked: boolean;
}

let matcher: RegExpMatcher | undefined;
let censor: TextCensor | undefined;

/** Replaces each profane word with its first letter and asterisks, e.g. "f***". */
export function maskProfanity(text: string): IMaskedText {
  // Built on first use: only builds that upload ever need it.
  matcher ??= new RegExpMatcher({
    ...englishDataset.build(),
    ...englishRecommendedTransformers,
  });
  censor ??= new TextCensor().setStrategy(keepStartCensorStrategy(asteriskCensorStrategy()));

  const matches = matcher.getAllMatches(text);
  if (matches.length === 0) {
    return { text, masked: false };
  }
  return { text: censor.applyTo(text, matches), masked: true };
}
