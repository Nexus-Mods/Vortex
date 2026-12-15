import React, {
  type ComponentProps,
  createContext,
  useCallback,
  useContext,
  useSyncExternalStore,
} from "react";
import { useStore } from "react-redux";

import type { IState } from "@/types/IState";
import { useTableRowActive, useTableRowEngaged } from "@/ui/components/table/TableRow.context";
import type { IToolbarAction } from "@/ui/components/toolbar/ToolbarGroup";

import type { IModWithState } from "../../types/IModProps";
import { ModRowActions } from "../mod_row_actions/ModRowActions";

interface IModsTableRowActionsLookup {
  /** A mod's actions for its row, worked out from the store as it is now. */
  actionsFor: (mod: IModWithState) => IToolbarAction[];
}

const NO_ACTIONS: IToolbarAction[] = [];

/** Looks up a row's actions, the same for every row. */
export const ModsTableRowActionsContext = createContext<IModsTableRowActionsLookup>({
  actionsFor: () => NO_ACTIONS,
});

interface IModsTableRowActionsProps extends Omit<ComponentProps<typeof ModRowActions>, "actions"> {
  /** The mod the row is for, whose actions it offers. */
  mod: IModWithState;
}

/**
 * A row's switch and actions, with the actions worked out only once the row is pointed at or
 * focused and only one row is selected, as only then are they shown: some conditions scan every
 * mod. While the row is pointed at, focused or selected, they're worked out again on each
 * change to the store, which their conditions read, so they're current though the row itself
 * isn't drawn again; and again once it's pointed at after a change it missed.
 */
export const ModsTableRowActions = ({ mod, ...props }: IModsTableRowActionsProps) => {
  const { actionsFor } = useContext(ModsTableRowActionsContext);
  const shown = useTableRowEngaged() && !props.switchOnly;
  const live = useTableRowActive() && shown;
  const store = useStore<IState>();
  const subscribe = useCallback(
    (onChange: () => void) => (live ? store.subscribe(onChange) : () => undefined),
    [live, store],
  );
  useSyncExternalStore(subscribe, () => (live ? store.getState() : undefined));

  return <ModRowActions {...props} actions={shown ? actionsFor(mod) : NO_ACTIONS} />;
};
