// The upstream updater targets Vortex releases, which cannot update AuraForge.
export function isUpdaterActive(_installType: string): boolean {
  return false;
}
