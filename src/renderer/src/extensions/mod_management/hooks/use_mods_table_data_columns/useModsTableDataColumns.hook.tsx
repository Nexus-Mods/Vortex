import React, { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import type { IState } from "@/types/IState";
import type { TableColumnWidth } from "@/ui/components/table/Table.types";
import { getCurrentLanguage } from "@/util/i18n";
import { userFriendlyTime } from "@/util/relativeTime";
import { activeGameId } from "@/util/selectors";
import { useRelativeTime } from "@/util/useRelativeTime";
import { bytesToString } from "@/util/util";

import { getModType } from "../../../gamemode_management/util/modTypeExtensions";
import { ValueText } from "../../components/value_text/ValueText";
import type { IMod } from "../../types/IMod";
import { finishedDownloads } from "../../util/finished_downloads/finishedDownloads";
import { displayName, type IModRow } from "../../util/mods_table_views/modsTableViews";
import { getModSources } from "../../util/modSource";
import type { IModsTableColumn } from "../use_mods_table_columns/useModsTableColumns.hook";

const gameCategories = (state: IState) => state.persistent.categories[activeGameId(state)];

/** A mod's first category, as `resolveCategoryName` takes it: a number, or ids in a string. */
const categoryId = (category: string | number | undefined) =>
  category ? category.toString().split(",")[0] : undefined;

const timeOf = (value: string | number | Date | undefined) =>
  value === undefined ? undefined : new Date(value).getTime() || undefined;

/**
 * A toggleable column showing a line of text, sorted, grouped and searched by it; `noValue`
 * names the group of rows with none.
 */
const textColumn = (
  id: string,
  header: string,
  width: TableColumnWidth,
  text: (row: IModRow) => string,
  noValue: string,
): IModsTableColumn => ({
  id,
  header,
  width,
  isToggleable: true,
  sort: (a, b) => text(a).localeCompare(text(b)),
  groupBy: text,
  noValueLabel: noValue,
  searchText: text,
  cell: (row) => <ValueText>{text(row)}</ValueText>,
});

interface ITimeTextProps {
  /** The time, as milliseconds since the epoch; unset when it isn't known. */
  time: number | undefined;
  /** What to show when it isn't known. */
  missing: string;
}

/** A time relative to now, kept so while it's shown, as its row is drawn again only on a change. */
const TimeText = ({ time, missing }: ITimeTextProps) => {
  const { t } = useTranslation("mod_management");
  return <ValueText>{useRelativeTime(time, t) ?? missing}</ValueText>;
};

/**
 * The toggleable columns that show a value of the mod's. Ids and positions are the legacy
 * table's, whose column choices and order these share. The columns other extensions register
 * come through useRegisteredModsColumns, which leaves out those with an id taken here.
 */
export const useModsTableDataColumns = (memberships: {
  [modId: string]: IMod[];
}): IModsTableColumn[] => {
  const { t } = useTranslation("mod_management");
  const downloads = useSelector(finishedDownloads);
  const categories = useSelector(gameCategories);

  return useMemo(() => {
    /** A toggleable column showing a time relative to now, newest last; searched as shown. */
    const timeColumn = (
      id: string,
      header: string,
      time: (row: IModRow) => number | undefined,
      missing: string,
    ): IModsTableColumn => {
      const text = (row: IModRow) => {
        const value = time(row);
        return value === undefined
          ? missing
          : userFriendlyTime(new Date(value), t, getCurrentLanguage());
      };

      return {
        id,
        header,
        width: "140px",
        isToggleable: true,
        sort: (a, b) => (time(a) ?? 0) - (time(b) ?? 0),
        searchText: text,
        cell: (row) => <TimeText missing={missing} time={time(row)} />,
      };
    };

    /**
     * An installed mod's size on disk, kept when it's installed and when Refresh content runs,
     * or the archive's size for one that isn't installed. Unlike the legacy table's, the cell
     * can't be clicked to work it out: Refresh content does that.
     */
    const size = ({ mod }: IModRow): number | undefined =>
      mod.state === "installed" ? mod.attributes?.modSize : downloads[mod.archiveId]?.size;
    const sizeText = (row: IModRow) => {
      const bytes = size(row);
      return bytes === undefined ? t("modsTable::values::unknown") : bytesToString(bytes);
    };
    const sizeColumn: IModsTableColumn = {
      id: "modSize",
      header: t("modsTable::columns::modSize"),
      width: "100px",
      isToggleable: true,
      sort: (a, b) => (size(a) ?? -1) - (size(b) ?? -1),
      searchText: sizeText,
      cell: (row) => <ValueText>{sizeText(row)}</ValueText>,
    };

    return [
      // Version (`version`, 40): its update and changelog buttons, and the other versions
      // of the mod, which the legacy table groups under it.
      {
        ...textColumn(
          "author",
          t("modsTable::columns::author"),
          "160px",
          ({ mod }) => mod.attributes?.author ?? "",
          t("modsTable::groups::noAuthor"),
        ),
        position: 50,
      },
      {
        ...textColumn(
          "archiveName",
          t("modsTable::columns::archiveName"),
          "200px",
          ({ mod }) => downloads[mod.archiveId]?.localPath ?? "",
          t("modsTable::groups::noArchiveName"),
        ),
        position: 60,
      },
      {
        ...sizeColumn,
        position: 100,
      },
      // The other extensions' columns have no position, so they take 100 and come in the
      // order the extensions load, after ModList's own.
      textColumn(
        "category",
        t("modsTable::columns::category"),
        "160px",
        ({ mod }) => {
          const id = categoryId(mod.attributes?.category);
          return (id !== undefined ? categories?.[id]?.name : undefined) ?? "";
        },
        t("modsTable::groups::noCategory"),
      ),
      textColumn(
        "modType",
        t("modsTable::columns::modType"),
        "120px",
        ({ mod }) => getModType(mod.type)?.options.name || mod.type,
        t("modsTable::groups::noModType"),
      ),
      textColumn(
        "modSource",
        t("modsTable::columns::source"),
        "120px",
        ({ mod }) =>
          getModSources().find((source) => source.id === mod.attributes?.source)?.name ?? "",
        t("modsTable::groups::noSource"),
      ),
      {
        ...textColumn(
          "collection",
          t("modsTable::columns::collection"),
          "180px",
          ({ mod }) =>
            (memberships[mod.id] ?? [])
              .map((collection) => displayName(collection))
              .sort((a, b) => a.localeCompare(b))
              .join(", "),
          t("modsTable::groups::noCollection"),
        ),
      },
      {
        ...timeColumn(
          "installTime",
          t("modsTable::columns::installTime"),
          ({ mod }) => timeOf(mod.attributes?.installTime),
          t("modsTable::values::notInstalled"),
        ),
        position: 110,
      },
      {
        ...timeColumn(
          "enabledTime",
          t("modsTable::columns::enabledTime"),
          ({ mod }) => timeOf(mod.enabledTime),
          t("modsTable::values::never"),
        ),
        position: 120,
      },
      {
        ...timeColumn(
          "downloadTime",
          t("modsTable::columns::downloadTime"),
          ({ mod }) => timeOf(downloads[mod.archiveId]?.fileTime),
          t("modsTable::values::unknown"),
        ),
        position: 130,
      },
    ];
  }, [categories, downloads, memberships, t]);
};
