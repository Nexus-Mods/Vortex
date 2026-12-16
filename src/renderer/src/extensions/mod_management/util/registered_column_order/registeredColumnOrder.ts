import { getErrorMessageOrDefault } from "@vortex/shared";

import type { ITableAttribute } from "@/types/ITableAttribute";
import type { ITableColumn } from "@/ui/components/table/Table.types";
import { getCurrentLanguage, type TFunction } from "@/util/i18n";
import { log } from "@/util/log";

import type { IModWithState } from "../../types/IModProps";
import type { IModRow, IModsTableGroupingColumn } from "../mods_table_views/modsTableViews";
import {
  logAttributeFailure,
  type ModsById,
  type RegisteredValues,
  valueText,
} from "../registered_values/registeredValues";

/** Whether a value is none: it sorts last and groups under no value. */
const isNone = (value: unknown) => value === undefined || value === null;

/** Two `calc` values in order, for a column without a `sortFunc`: numbers, dates, then text. */
export const compareValues = (lhs: unknown, rhs: unknown, locale: string): number => {
  if (typeof lhs === "number" && typeof rhs === "number") {
    return lhs - rhs;
  }
  if (lhs instanceof Date && rhs instanceof Date) {
    return lhs.getTime() - rhs.getTime();
  }
  if (typeof lhs === "boolean" && typeof rhs === "boolean") {
    return Number(lhs) - Number(rhs);
  }
  return (valueText(lhs) ?? "").localeCompare(valueText(rhs) ?? "", locale);
};

/** What an attribute's column sorts and groups by. */
export interface IRegisteredOrderSource {
  /** The attribute the column is for. */
  attribute: ITableAttribute;
  /** Its `calc` values, as the table's cells work them out. */
  values: RegisteredValues;
  /** All the mods as they are now, which a volatile attribute's values are worked out with. */
  mods: () => ModsById;
}

/** What an attribute's column groups by. */
export interface IRegisteredGroupSource extends IRegisteredOrderSource {
  /** Translates, for an `isGroupable` function. */
  t: TFunction;
}

/**
 * An extension's compare that logs its first failure and leaves the rows it fails on in their
 * order, so one broken sort doesn't break the table.
 */
const guarded = (
  attribute: ITableAttribute,
  compare: (a: IModRow, b: IModRow) => number,
): ((a: IModRow, b: IModRow) => number) => {
  let failed = false;
  return (a, b) => {
    try {
      return compare(a, b);
    } catch (err) {
      if (!failed) {
        failed = true;
        logAttributeFailure("failed to sort by attribute", attribute, a.mod, err);
      }
      return 0;
    }
  };
};

/**
 * How a sortable attribute's column sorts, as the legacy table picks: by `sortFunc` on its
 * values, else `sortFuncRaw` on the mods, else {@link compareValues}; mods without a value last.
 */
export const sortFields = ({
  attribute,
  values,
  mods,
}: IRegisteredOrderSource): Pick<ITableColumn<IModRow>, "sort" | "isBlank"> => {
  const { calc, isSortable, sortFunc, sortFuncRaw } = attribute;
  if (!isSortable) {
    return {};
  }
  if (sortFuncRaw && !(sortFunc && calc)) {
    return {
      sort: guarded(attribute, (a, b) => sortFuncRaw(a.mod, b.mod, getCurrentLanguage())),
    };
  }
  if (!calc) {
    return {};
  }

  const valueOf = ({ mod }: IModRow) => values.get(attribute, mod, mods()).value;
  const compare = sortFunc ?? compareValues;
  return {
    sort: guarded(attribute, (a, b) => {
      const lhs = valueOf(a);
      const rhs = valueOf(b);
      if (isNone(lhs) || isNone(rhs)) {
        return 0;
      }
      return compare(lhs, rhs, getCurrentLanguage());
    }),
    isBlank: (row) => isNone(valueOf(row)),
  };
};

/** A value's group key; "" for a falsy one, as in the legacy table, or one with no text. */
const groupKey = (value: unknown): string => {
  if (!value) {
    return "";
  }
  return value === true ? "true" : (valueText(value) ?? "");
};

/**
 * How a groupable attribute's column groups: by what its `isGroupable` function gives, or else
 * its value, a mod with a list in each of its groups, each named by `groupName`.
 */
export const groupFields = ({
  attribute,
  values,
  mods,
  t,
}: IRegisteredGroupSource): Partial<
  Pick<IModsTableGroupingColumn, "groupBy" | "groupValueLabel">
> => {
  const { calc, groupName, isGroupable } = attribute;
  if (!isGroupable || (isGroupable === true && !calc)) {
    return {};
  }

  // Only the first failure of each is logged, as a regroup asks again for every mod.
  let groupFailed = false;
  let nameFailed = false;

  const valueOf = (mod: IModWithState): unknown => {
    if (typeof isGroupable !== "function") {
      return values.get(attribute, mod, mods()).value;
    }
    try {
      return isGroupable(mod, t);
    } catch (err) {
      if (!groupFailed) {
        groupFailed = true;
        logAttributeFailure("failed to group by attribute", attribute, mod, err);
      }
      return undefined;
    }
  };

  // The value each key stands for, as `groupName` takes the value itself.
  const byKey = new Map<string, unknown>();
  const keyOf = (value: unknown) => {
    const key = groupKey(value);
    byKey.set(key, value);
    return key;
  };

  /** A group's name, by `groupName` or else its key, before translating as the legacy table does. */
  const nameOf = (key: string): string => {
    if (!groupName) {
      return key;
    }
    try {
      const label: unknown = groupName(byKey.get(key) ?? key);
      return typeof label === "string" ? label : key;
    } catch (err) {
      if (!nameFailed) {
        nameFailed = true;
        log("error", "failed to name an attribute's group", {
          attribute: attribute.id,
          error: getErrorMessageOrDefault(err),
        });
      }
      return key;
    }
  };

  return {
    groupBy: ({ mod }) => {
      const value = valueOf(mod);
      return Array.isArray(value) ? value.map(keyOf) : keyOf(value);
    },
    groupValueLabel: (key) => t(nameOf(key)),
  };
};
