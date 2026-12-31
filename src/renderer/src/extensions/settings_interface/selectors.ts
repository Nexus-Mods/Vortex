import type { IState } from "@/types/IState";

import "./reducers/interface";

/** Whether the game art shows, as the user has it set. */
export const showsGameArt = (state: IState) => state.settings.interface.showGameArt;

/** The last page open on Home and in each game. */
export const lastPages = (state: IState) => state.settings.interface.lastPages;

/** The order the user put the spine's games in. */
export const spineGameOrder = (state: IState) => state.settings.interface.spineGameOrder;
