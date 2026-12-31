import { type ICollection } from "@nexusmods/nexus-api";
/**
 * CollectionTile Component
 * Displays a collection card with image, metadata, and action buttons
 * Adapted from Figma design for collection browsing
 */
import numeral from "numeral";
import React, {
  type ComponentPropsWithoutRef,
  type ComponentType,
  forwardRef,
  useCallback,
  useEffect,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import {
  HOVER_REFRESH_FLOOR,
  scheduleMembershipRefresh,
} from "@/extensions/nexus_integration/membership";
import type { IExtensionApi } from "@/types/IExtensionContext";
import { Author } from "@/ui/components/author/Author";
import { Bullet } from "@/ui/components/bullet/Bullet";
import { Button } from "@/ui/components/button/Button";
import { Icon, type IIconSource } from "@/ui/components/icon/Icon";
import { getIconProps } from "@/ui/components/icon/utils/icon_props/iconProps.util";
import { Image } from "@/ui/components/image/Image";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import { Typography } from "@/ui/components/typography/Typography";
import { nxmMod } from "@/ui/icon-paths";
import { formatCount } from "@/ui/utils/format_count/formatCount";
import { formatShortCount } from "@/ui/utils/format_short_count/formatShortCount";
import { joinClasses } from "@/ui/utils/joinClasses";
import Debouncer from "@/util/Debouncer";
import { isCollectionModPresent } from "@/util/selectors";
import { delayed } from "@/util/util";

const debouncer = new Debouncer(
  (func: () => void) => {
    func?.();
    return delayed(5000);
  },
  5000,
  false,
  true,
);

export interface ICollectionTileProps {
  api: IExtensionApi;
  collection: ICollection;
  isLoggedIn?: boolean;
  onAddCollection?: () => void;
  onViewPage?: () => void;
  className?: string;
}

const Stat = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<"div"> & { icon: IIconSource }>(
  ({ children, className, icon, ...props }, ref) => (
    <div {...props} className={joinClasses(["flex items-center gap-x-1", className])} ref={ref}>
      <Icon {...getIconProps(icon)} className="text-neutral-subdued" size="sm" />

      <Typography appearance="moderate" typographyType="body-sm">
        {children}
      </Typography>
    </div>
  ),
);

export const CollectionTile: ComponentType<React.PropsWithChildren<ICollectionTileProps>> = ({
  api,
  collection,
  isLoggedIn = true,
  onAddCollection,
  onViewPage,
  className,
}) => {
  const { t, i18n } = useTranslation();
  const revision = collection.latestPublishedRevision;

  const [isHovered, setIsHovered] = useState(false);
  const [canBeAdded, setCanBeAdded] = useState(true);
  const [pending, setPending] = useState(false);

  const addCollectionDebounced = () =>
    debouncer.schedule(
      () => setPending(false),
      () => onAddCollection?.(),
    );

  useEffect(() => {
    const state = api?.getState?.();

    if (!state) {
      // No state available means we're likely in demo mode, so skip checks.
      //  Need a better mock for the api.
      return;
    }

    const collectionModInstalled = isCollectionModPresent(state, collection.slug);
    setCanBeAdded(!collectionModInstalled && isLoggedIn);
  }, [api, collection.slug, pending, isHovered, isLoggedIn]);

  // Hovering a tile is a hint the user is about to install, so make sure the membership the
  // install path reads is current. Mouse movement alone fires this, so it stands down while a
  // recent read already covers it.
  useEffect(() => {
    if (isHovered && isLoggedIn && api?.events) {
      scheduleMembershipRefresh(api, HOVER_REFRESH_FLOOR);
    }
  }, [api, isHovered, isLoggedIn]);

  const addCollection = useCallback(() => {
    if (!pending && canBeAdded && isLoggedIn) {
      setPending(true);
      addCollectionDebounced();
    }
  }, [onAddCollection, canBeAdded, pending, isLoggedIn]);

  // Find the "Easy install" badge (if it exists)
  const easyInstallBadge = collection.badges?.find(
    (badge) => badge.name.toLowerCase() === "easy install",
  );

  return (
    <div
      className={joinClasses(["w-full rounded-md bg-surface-mid", className])}
      data-testid="collection-tile"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div className="flex items-start gap-x-3.5 p-3">
        <Image
          alt={collection.name}
          className="w-full max-w-35 rounded-xs"
          fit="cover"
          imageType="collection"
          src={collection.tileImage?.thumbnailUrl}
        >
          {easyInstallBadge && (
            <Typography
              as="div"
              brand="none"
              className="absolute inset-x-0 bottom-0 z-2 flex h-7 items-center gap-x-1 bg-info-weak px-1.5 text-info-50"
              typographyType="title-xs"
            >
              <Icon filled name="star" size="xs" />

              <span title={easyInstallBadge.description}>{easyInstallBadge.name}</span>
            </Typography>
          )}
        </Image>

        <div className="flex min-w-0 grow flex-col gap-y-1.5">
          <div className="flex flex-col gap-y-1">
            <Typography className="truncate font-semibold wrap-break-word" typographyType="body-lg">
              {collection.name}
            </Typography>

            <Typography appearance="moderate" as="div" typographyType="body-sm">
              <Author avatar={collection.user?.avatar} name={collection.user?.name ?? ""} />
            </Typography>
          </div>

          <div className="flex items-center gap-x-1.5 border-t border-stroke-weak pt-1.5">
            <Typography brand="info" typographyType="body-sm">
              {collection.category?.name}
            </Typography>

            {!!revision.adultContent && (
              <>
                <Bullet />

                <Typography brand="danger" typographyType="body-sm">
                  Adult
                </Typography>
              </>
            )}
          </div>

          <div className="flex items-center gap-x-5 border-t border-stroke-weak pt-1.5">
            <Tooltip
              content={t("Endorsements: {{total}}", {
                total: formatCount({ count: collection.endorsements, language: i18n.language }),
              })}
            >
              <Stat
                data-testid="collection-tile-endorsements"
                icon={{ name: "thumb_up", filled: true }}
              >
                {formatShortCount(collection.endorsements)}
              </Stat>
            </Tooltip>

            <Stat icon={{ name: "hard_drive", filled: true }}>
              {numeral(revision.totalSize).format("0.0 b")}
            </Stat>

            <Stat icon={{ path: nxmMod }}>{numeral(revision.modCount).format("0,0")}</Stat>
          </div>

          <Typography
            appearance="subdued"
            className="line-clamp-3 border-t border-stroke-weak pt-1.5 wrap-break-word"
            typographyType="body-sm"
          >
            {collection.summary}
          </Typography>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-x-2 rounded-b bg-surface-translucent-low px-3 py-2">
        {!canBeAdded || pending ? (
          <Button
            appearance="weak"
            brand="neutral"
            disabled={true}
            leftIcon={!isLoggedIn ? undefined : "check"}
            size="sm"
            title={!isLoggedIn ? "Log in to add collections" : undefined}
          >
            {!isLoggedIn ? "Log in to add" : "Added"}
          </Button>
        ) : (
          <Button size="sm" onClick={addCollection}>
            Add collection
          </Button>
        )}

        <Button
          appearance="weak"
          brand="neutral"
          leftIcon="open_in_new"
          size="sm"
          onClick={onViewPage}
        >
          View page
        </Button>
      </div>
    </div>
  );
};
