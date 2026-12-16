import { getErrorMessageOrDefault } from "@vortex/shared";

import type { ITableAttribute } from "@/types/ITableAttribute";
import type { ITableColumn } from "@/ui/components/table/Table.types";
import { getCurrentLanguage, type TFunction } from "@/util/i18n";
import { log } from "@/util/log";

import type { IModWithState } from "../../types/IModProps";
import type { IModRow, IModsTableGroupingColumn } from "../mods_table_views/modsTableViews";
import {
  logAttributeFailure,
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

/**
 * How a sortable attribute's column sorts: by `sortFuncRaw` on the mods, or by `sortFunc` or
 * {@link compareValues} on the values as last worked out, mods without one last.
 */
export const sortFields = (
  attribute: ITableAttribute,
  values: RegisteredValues,
): Pick<ITableColumn<IModRow>, "sort" | "isBlank"> => {
  const { calc, isSortable, sortFunc, sortFuncRaw } = attribute;
  if (!isSortable) {
    return {};
  }
  if (sortFuncRaw) {
    return { sort: (a, b) => sortFuncRaw(a.mod, b.mod, getCurrentLanguage()) };
  }
  if (!calc) {
    return {};
  }

  const valueOf = ({ mod }: IModRow) => values.forSearch(attribute, mod).value;
  const compare = sortFunc ?? compareValues;
  return {
    sort: (a, b) => {
      const lhs = valueOf(a);
      const rhs = valueOf(b);
      if (isNone(lhs) || isNone(rhs)) {
        return 0;
      }
      return compare(lhs, rhs, getCurrentLanguage());
    },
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
export const groupFields = (
  attribute: ITableAttribute,
  values: RegisteredValues,
  t: TFunction,
): Partial<Pick<IModsTableGroupingColumn, "groupBy" | "groupValueLabel">> => {
  const { calc, groupName, isGroupable } = attribute;
  if (!isGroupable || (isGroupable === true && !calc)) {
    return {};
  }

  const valueOf = (mod: IModWithState): unknown => {
    if (typeof isGroupable !== "function") {
      return values.forSearch(attribute, mod).value;
    }
    try {
      return isGroupable(mod, t);
    } catch (err) {
      logAttributeFailure("failed to group by attribute", attribute, mod, err);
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

  return {
    groupBy: ({ mod }) => {
      const value = valueOf(mod);
      return Array.isArray(value) ? value.map(keyOf) : keyOf(value);
    },
    groupValueLabel:
      groupName &&
      ((key) => {
        try {
          return groupName(byKey.get(key) ?? key);
        } catch (err) {
          log("error", "failed to name an attribute's group", {
            attribute: attribute.id,
            error: getErrorMessageOrDefault(err),
          });
          return key;
        }
      }),
  };
};
