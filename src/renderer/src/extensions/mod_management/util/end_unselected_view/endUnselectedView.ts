import type { VortexGameId } from "@vortex/shared";
import type { Action } from "redux";

import type { IState } from "../../../../types/IState";
import { setModsTableUnselectedView } from "../../actions/session";

/** The parts of the extension api ending the Mods table's no-view state needs. */
interface IEndUnselectedViewApi {
  getState: () => IState;
  store?: { dispatch: (action: Action) => unknown };
}

interface IEndUnselectedViewOptions {
  /** The extension api. */
  api: IEndUnselectedViewApi;
  /** The game now active. */
  gameId: VortexGameId;
}

/**
 * Ends the Mods table's no-view state once another game is active, so that game opens its selected
 * view and coming back to the first does too.
 */
export const endUnselectedView = ({ api, gameId }: IEndUnselectedViewOptions) => {
  const unselected = api.getState().session.mods?.unselectedView;
  if (unselected && unselected.gameId !== gameId) {
    api.store?.dispatch(setModsTableUnselectedView(undefined));
  }
};
