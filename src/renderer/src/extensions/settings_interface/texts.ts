import type { TFunction } from "i18next";

function getText(id: string, t: TFunction) {
  switch (id) {
    case "advanced":
      return t(
        "In advanced mode Vortex will show a couple of features " +
          "that will be useful to experienced users but would either " +
          "be confusing to new users or could be used to break things " +
          "if used incorrectly or accidentally. Hence they are " +
          "disabled by default.",
      );
    case "toplevel-categories":
      return t(
        "Categories are organised as a tree, such as Audio > Music. Categories from Nexus Mods " +
          "sit under a top-level category named after the game, such as Skyrim > Audio > Music.\n" +
          "Turn this on to leave that top-level category out of the paths shown in the classic " +
          "mods table. The new mods table leaves it out on its own while it's the game's only " +
          "top-level category.",
      );
    default:
      return undefined;
  }
}

export default getText;
