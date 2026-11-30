import type * as React from "react";

import type { IButtonBrand } from "../ui/components/button/Button";

export interface IActionOptions {
  noCollapse?: boolean;
  namespace?: string;
  hollowIcon?: boolean;
  isClassicOnly?: boolean;
  isModernOnly?: boolean;
  /** What the action has to say beyond its title, read on render and bracketed after it. */
  notice?: () => string | undefined;
  /** The colour the action asks for, read on render so it can follow state. */
  brand?: () => IButtonBrand | undefined;
  /**
   * Whether the action sits on the toolbar until the user says otherwise, where that
   * toolbar lets them choose. Ignored by one that doesn't.
   */
  pinned?: boolean;
  /**
   * What the action opens in place of running, given the ids it's for: `close` puts the panel
   * away, `dismiss` the menu it was opened from as well. Only the new Mods table's row menu and
   * selection bar (`mods-action-icons`, `mods-multirow-actions`) open it, so pair it with
   * `isModernOnly`.
   */
  panel?: (
    instanceIds: string[],
    controls: { close: () => void; dismiss: () => void },
  ) => React.ReactNode;
}

export type ActionFunc = (instanceId: string | string[]) => IActionDefinition[];

/**
 * interface of an action within one of the icon bars
 *
 * @export
 * @interface IActionDefinition
 */
export interface IActionDefinition {
  icon?: string;
  title?: string;
  data?: any;
  component?: React.ComponentType<React.PropsWithChildren<any>>;
  props?: () => any;
  action?: (instanceId: string | string[], data?: any) => void;
  subMenus?: IActionDefinition[] | ActionFunc;
  // condition under which the action is displayed.
  // returning false hides the action entirely. Returning a string shows
  // the action disabled and grayed out, with the returned string as a tooltip
  // so you can explain to the user why it's unavailable.
  // Please use that second option unless you're absolutely sure the user
  // will understand from context why the action is unavailable in this case.
  condition?: (instanceId: string | string[], data?: any) => boolean | string;
  position?: number;
  // if supported by the control, actions with the same group (including undefined) will be
  // displayed together, visually sligthly separated
  // position is then the order within a group but also groups are sorted by the lowest
  // priority found within that group
  // Note: using this for any item in a supported container may affect the styling so please
  //   verify things look correctly
  group?: string;
  options?: IActionOptions;
  // in certain situations where the actions may be grouped together (e.g. in a dropdown button)
  // a default action can be triggered by the button itself.
  // The first (lowest position) action with the default flag will get triggered
  default?: boolean;
}
