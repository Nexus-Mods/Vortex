import type { IExtensionContext } from "../../types/IExtensionContext";

function init(_context: IExtensionContext): boolean {
  // Portable storage has no per-user or shared mode.
  return true;
}

export default init;
