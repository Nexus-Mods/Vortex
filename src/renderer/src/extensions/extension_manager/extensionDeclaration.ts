import type { ExtensionDeclaration } from "@/types/ExtensionDeclaration";

import type { Contributes } from "./contributes";

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/**
 * What an extension gets to see of its own parsed `contributes`: a copy, so nothing an extension
 * does to it reaches what Vortex holds. `undefined` for an extension in legacy mode.
 *
 * The object literal below is what makes typecheck fail if the parser's type stops fitting the
 * public one.
 */
export function toExtensionDeclaration(contributes: Contributes): ExtensionDeclaration;
export function toExtensionDeclaration(
  contributes: Contributes | undefined,
): ExtensionDeclaration | undefined;
export function toExtensionDeclaration(
  contributes: Contributes | undefined,
): ExtensionDeclaration | undefined {
  if (contributes === undefined) {
    return undefined;
  }

  const declaration: ExtensionDeclaration = {
    games: structuredClone(contributes.games ?? {}),
    gameEnhancements: structuredClone(contributes.gameEnhancements ?? []),
  };
  return deepFreeze(declaration);
}
