import path from "path";

import { getErrorMessageOrDefault, type VortexGameId } from "@vortex/shared";
import type { TFunction } from "i18next";
import * as _ from "lodash";
import * as React from "react";
import { Button as BSButton, ButtonGroup, MenuItem, Panel } from "react-bootstrap";
import { useSelector } from "react-redux";
import type * as Redux from "redux";
import type { ThunkDispatch } from "redux-thunk";
import * as semver from "semver";

import * as bcp47 from "@/bcp47";
import { Button } from "@/ui/components/button/Button";
import { Dropdown } from "@/ui/components/dropdown/Dropdown";
import { DropdownButton as UiDropdownButton } from "@/ui/components/dropdown/DropdownButton";
import { DropdownItem } from "@/ui/components/dropdown/DropdownItem";
import { DropdownItems } from "@/ui/components/dropdown/DropdownItems";
import { NoResults } from "@/ui/components/no_results/NoResults";
import { nxmModOutline } from "@/ui/icon-paths";

import { showDialog } from "../../../actions/notifications";
import CollapseIcon from "../../../controls/CollapseIcon";
import { ComponentEx, connect, translate } from "../../../controls/ComponentEx";
import DropdownButton from "../../../controls/DropdownButton";
import type { DropType } from "../../../controls/Dropzone";
import Dropzone from "../../../controls/Dropzone";
import EmptyPlaceholder from "../../../controls/EmptyPlaceholder";
import FlexLayout from "../../../controls/FlexLayout";
import Icon from "../../../controls/Icon";
import IconBar, { notModernOnly } from "../../../controls/IconBar";
import type { ITableRowAction } from "../../../controls/Table";
import SuperTable from "../../../controls/Table";
import OptionsFilter from "../../../controls/table/OptionsFilter";
import TextFilter from "../../../controls/table/TextFilter";
import { IconButton } from "../../../controls/TooltipControls";
import ZoomableImage from "../../../controls/ZoomableImage";
import type { IActionDefinition } from "../../../types/IActionDefinition";
import type {
  DialogActions,
  DialogType,
  IDialogContent,
  IDialogResult,
} from "../../../types/IDialog";
import type { IState } from "../../../types/IState";
import type { ITableAttribute } from "../../../types/ITableAttribute";
import { knownArchiveExt } from "../../../util/archives";
import { withBatchContext } from "../../../util/BatchContext";
import calculateFolderSize from "../../../util/calculateFolderSize";
import { ProcessCanceled, UserCanceled } from "../../../util/CustomErrors";
import Debouncer from "../../../util/Debouncer";
import { log } from "../../../util/log";
import * as selectors from "../../../util/selectors";
import { getSafe } from "../../../util/storeHelper";
import {
  batchDispatch,
  bytesToString,
  isFilenameValid,
  toPromise,
  truthy,
} from "../../../util/util";
import { Page } from "../../../views/components/Page/Page";
import { PageContent } from "../../../views/components/Page/PageContent";
import { PageHeader } from "../../../views/components/Page/PageHeader";
import { PageScroll } from "../../../views/components/Page/PageScroll";
import MainPage from "../../../views/MainPage";
import getDownloadGames from "../../download_management/util/getDownloadGames";
import { getGame } from "../../gamemode_management/util/getGame";
import { nexusGameId } from "../../nexus_integration/util/convertGameId";
import { nexusModPageUrl } from "../../nexus_integration/util/nexus_urls/nexusUrls";
import { setModEnabled, setModsEnabled } from "../../profile_management/actions/profiles";
import type { IProfileMod } from "../../profile_management/types/IProfile";
import { removeMod, setModAttribute } from "../actions/mods";
import { setShowModDropzone } from "../actions/settings";
import { ModsDropTarget } from "../components/mods_drop_target/ModsDropTarget";
import { ModsTableSwitch } from "../components/mods_table_switch/ModsTableSwitch";
import { ModsToolbar } from "../components/mods_toolbar/ModsToolbar";
import { useModsTableData } from "../hooks/use_mods_table_data/useModsTableData.hook";
import { DOWNLOAD_TIME, ENABLED_TIME, INSTALL_TIME } from "../modAttributes";
import getText from "../texts";
import type { IInstallOptions } from "../types/IInstallOptions";
import type { IMod } from "../types/IMod";
import type { IModProps } from "../types/IModProps";
import type { IModSource } from "../types/IModSource";
import combineMods from "../util/combine";
import filterModInfo from "../util/filterModInfo";
import { finishedDownloads } from "../util/finished_downloads/finishedDownloads";
import groupMods from "../util/modGrouping";
import modName from "../util/modName";
import type { IModsTableData } from "../util/mods_table_data/modsTableData";
import type { UpdateState } from "../util/modUpdateState";
import modUpdateState, { isIdValid } from "../util/modUpdateState";
import updateState from "../util/modUpdateState";
import { removeMods } from "../util/removeMods";
import VersionFilter from "../util/VersionFilter";
import Author from "./Author";
import CheckModVersionsButton from "./CheckModVersionsButton";
import Description from "./Description";
import InstallArchiveButton from "./InstallArchiveButton";
import VersionChangelogButton from "./VersionChangelogButton";
import VersionIconButton from "./VersionIconButton";

type IModWithState = IMod & IProfileMod;

interface IVersionOptionProps {
  t: TFunction;
  modId: string;
  altId: string;
  mod: IModWithState;
  onRemove: (modId: string) => void;
}

class VersionOption extends React.PureComponent<IVersionOptionProps, {}> {
  public render(): JSX.Element {
    const { t, modId, altId, mod } = this.props;
    if (mod === undefined) {
      return null;
    }

    const variant = getSafe(mod.attributes, ["variant"], undefined);

    return (
      <a className="version-option">
        <div>
          {getSafe(mod.attributes, ["version"], "")}

          {variant !== undefined ? ` (${variant})` : ` (${t("default")})`}
        </div>

        <IconButton
          className="btn-embed"
          icon="remove"
          id={`btn-remove-${modId}-${altId}`}
          tooltip={t("remove")}
          onClick={this.remove}
        />
      </a>
    );
  }

  private remove = (evt) => {
    evt.preventDefault();
    this.props.onRemove(this.props.altId);
  };
}

interface IBaseProps {
  globalOverlay: JSX.Element;
  modSources: IModSource[];
  onDropNonArchiveFiles: (filePaths: string[]) => void;
  // passed by MainPageContainer to pages registered with `newLayout`
  active?: boolean;
  pageId?: string;
  /** The mods as the new table lists them, kept up to date; unset while it isn't shown. */
  tableData?: IModsTableData;
}

interface IConnectedProps extends IModProps {
  gameMode: VortexGameId;
  profileId: string;
  language: string;
  installPath: string;
  downloadPath: string;
  showDropzone: boolean;
  autoInstall: boolean;
  useModernLayout: boolean;
  // some mod actions are not allowed while installing dependencies/collections
  //  e.g. combining a mod with other patch mods while the collection is still installing.
  suppressModActions: boolean;
}

interface IActionProps {
  onSetModAttribute: (gameMode: string, modId: string, attributeId: string, value: any) => void;
  onSetModsEnabled: (profileId: string, modIds: string[], enabled: boolean) => void;
  onShowDialog: (
    type: DialogType,
    title: string,
    content: IDialogContent,
    actions: DialogActions,
  ) => Promise<IDialogResult>;
  onRemoveMods: (gameMode: string, modIds: string[]) => void;
  onShowDropzone: (show: boolean) => void;
}

type IProps = IBaseProps & IConnectedProps & IActionProps;

interface IComponentState {
  modsWithState: { [id: string]: IModWithState };
  groupedMods: { [id: string]: IModWithState[] };
  primaryMods: { [id: string]: IModWithState };
  tableFooter: HTMLElement | null;
}

const nop = () => null;

/**
 * displays the list of mods installed for the current game.
 *
 */
class ModList extends ComponentEx<IProps, IComponentState> {
  private modActions: ITableRowAction[];
  private modEnabledAttribute: ITableAttribute;
  private modNameAttribute: ITableAttribute;
  private modPictureAttribute: ITableAttribute;
  private modVersionAttribute: ITableAttribute;
  private modVersionDetailAttribute: ITableAttribute;
  private modRevisionDetailAttribute: ITableAttribute;
  private modVariantDetailAttribute: ITableAttribute;
  private modArchiveNameAttribute: ITableAttribute;
  private modSizeAttribute: ITableAttribute;
  private modAuthorAttribute: ITableAttribute<IModWithState>;
  private mAttributes: ITableAttribute[];
  /** The classic toolbar's own buttons, which it takes as `staticElements`. */
  private staticButtons: IActionDefinition[];
  private mUpdateDebouncer: Debouncer<[IProps]>;
  private mLastUpdateProps: IModProps = {
    mods: {},
    modState: {},
    downloads: {},
  };
  private mIsMounted: boolean = false;
  /** The classic table's last mods, put back should its rebuild fail on coming back to it. */
  private mClassicGroupedMods: { [id: string]: IModWithState[] } | undefined;

  /** Every mod with its state: the new table's, kept up to date, or the rebuilt ones. */
  private get modsWithState() {
    return this.props.tableData?.modsWithState ?? this.state.modsWithState;
  }

  /** Each mod's versions, by the id of the one shown. */
  private get groupedMods() {
    return this.props.tableData?.groupedMods ?? this.state.groupedMods;
  }

  /** The version shown of each mod. */
  private get primaryMods() {
    return this.props.tableData?.primaryMods ?? this.state.primaryMods;
  }
  private mRef: Element;

  constructor(props: IProps) {
    super(props);

    this.initAttributes();

    this.modActions = [
      {
        icon: "checkbox-checked",
        title: "Enable",
        action: this.enableSelected,
        singleRowAction: false,
      },
      {
        icon: "checkbox-unchecked",
        title: "Disable",
        action: this.disableSelected,
        singleRowAction: false,
      },
      {
        icon: "delete",
        title: "Remove",
        action: this.removeSelected,
        condition: (instanceId) =>
          typeof instanceId === "string"
            ? ["downloaded", "installed"].indexOf(this.modsWithState[instanceId].state) !== -1
            : true,
        hotKey: { code: 46 },
        // remove is usually the default option for the menu, please put stuff above
        // it only if it really makes more sense as the default
        position: 5,
      },
      {
        icon: "delete",
        title: "Remove related",
        action: this.removeRelated,
        condition: () => this.groupedMods !== undefined,
        singleRowAction: true,
        multiRowAction: false,
      },
      {
        component: CheckModVersionsButton,
        title: "Check for Update",
        condition: (instanceId) => {
          const { mods } = this.props;
          if (typeof instanceId === "string") {
            return mods[instanceId] !== undefined;
          } else {
            return instanceId.find((id) => mods[id] !== undefined) !== undefined;
          }
        },
        props: () => ({ selectionOnly: true }),
      },
      {
        icon: "start-install",
        title: "Install",
        action: this.install,
        condition: this.conditionNotInstalled,
        position: 50,
      },
      {
        icon: "start-install",
        title: "Unpack (as-is)",
        action: this.installAsIs,
        condition: this.conditionNotInstalled,
        position: 55,
      },
      {
        icon: "start-install",
        title: "Reinstall",
        action: this.reinstall,
        condition: (instanceId: string | string[]) => {
          if (this.conditionNotInstalled(instanceId)) {
            return false;
          }
          const cond = (id: string) =>
            this.props.mods[id] !== undefined && truthy(this.props.mods[id].archiveId);
          const res: boolean =
            typeof instanceId === "string" ? cond(instanceId) : instanceId.find(cond) !== undefined;
          return res ? true : this.props.t("No associated archive.");
        },
        position: 60,
      },
      {
        icon: "merge",
        title: "Combine",
        condition: this.canBeCombined,
        action: this.combine,
        multiRowAction: true,
        singleRowAction: false,
        position: 70,
      },
    ];

    this.staticButtons = [
      {
        component: InstallArchiveButton,
        position: 25,
        props: () => ({}),
      },
      {
        component: CheckModVersionsButton,
        position: 50,
        props: () => ({ groupedMods: this.groupedMods }),
      },
    ];

    this.mAttributes = [
      this.modPictureAttribute,
      this.modEnabledAttribute,
      this.modNameAttribute,
      this.modVersionAttribute,
      this.modAuthorAttribute,
      this.modArchiveNameAttribute,
      this.modVersionDetailAttribute,
      this.modRevisionDetailAttribute,
      this.modVariantDetailAttribute,
      this.modSizeAttribute,
      INSTALL_TIME(() => this.context.api.locale()),
      ENABLED_TIME(() => this.context.api.locale()),
      DOWNLOAD_TIME(() => this.context.api),
    ].map((attr, idx) => ({ ...attr, position: (idx + 1) * 10 }));

    this.mUpdateDebouncer = new Debouncer((newProps) => {
      this.updateModsWithState(newProps).then(() => null);
      return null;
    }, 500);

    this.initState({
      modsWithState: {},
      // None for the classic table while the new one shows, so it shows nothing until it's built.
      groupedMods: props.tableData ? undefined : {},
      primaryMods: {},
      tableFooter: null,
    });
  }

  public componentDidMount() {
    this.mIsMounted = true;
    if (!this.props.tableData) {
      this.updateModsWithState(this.props).then(() => this.forceUpdate());
    }
  }

  public setBoundsRef = (ref: Element) => {
    if (ref !== null) {
      this.mRef = ref;
      this.forceUpdate();
    }
  };

  public setTableFooterRef = (ref: HTMLDivElement | null) => {
    if (ref !== this.state.tableFooter) {
      this.nextState.tableFooter = ref;
    }
  };

  public componentWillUnmount() {
    this.mIsMounted = false;
  }

  public componentDidUpdate(prevProps: IProps) {
    // The new table's mods are built as the store changes, without waiting for a pause. The
    // classic table's are dropped as it takes over, as they aren't rebuilt meanwhile: coming back,
    // it shows nothing until they are, rather than mounting once with mods since changed. A
    // rebuild already running as it takes over still lands, and shows until the next one does.
    if (this.props.tableData) {
      if (!prevProps.tableData) {
        this.mUpdateDebouncer.clear();
        this.mClassicGroupedMods = this.state.groupedMods;
        this.nextState.groupedMods = undefined;
      }
      return;
    }
    // Back to the classic table: its mods are rebuilt at once, not after a pause. Should that
    // fail, its last ones come back, if it had any; with none, the page stays blank.
    if (prevProps.tableData) {
      void this.updateModsWithState(this.props)
        .catch((err: unknown) => {
          log("error", "Couldn't list the mods for the classic table", {
            error: getErrorMessageOrDefault(err),
          });
          this.nextState.groupedMods = this.mClassicGroupedMods;
        })
        .then(() => this.forceUpdate());
      return;
    }
    if (
      prevProps.gameMode !== this.props.gameMode ||
      prevProps.mods !== this.props.mods ||
      prevProps.modState !== this.props.modState ||
      prevProps.downloads !== this.props.downloads ||
      prevProps.showDropzone !== this.props.showDropzone
    ) {
      this.mUpdateDebouncer.schedule(undefined, this.props);
    }
  }

  public render(): JSX.Element {
    const { gameMode, useModernLayout } = this.props;

    if (gameMode === undefined) {
      // shouldn't happen
      return null;
    }

    if (this.groupedMods === undefined) {
      return null;
    }

    return useModernLayout ? this.renderPage() : this.renderClassicPage();
  }

  /**
   * The page as the new UI draws it: its own chrome, a table running to the edges under a
   * sticky header, and a footer below the table rather than over it.
   */
  private renderPage(): JSX.Element {
    const { t, modSources } = this.props;

    let content: JSX.Element;

    if (Object.keys(this.primaryMods).length === 0) {
      content = (
        <NoResults
          className="my-auto"
          icon={{ path: nxmModOutline }}
          message={t("But don't worry, I know a place...")}
          title={t("You don't have any installed mods")}
        >
          {this.renderGetMods(modSources)}
        </NoResults>
      );
    } else {
      content = (
        <ModsTableSwitch
          legacy={
            <SuperTable
              edgeToEdge
              stickyHeader
              actions={this.modActions}
              data={this.primaryMods}
              detailsTitle={t("Mod Attributes")}
              footerContainer={this.state.tableFooter}
              staticElements={this.mAttributes}
              tableId="mods"
            >
              <div id="more-mods-container">{this.renderMoreMods(modSources)}</div>
            </SuperTable>
          }
          mods={this.primaryMods}
          alternatives={this.groupedMods}
          rowActions={this.modActions}
          onSelectVersion={this.selectVersionFromTable}
          onSetModsEnabled={this.setModsEnabledFromTable}
        />
      );
    }

    return (
      <Page active={this.props.active} pageId={this.props.pageId} scrollable={false}>
        <ModsDropTarget onDropFiles={this.dropModFiles}>
          <PageHeader
            isFullWidth
            pictogramName="mod"
            subtitle={t("Manage the mods installed for this game.")}
            title={t("Mods")}
          >
            <ModsToolbar t={t} />
          </PageHeader>

          <PageScroll isFullWidth className="flex min-h-full flex-col gap-y-4">
            <div className="mod-list-container flex flex-1 flex-col" ref={this.setBoundsRef}>
              {content}
            </div>
          </PageScroll>

          <PageContent isFullWidth>
            <div ref={this.setTableFooterRef} />
          </PageContent>
        </ModsDropTarget>
      </Page>
    );
  }

  /**
   * The page as the classic UI draws it, which is as it always did: the toolbar in the
   * chrome's own header, a panelled table, the footer inside it. The page is registered
   * registered so that `newLayout` resolves false here, which is what gets it the legacy
   * wrappers this needs — the header is a portal into one of them.
   */
  private renderClassicPage(): JSX.Element {
    const { t, modSources, showDropzone } = this.props;

    let content: JSX.Element;

    if (Object.keys(this.primaryMods).length === 0) {
      // for some reason I can't use the <Panel> control, it ends up
      // having no body
      content = (
        <div className="panel">
          <div className="panel-body">
            <EmptyPlaceholder
              fill={true}
              icon="folder-download"
              subtext={this.renderMoreModsLink(modSources)}
              text={t("You don't have any installed mods")}
            />
          </div>
        </div>
      );
    } else {
      content = (
        <Panel>
          <Panel.Body>
            <SuperTable
              actions={this.modActions}
              data={this.primaryMods}
              detailsTitle={t("Mod Attributes")}
              staticElements={this.mAttributes}
              tableId="mods"
            >
              <div id="more-mods-container">{this.renderMoreMods(modSources)}</div>
            </SuperTable>
          </Panel.Body>
        </Panel>
      );
    }

    return (
      <MainPage domRef={this.setBoundsRef}>
        <MainPage.Header>
          {/* Manage Rules is registered once for each toolbar: a flashing button here, a
              plain action with a count on the new one. This bar drops the new one's half. */}
          <IconBar
            className="menubar"
            filter={notModernOnly}
            group="mod-icons"
            staticElements={this.staticButtons}
            t={t}
          />
        </MainPage.Header>

        <MainPage.Body>
          <FlexLayout type="column">
            <FlexLayout.Flex className="mod-list-container">{content}</FlexLayout.Flex>

            <FlexLayout.Fixed className="mod-drop-container">
              <Panel className="mod-drop-panel" expanded={showDropzone} onToggle={nop}>
                <Panel.Collapse>
                  <Panel.Body>
                    <Dropzone
                      accept={["files"]}
                      clickable={false}
                      drop={this.dropMod}
                      icon="folder-download"
                    />
                  </Panel.Body>
                </Panel.Collapse>

                <CollapseIcon
                  position="topright"
                  visible={showDropzone}
                  onClick={this.toggleDropzone}
                />
              </Panel>
            </FlexLayout.Fixed>
          </FlexLayout>
        </MainPage.Body>
      </MainPage>
    );
  }

  /** The sources that offer somewhere to go and are willing to be shown right now. */
  private browsableSources(sources: IModSource[]): IModSource[] {
    return sources.filter((source) => {
      if (source.onBrowse === undefined) {
        return false;
      }
      if (source.options?.condition === undefined) {
        return true;
      }
      return source.options.condition();
    });
  }

  /** The classic empty state's "I know a place..." link, or a menu when there are several. */
  private renderMoreModsLink(sources: IModSource[]): JSX.Element {
    const { t } = this.props;

    const browsable = this.browsableSources(sources);
    const text = t("But don't worry, I know a place...");

    if (browsable.length === 1) {
      return <a onClick={this.getMoreMods}>{text}</a>;
    }

    return (
      <DropdownButton bsStyle="link" container={this.mRef} id="btn-more-mods" title={text}>
        {browsable.map(this.renderModSource)}
      </DropdownButton>
    );
  }

  private renderMoreMods(sources: IModSource[]): JSX.Element {
    const { t } = this.props;

    const filtered = this.browsableSources(sources);

    const onGetMoreMods = () => {
      this.context.api.events.emit("analytics-track-click-event", "Mods", "Get more mods");
      if (filtered.length === 1) {
        filtered[0].onBrowse();
      }
    };

    if (filtered.length === 1) {
      return (
        <BSButton id="btn-more-mods" onClick={onGetMoreMods}>
          {this.sourceIcon(filtered[0])}

          {t("Get more mods")}
        </BSButton>
      );
    }

    return (
      <DropdownButton
        container={this.mRef}
        id="btn-more-mods"
        title={t("Get more mods")}
        onClick={onGetMoreMods}
      >
        {filtered.map(this.renderModSource)}
      </DropdownButton>
    );
  }

  /**
   * The empty state's way out: the one place that sells mods for this game, or a menu
   * of them where more than one offers to. Named for the game, since a page that has
   * nothing to show is a poor place to be vague about what it would be showing.
   */
  private renderGetMods(sources: IModSource[]): JSX.Element {
    const { gameMode, t } = this.props;

    const filtered = this.browsableSources(sources);

    if (filtered.length === 0) {
      return null;
    }

    const game = getGame(gameMode);
    const gameName = game?.shortName ?? game?.name;
    const label =
      gameName === undefined
        ? t("Get more mods")
        : t("Get {{game}} mods", { replace: { game: gameName } });

    if (filtered.length === 1) {
      return (
        <Button leftIcon="open_in_new" onClick={this.getMoreMods}>
          {label}
        </Button>
      );
    }

    return (
      <Dropdown>
        <UiDropdownButton rightIcon="keyboard_arrow_down">{label}</UiDropdownButton>

        <DropdownItems>
          {filtered.map((source) => (
            <DropdownItem key={source.id} onClick={source.onBrowse}>
              {source.name}
            </DropdownItem>
          ))}
        </DropdownItems>
      </Dropdown>
    );
  }

  private sourceIcon(source: IModSource) {
    return source.options !== undefined && source.options.icon !== undefined ? (
      <Icon name={source.options.icon} />
    ) : null;
  }

  private renderModSource = (source: IModSource) => {
    return (
      <MenuItem key={source.id} onSelect={source.onBrowse}>
        {this.sourceIcon(source)}

        {source.name}
      </MenuItem>
    );
  };

  private getMoreMods = () => {
    const browseable = this.props.modSources.find((iter) => iter.onBrowse !== undefined);
    if (browseable !== undefined) {
      browseable.onBrowse();
    }
    this.context.api.events.emit("analytics-track-click-event", "Collections", "Add mods - empty");
  };

  private calcVersion = (mod: IModWithState): string => {
    const { t } = this.props;
    const version = getSafe(mod.attributes, ["version"], undefined);
    const equalMods = this.groupedMods[mod.id];
    if (equalMods !== undefined && equalMods.length > 1) {
      return version + " (" + t("{{ count }} more", { count: equalMods.length - 1 }) + ")";
    } else {
      return version;
    }
  };

  private renderVersion = (mod: IModWithState): JSX.Element => {
    const { downloads, downloadPath, mods, t, gameMode } = this.props;
    const equalMods = this.groupedMods[mod.id];
    const alternatives = equalMods !== undefined ? equalMods.map((iter) => iter.id) : [mod.id];

    const updateState = modUpdateState(mod.attributes);

    const variant = getSafe(mod.attributes, ["variant"], undefined);

    const versionDropdown =
      alternatives.length > 1 ? (
        <DropdownButton
          className="dropdown-version"
          container={this.mRef}
          id={`version-dropdown-${mod.id}`}
          title={
            (getSafe(mod.attributes, ["version"], undefined) || "") +
            (variant !== undefined ? ` (${variant})` : ` (${t("default")})`)
          }
        >
          {alternatives.map((altId) => this.renderVersionOptions(mod.id, altId))}
        </DropdownButton>
      ) : null;

    return (
      <div className={"mod-update " + this.updateClass(updateState, isIdValid(mod))}>
        {alternatives.length === 1 ? getSafe(mod.attributes, ["version"], null) : null}

        <ButtonGroup className="btngroup-version" id={`btngroup-${mod.id}`}>
          {versionDropdown}

          <VersionIconButton
            downloadPath={downloadPath}
            downloads={downloads}
            gameMode={gameMode}
            mod={mod}
            mods={mods}
            state={updateState}
            t={t}
          />

          <VersionChangelogButton mod={mod} t={t} />
        </ButtonGroup>
      </div>
    );
  };

  private updateClass(state: UpdateState, valid: boolean) {
    if (!valid) {
      return "invalid";
    }

    switch (state) {
      case "bug-update":
        return "bug";
      case "bug-update-site":
        return "bug";
      case "bug-disable":
        return "ban";
      case "update":
        return "download";
      case "update-site":
        return "warning";
      default:
        return "default";
    }
  }

  private renderVersionOptions(modId: string, altId: string): JSX.Element {
    const { t } = this.props;
    return (
      <li
        data-altid={altId}
        data-modid={modId}
        key={altId}
        role="presentation"
        onClick={this.selectVersionClick}
      >
        <VersionOption
          altId={altId}
          key={altId}
          mod={this.modsWithState[altId]}
          modId={modId}
          t={t}
          onRemove={this.removeSelectedMod}
        />
      </li>
    );
  }

  private initAttributes() {
    let lang: string;
    let collator: Intl.Collator;

    this.modNameAttribute = {
      id: "name",
      name: "Mod Name",
      description: "Name of the mod",
      icon: "quote-left",
      calc: (mod) => modName(mod),
      isExtensible: true,
      placement: "both",
      isToggleable: false,
      edit: {
        readOnly: (mod: IModWithState) => mod.state === "downloaded",
        onChangeValue: (mod: IModWithState, value: any) =>
          this.props.onSetModAttribute(this.props.gameMode, mod.id, "customFileName", value),
      },
      isSortable: true,
      isDefaultFilter: true,
      isDefaultSort: true,
      filter: new TextFilter(true),
      position: 25,
      sortFunc: (lhs: string, rhs: string, locale: string): number => {
        if (collator === undefined || locale !== lang) {
          lang = locale;
          collator = bcp47.getCollator(locale);
        }
        return collator.compare(lhs, rhs);
      },
    };

    this.modPictureAttribute = {
      id: "picture",
      description: "A picture provided by the author",
      customRenderer: (mod: IModWithState, detail: boolean, t: TFunction) => {
        const long = getSafe(mod, ["attributes", "description"], "");
        const short = getSafe(mod, ["attributes", "shortDescription"], "");

        const url = getSafe(mod, ["attributes", "pictureUrl"], undefined);
        return (
          <ZoomableImage className="mod-picture" url={url}>
            <Description
              installed={mod.state === "installed"}
              isFromAdultContent={mod.attributes?.adultContent}
              long={long}
              modId={mod.id}
              short={short}
              source={mod.attributes?.source}
              startEditDescription={this.editDescription}
              t={t}
              websiteUrl={this.modPageUrl(mod)}
            />
          </ZoomableImage>
        );
      },
      calc: (mod) => getSafe(mod.attributes, ["pictureUrl"], ""),
      placement: "detail",
      edit: {},
    };

    this.modEnabledAttribute = {
      id: "enabled",
      name: "Status",
      description: "Is mod enabled in current profile",
      icon: "check-o",
      calc: (mod: IModWithState) => {
        if (mod.state === "downloaded") {
          return getSafe(mod.attributes, ["wasInstalled"], false)
            ? "Uninstalled"
            : "Never Installed";
        } else if (mod.state === "installing") {
          return "Installing";
        }
        return mod.enabled === true ? "Enabled" : "Disabled";
      },
      position: 5,
      placement: "table",
      isToggleable: false,
      edit: {
        inline: true,
        choices: () => [
          { key: "enabled", text: "Enabled", icon: "toggle-enabled" },
          { key: "disabled", text: "Disabled", icon: "toggle-disabled" },
          {
            key: "uninstalled",
            text: "Uninstalled",
            icon: "toggle-uninstalled",
          },
          {
            key: "neverinstalled",
            text: "Never Installed",
            icon: "toggle-uninstalled",
            visible: false,
          },
          {
            key: "installing",
            text: "Installing",
            icon: "spinner",
            visible: false,
          },
        ],
        onChangeValue: this.changeModEnabled,
      },
      noShrink: true,
      isSortable: false,
      isGroupable: true,
      filter: new OptionsFilter(
        [
          { value: true, label: this.props.t("Enabled") },
          { value: false, label: this.props.t("Disabled") },
          { value: null, label: this.props.t("Uninstalled") },
        ],
        true,
      ),
    };

    this.modArchiveNameAttribute = {
      id: "archiveName",
      name: "Archive Name",
      description: "The name of the archive used to install this mod",
      help: getText("archivename", this.props.t),
      calc: (mod: IModWithState) => {
        const download = this.props.downloads[mod.archiveId];
        return download?.localPath !== undefined ? download.localPath : "";
      },
      placement: "both",
      isToggleable: true,
      isGroupable: true,
      isDefaultVisible: false,
      isSortable: true,
      filter: new TextFilter(true),
      edit: {},
    };

    this.modVersionDetailAttribute = {
      id: "versionDetail",
      name: "Version",
      description: "File version (according to the author)",
      help: getText("version", this.props.t),
      icon: "cake",
      calc: (mod: IModWithState) =>
        mod.type !== "collection" ? getSafe(mod.attributes, ["version"], "") : undefined,
      placement: "detail",
      isToggleable: false,
      edit: {
        readOnly: (mod: IModWithState) => mod.state === "downloaded",
        validate: (input: string) => (semver.valid(input) ? "success" : "warning"),
        onChangeValue: (mod: IModWithState, value: any) =>
          this.props.onSetModAttribute(this.props.gameMode, mod.id, "version", value),
      },
      isSortable: false,
    };

    this.modRevisionDetailAttribute = {
      id: "revisionDetail",
      name: "Revision",
      description: "Collection revision",
      help: getText("version", this.props.t),
      icon: "cake",
      calc: (mod: IModWithState) =>
        mod.type === "collection" ? getSafe(mod.attributes, ["version"], "") : undefined,
      placement: "detail",
      isToggleable: false,
      edit: {},
      isSortable: false,
    };

    this.modVersionAttribute = {
      id: "version",
      name: "Version",
      description: "File version (according to the author)",
      icon: "cake",
      calc: this.calcVersion,
      customRenderer: this.renderVersion,
      placement: "table",
      isToggleable: true,
      isVolatile: true,
      edit: {},
      isSortable: false,
      isGroupable: (mod: IModWithState, t: TFunction) => {
        if (mod === undefined) {
          return "";
        }
        const state = modUpdateState(mod.attributes);
        if (state === "current") {
          return t("Up-to-date");
        } else {
          return t("Update available");
        }
      },
      filter: new VersionFilter(),
    };

    this.modVariantDetailAttribute = {
      id: "variantDetail",
      name: "Variant",
      description: "File variant",
      help: getText("variant", this.props.t),
      calc: (mod: IModWithState) => getSafe(mod.attributes, ["variant"], ""),
      placement: "detail",
      isToggleable: false,
      edit: {
        readOnly: (mod: IModWithState) => mod.state === "downloaded",
        validate: (input: string) =>
          input.length === 0 || isFilenameValid(input) ? "success" : "error",
        onChangeValue: (mod: IModWithState, value: any) =>
          this.props.onSetModAttribute(this.props.gameMode, mod.id, "variant", value),
      },
      isSortable: false,
    };

    this.modSizeAttribute = {
      id: "modSize",
      name: "Mod Size",
      description: "The total size of the mod",
      icon: "chart-bars",
      customRenderer: (mod: IModWithState) => {
        if (mod.state !== "installed") {
          const download = this.props.downloads?.[mod.archiveId];
          return <>{download?.size !== undefined ? bytesToString(download.size) : "???"}</>;
        }
        const value =
          mod.attributes.modSize !== undefined
            ? bytesToString(mod.attributes.modSize)
            : "Calculate";
        return (
          <a
            className="control-label"
            data-modid={mod.id}
            title="Click to calculate"
            onClick={this.setModSize}
          >
            {value}
          </a>
        );
      },
      calc: (mod: IModWithState) => {
        if (mod.state !== "installed") {
          const download = this.props.downloads?.[mod.archiveId];
          return download?.size ?? -1;
        }
        return mod.attributes?.modSize ?? -1;
      },
      placement: "table",
      isDefaultVisible: false,
      isToggleable: true,
      edit: {},
      isSortable: true,
    };

    this.modAuthorAttribute = {
      id: "author",
      name: "Author",
      description: "Author of the mod",
      icon: "author",
      calc: (mod) => {
        const authors = new Set<string>();
        if (mod.attributes?.author !== undefined) {
          authors.add(mod.attributes.author);
        }
        if (mod.attributes?.uploader !== undefined) {
          authors.add(mod.attributes.uploader);
        }
        return Array.from(authors).join(" & ");
      },
      customRenderer: (mod: IModWithState, detailCell: boolean, t: TFunction) =>
        detailCell ? (
          <Author gameId={this.props.gameMode} mod={mod} t={t} />
        ) : (
          <>{mod.attributes?.author || ""}</>
        ),
      placement: "both",
      isToggleable: true,
      isGroupable: true,
      isDefaultVisible: false,
      isSortable: true,
      filter: new TextFilter(true),
      sortFunc: (lhs: string, rhs: string) =>
        lhs.localeCompare(rhs, this.props.language, { caseFirst: "false" }),
      edit: {},
    };
  }

  private setModSize = (evt: React.MouseEvent<any>) => {
    const modId = evt.currentTarget.getAttribute("data-modid");
    const api = this.context.api;
    const stagingFolder = this.props.installPath;
    const mod = this.props.mods[modId];
    if (mod === undefined) {
      return Promise.resolve();
    }
    const modPath = path.join(stagingFolder, mod.installationPath);
    return calculateFolderSize(modPath)
      .then((totalSize) => {
        api.store.dispatch(setModAttribute(this.props.gameMode, mod.id, "modSize", totalSize));
        return Promise.resolve();
      })
      .catch((err) => {
        return Promise.resolve();
      });
  };

  private updateModsWithState(newProps: IProps): Promise<void> {
    const { gameMode } = newProps;
    let changed = false;
    const newModsWithState: { [modId: string]: IModWithState } = {};

    const installedIds = new Set<string>();
    const oldProps = this.mLastUpdateProps;

    // update mods as necessary
    Object.keys(newProps.mods).forEach((modId) => {
      installedIds.add(newProps.mods[modId].archiveId);
      if (
        oldProps.mods[modId] !== newProps.mods[modId] ||
        oldProps.modState[modId] !== newProps.modState[modId]
      ) {
        newModsWithState[modId] = {
          ...newProps.mods[modId],
          enabled: false, // ensure we have an enabled-state even when no state is stored
          // for the mod
          ...newProps.modState[modId],
        };
        changed = true;
      } else {
        newModsWithState[modId] = this.state.modsWithState[modId];
      }
    });

    // insert downloads. Since this requires deriving mod attributes from
    // the source-specific data we need to do this asynchronously although
    // we expect all attributes to be available instantaneous.
    return Promise.all(
      Object.keys(newProps.downloads).map((archiveId) => {
        if (
          getDownloadGames(newProps.downloads[archiveId]).indexOf(gameMode) !== -1 &&
          newProps.downloads[archiveId].state === "finished" &&
          !installedIds.has(archiveId)
        ) {
          if (
            oldProps.downloads[archiveId] === newProps.downloads[archiveId] &&
            this.state.modsWithState[archiveId] !== undefined
          ) {
            newModsWithState[archiveId] = this.state.modsWithState[archiveId];
            return;
          }
          return filterModInfo(
            {
              download: newProps.downloads[archiveId],
              meta: newProps.downloads[archiveId]?.modInfo?.meta,
            },
            undefined,
          ).then((info) => ({ archiveId, info }));
        } else {
          return Promise.resolve(undefined);
        }
      }),
    ).then((modAttributes: Array<{ archiveId: string; info: any }>) => {
      modAttributes
        .filter((attribute) => attribute !== undefined)
        .forEach((mod) => {
          const download = newProps.downloads[mod.archiveId];
          // complete attributes that we don't otherwise find for downloads
          newModsWithState[mod.archiveId] = {
            id: mod.archiveId,
            state: "downloaded",
            archiveId: mod.archiveId,
            type: "",
            installationPath: undefined,
            enabled: null,
            enabledTime: 0,
            attributes: {
              ...mod.info,
              installTime: download.fileTime,
              wasInstalled: download.installed !== undefined,
            },
          };
          changed = true;
        });

      // if the new mod list is a subset of the old one (including the empty set)
      // the above check wouldn't notice that change
      if (
        !changed &&
        (this.state.modsWithState === undefined ||
          !_.isEqual(Object.keys(newModsWithState), Object.keys(this.state.modsWithState)))
      ) {
        changed = true;
      }

      if (changed || this.state.groupedMods === undefined) {
        this.updateModGrouping(newModsWithState);
      }

      // assign only after mod grouping is updated so these don't go out of sync
      this.nextState.modsWithState = newModsWithState;
      this.mLastUpdateProps = newProps;
      return null;
    });
  }

  private cycleModState(modId: string) {
    if (this.modsWithState[modId].state === "downloaded") {
      // cycle from "not installed" -> "disabled"
      this.context.api.events.emit("start-install-download", modId);
    } else {
      // enabled and disabled toggle to each other so the toggle
      // will never remove the mod
      const newState = this.modsWithState[modId].enabled !== true;
      this.setModsEnabled([modId], newState);
    }
  }

  private setModState(
    profileId: string,
    modId: string,
    value: string,
    onSetModEnabled: (modId: string, value: boolean) => void,
  ): Promise<void> {
    const { gameMode } = this.props;
    const { modsWithState } = this;
    if (modsWithState[modId] === undefined) {
      return;
    }
    // direct selection
    if (value === "uninstalled") {
      // selected "not installed"
      if (modsWithState[modId].state !== "downloaded") {
        return removeMods(this.context.api, gameMode, [modId])
          .then(() => null)
          .catch((err) => {
            if (err instanceof UserCanceled) {
              return;
            }
            if (err instanceof ProcessCanceled) {
              this.context.api.sendNotification({
                id: "cant-remove-mod",
                type: "warning",
                title: 'Failed to remove "{{modName}}"',
                message: err.message,
                replace: {
                  modName: modName(modsWithState[modId]),
                },
              });
              return;
            }
            // Activation store can potentially provide an err.allowReport value
            //  if/when the manifest is corrupted - we're going to suppress the
            //  report button for that use case.
            this.context.api.showErrorNotification("Failed to set mod to uninstalled", err, {
              allowReport: (err as { allowReport?: boolean })?.allowReport !== false,
            });
          });
      }
    } else if (modsWithState[modId].state === "downloaded") {
      // selected "enabled" or "disabled" from "not installed" so first the mod
      // needs to be installed
      return new Promise((resolve) => {
        this.context.api.events.emit("start-install-download", modId, false, (err, id) => {
          if (err === null && value === "enabled") {
            this.setModsEnabled([id], true);
          }
          resolve();
        });
      });
    } else {
      // selected "enabled" or "disabled" from the other one
      this.setModsEnabled([modId], value === "enabled");
    }

    return Promise.resolve();
  }

  private changeModEnabled = (mod: IModWithState, value: any) => {
    const { profileId } = this.props;

    if (
      this.modsWithState[mod.id] === undefined ||
      this.modsWithState[mod.id].state === "installing"
    ) {
      // can't change state while installing
      return;
    }

    if (value === undefined) {
      this.cycleModState(mod.id);
    } else {
      this.setModState(profileId, mod.id, value, (modId: string, enabled: boolean) =>
        this.setModsEnabled([modId], enabled),
      );
    }
  };

  private updateModGrouping(modsWithState) {
    const modList = Object.keys(modsWithState).reduce((accum, key) => {
      const mod = modsWithState[key];
      if (mod) {
        accum.push(mod);
      }
      return accum;
    }, []);
    const grouped = groupMods(modList, {
      groupBy: "file",
      multipleEnabled: false,
    });

    const groupedMods = grouped.reduce((prev: { [id: string]: IModWithState[] }, value) => {
      prev[value[0].id] = value;
      return prev;
    }, {});

    this.nextState.primaryMods = Object.keys(groupedMods).reduce(
      (prev: { [id: string]: IModWithState }, value) => {
        const prim = groupedMods[value][0];
        prev[value] = prim;
        return prev;
      },
      {},
    );

    // assign after primary mods are calculated so that in case of an error the two don't become
    // out of sync
    this.nextState.groupedMods = groupedMods;
  }

  private selectVersionClick = (event) => {
    if (event.isDefaultPrevented()) {
      return;
    }
    this.selectVersion({
      modId: event.currentTarget.getAttribute("data-modid"),
      altId: event.currentTarget.getAttribute("data-altid"),
    });
  };

  private selectVersionFromTable = (modId: string, altId: string) =>
    this.selectVersion({ modId, altId });

  private selectVersion = (evtKey) => {
    const { gameMode, profileId } = this.props;
    const { modId, altId } = evtKey;

    if (modId === altId) {
      return;
    }

    this.setModsEnabled([modId], false).then(() => {
      if (
        this.modsWithState[altId] !== undefined &&
        this.modsWithState[altId].state === "downloaded"
      ) {
        this.context.api.events.emit("start-install-download", altId, true, (err, id) => {
          if (err === null) {
            this.setModsEnabled([id], true);
          }
        });
      } else {
        this.setModsEnabled([altId], true);
      }
    });
  };

  /** A Nexus Mods mod's page, which its description's images from elsewhere point to. */
  private modPageUrl = (mod: IModWithState): string | undefined => {
    const { modId, source, downloadGame } = mod.attributes ?? {};

    if (source !== "nexus" || modId === undefined) {
      return undefined;
    }

    const vortexGameId = downloadGame ?? this.props.gameMode;

    // A bad stored game, such as an empty string or a legacy array, can't name a domain and throws.
    // That shouldn't take down the mod list, so the description just goes without placeholders.
    try {
      return nexusModPageUrl(nexusGameId(getGame(vortexGameId), vortexGameId), modId);
    } catch {
      return undefined;
    }
  };

  private editDescription = (modId: string) => {
    const { gameMode, mods } = this.props;

    if (mods[modId] === undefined) {
      // mod not installed, we shouldn't have gotten here
      return;
    }

    this.context.api
      .showDialog(
        "question",
        "Enter new description",
        {
          text: "You can use bbcode here. If you put in two spaces, ",
          input: [
            {
              id: "description",
              type: "multiline",
              value: (mods[modId].attributes["description"] ?? "").replace(/<br\/>/g, "\n"),
            },
          ],
        },
        [{ label: "Cancel" }, { label: "Save" }],
      )
      .then((result) => {
        if (result.action === "Save") {
          let description = result.input["description"];
          const endShort = description.indexOf("\n\n");
          if (endShort !== -1) {
            this.props.onSetModAttribute(
              gameMode,
              modId,
              "shortDescription",
              description.substring(0, endShort),
            );
          }
          description = description.replace(/\n/g, "<br/>");
          this.props.onSetModAttribute(gameMode, modId, "description", description);
        }
      });
  };

  private setModsEnabled(modIds: string[], enabled: boolean) {
    const { profileId } = this.props;
    return setModsEnabled(this.context.api, profileId, modIds, enabled);
  }

  private installIfNecessary(modId: string): Promise<string> {
    const { modsWithState } = this;

    if (modsWithState[modId]?.state === "downloaded") {
      return Promise.resolve(
        toPromise<string>((cb) =>
          this.context.api.events.emit("start-install-download", modId, false, cb),
        ),
      );
    } else {
      return Promise.resolve(modId);
    }
  }

  private enableSelected = (modIds: string[]) => {
    const { mods, modState } = this.props;

    const filtered = modIds.filter(
      (modId) => mods[modId] === undefined || modState[modId]?.enabled !== true,
    );

    return Promise.all(
      filtered.map((modId) =>
        this.installIfNecessary(modId).catch((err) => {
          if (err instanceof UserCanceled || err instanceof ProcessCanceled) {
            return;
          }
          const message = modName(this.modsWithState[modId]);
          this.context.api.showErrorNotification("Failed to install mod", err, {
            allowReport: false,
            message,
          });
        }),
      ),
    ).then((updatedModIds: string[]) => this.setModsEnabled(updatedModIds, true));
  };

  // The new table's switches, through the same paths as the legacy table's.
  private setModsEnabledFromTable = (modIds: string[], enabled: boolean) =>
    enabled ? this.enableSelected(modIds) : this.disableSelected(modIds);

  private disableSelected = (modIds: string[]) => {
    const { mods, modState } = this.props;
    modIds = modIds.filter(
      (modId) => mods[modId] !== undefined && modState[modId]?.enabled === true,
    );
    return this.setModsEnabled(modIds, false);
  };

  private removeRelated = (modIds: string[]) => {
    if (this.groupedMods === undefined) {
      return;
    }
    const modId = Array.isArray(modIds) ? modIds[0] : modIds;
    const candidates: Array<{ mod: IMod; enabled: boolean }> = (this.groupedMods[modId] ?? [])
      .filter((mod) => mod?.attributes !== undefined)
      .map((mod) => ({ mod, enabled: mod.id !== modId }));

    const repoModId = this.modsWithState[modId]?.attributes?.modId?.toString?.();
    if (repoModId !== undefined) {
      const existing = new Set(candidates.map((cand) => cand.mod.id));
      existing.add(modId);
      Object.keys(this.modsWithState)
        .filter(
          (iter) =>
            !existing.has(iter) &&
            this.modsWithState[iter]?.attributes?.modId?.toString?.() === repoModId,
        )
        .forEach((iter) => {
          candidates.push({
            mod: this.modsWithState[iter],
            enabled: false,
          });
        });
    }

    if (candidates.length === 0) {
      this.context.api.showDialog(
        "info",
        "No mods to remove",
        {
          text: "There are no other versions of this file",
        },
        [
          {
            label: "Close",
          },
        ],
      );
      return;
    }

    this.context.api
      .showDialog(
        "question",
        "Select mods to remove",
        {
          text: "Please select the mods to remove. This will remove them from all profiles!",
          checkboxes: candidates.map((candidate) => ({
            id: "_" + candidate.mod.id,
            text: modName(candidate.mod, { version: true, variant: true }),
            value: candidate.enabled,
          })),
          choices: [
            { id: "mods-only", value: true, text: "Remove mod only" },
            {
              id: "mods-and-archive",
              value: false,
              text: "Remove mod and delete archive",
            },
          ],
        },
        [{ label: "Cancel" }, { label: "Remove Selected" }],
      )
      .then((result) => {
        if (result.action === "Remove Selected") {
          const removeArchives = result.input["mods-and-archive"];
          const idsToRemove = Object.keys(result.input)
            .filter((key) => key.startsWith("_"))
            .filter((key) => result.input[key] === true)
            .map((key) => key.slice(1));

          return this.removeSelectedImpl(idsToRemove, true, removeArchives);
        }
      })
      .catch((err) => {
        if (err instanceof ProcessCanceled) {
          this.context.api.sendNotification({
            id: "cant-remove-mod",
            type: "warning",
            title: "Failed to remove mods",
            message: err.message,
          });
          return;
        }
        if (err instanceof UserCanceled) {
          return;
        }
        this.context.api.showErrorNotification("Failed to remove selected mods", err);
      });

    return true;
  };

  private removeSelectedMod = (modId: string) => {
    this.removeSelected([modId]);
  };

  private removeSelectedImpl(modIds: string[], doRemoveMods: boolean, removeArchives: boolean) {
    const { gameMode, onRemoveMods } = this.props;
    const wereInstalled = modIds.filter(
      (key) =>
        this.modsWithState[key] !== undefined && this.modsWithState[key].state === "installed",
    );

    const archiveIds = modIds
      .filter(
        (key) =>
          this.modsWithState[key] !== undefined && this.modsWithState[key].archiveId !== undefined,
      )
      .map((key) => this.modsWithState[key].archiveId);

    return (
      doRemoveMods
        ? removeMods(this.context.api, gameMode, wereInstalled).then(() =>
            onRemoveMods(gameMode, wereInstalled),
          )
        : Promise.resolve()
    ).then(() => {
      if (removeArchives) {
        archiveIds.forEach((archiveId) => {
          this.context.api.events.emit("remove-download", archiveId, undefined, {
            confirmed: true,
          });
        });
      }
      return Promise.resolve();
    });
  }

  private removeSelected = (modIds: string[]) => {
    const { t, onShowDialog } = this.props;

    let doRemoveMods: boolean;
    let removeArchive: boolean;

    const filteredIds = modIds
      .filter((modId) => this.modsWithState[modId] !== undefined)
      .filter(
        (modId) => ["downloaded", "installed"].indexOf(this.modsWithState[modId].state) !== -1,
      );

    if (filteredIds.length === 0) {
      return;
    }

    let allArchives = true;
    const modNames = filteredIds.map((modId) => {
      let name = modName(this.modsWithState[modId], {
        version: true,
        variant: true,
      });
      if (this.modsWithState[modId].state === "downloaded") {
        name += " " + t("(Archive only)");
      } else {
        allArchives = false;
      }
      return name;
    });

    const checkboxes = allArchives
      ? [{ id: "archive", text: t("Delete Archive"), value: true }]
      : [
          { id: "mod", text: t("Remove Mod"), value: true },
          { id: "archive", text: t("Delete Archive"), value: false },
        ];

    const insert = " [style=dialog-danger-text]" + t("from all profiles") + "[/style]";

    onShowDialog(
      "question",
      "Confirm removal",
      {
        bbcode: t("Do you really want to remove this mod{{insert}}?", {
          count: filteredIds.length,
          replace: {
            insert,
          },
        }),
        message: modNames.join("\n"),
        checkboxes,
      },
      [{ label: "Cancel" }, { label: "Remove" }],
    )
      .then((result: IDialogResult) => {
        doRemoveMods = result.action === "Remove" && result.input.mod;
        removeArchive = result.action === "Remove" && result.input.archive;

        return this.removeSelectedImpl(filteredIds, doRemoveMods, removeArchive);
      })
      .catch((err) => {
        if (err instanceof ProcessCanceled) {
          this.context.api.sendNotification({
            id: "cant-remove-mod",
            type: "warning",
            title: "Failed to remove mods",
            message: err.message,
          });
          return;
        }
        if (err instanceof UserCanceled) {
          return;
        }
        this.context.api.showErrorNotification("Failed to remove selected mods", err);
      });
  };

  private install = (archiveIds: string | string[]) => {
    if (Array.isArray(archiveIds)) {
      withBatchContext("install-mod", archiveIds, () => {
        return Promise.all(
          archiveIds.map(async (archiveId) => {
            return toPromise<string>((cb) =>
              this.context.api.events.emit(
                "start-install-download",
                archiveId,
                {
                  allowAutoEnable: false,
                },
                cb,
              ),
            ).catch((err) => {
              if (err instanceof UserCanceled) {
                return Promise.resolve(null);
              }
            });
          }),
        ).then((modIds: string[]) => {
          const filtered = modIds.filter((modId) => modId !== null);
          if (this.props.autoInstall && filtered.length > 0) {
            this.props.onSetModsEnabled(this.props.profileId, filtered, true);
          }
          return Promise.resolve();
        });
      });
    } else {
      this.context.api.events.emit("start-install-download", archiveIds);
    }
  };

  private installAsIs = (archiveIds: string | string[]) => {
    const options: IInstallOptions = {
      forceInstaller: "fallback",
    };
    if (Array.isArray(archiveIds)) {
      archiveIds.forEach((archiveId) =>
        this.context.api.events.emit("start-install-download", archiveId, options, undefined),
      );
    } else {
      this.context.api.events.emit("start-install-download", archiveIds, options, undefined);
    }
  };

  private reinstall = (modIds: string | string[]) => {
    const { gameMode, mods, modState } = this.props;
    if (Array.isArray(modIds)) {
      const validIds = modIds.filter((modId) => mods[modId] !== undefined);
      const installTimes = validIds.reduce((prev, modId) => {
        prev[modId] = mods[modId].attributes?.installTime;
        return prev;
      }, {});
      withBatchContext<void>(
        "install-mod",
        validIds.map((modId) => mods[modId].archiveId),
        () => {
          return Promise.all(
            validIds.map((modId) => {
              const choices = getSafe(mods[modId], ["attributes", "installerChoices"], undefined);
              const installOpts: IInstallOptions =
                choices !== undefined
                  ? {
                      choices,
                      allowAutoEnable: false,
                    }
                  : {
                      allowAutoEnable: false,
                    };
              return toPromise((cb) =>
                this.context.api.events.emit(
                  "start-install-download",
                  mods[modId].archiveId,
                  installOpts,
                  cb,
                ),
              ).catch((err) => {
                if (err instanceof UserCanceled) {
                  return;
                }
                this.context.api.showErrorNotification("Failed to reinstall mod", err, {
                  message: modName(mods[modId]),
                  allowReport: false,
                });
              });
            }),
          ).then(() => {
            const newMods = this.props.mods;
            const enabled = validIds
              .filter((id) => getSafe(modState, [id, "enabled"], false))
              .filter((id) => installTimes?.[id] !== newMods[id]?.attributes?.installTime);
            if (enabled.length > 0) {
              this.context.api.events.emit("mods-enabled", enabled, true, gameMode);
            }
          });
        },
      );
    } else if (mods[modIds] !== undefined) {
      const choices = getSafe(mods[modIds], ["attributes", "installerChoices"], undefined);
      this.context.api.events.emit(
        "start-install-download",
        mods[modIds].archiveId,
        { choices, allowAutoEnable: false },
        (err) => {
          if (err === null) {
            if (modState[modIds].enabled) {
              // reinstalling an enabled mod automatically enables the new one so we also need
              // to trigger this event
              this.context.api.events.emit("mods-enabled", [modIds], true, gameMode);
            }
          }
        },
      );
    }
  };

  private canBeCombined = (modIds: string[]) => {
    const { t, mods, suppressModActions } = this.props;

    const notInstalled = modIds.find((modId) => mods[modId] === undefined);
    if (notInstalled !== undefined) {
      return t("You can only combine installed mods");
    }

    if (suppressModActions) {
      return t("Try again after installing dependencies");
    }

    return true;
  };

  private combine = (modIds: string[]) => {
    const { gameMode, suppressModActions } = this.props;
    const { api } = this.context;
    if (suppressModActions) {
      api.showErrorNotification(
        "Try again after installing dependencies",
        "Mod actions are currently disabled",
        { allowReport: false },
      );
      return;
    }
    return combineMods(api, gameMode, modIds);
  };

  private toggleDropzone = () => {
    const { showDropzone, onShowDropzone } = this.props;
    onShowDropzone(!showDropzone);
  };

  private dropMod = (type: DropType, values: string[]) => {
    const { autoInstall, onDropNonArchiveFiles } = this.props;

    const archives: string[] = [];
    const nonArchives: string[] = [];
    for (const filePath of values) {
      if (knownArchiveExt(filePath)) {
        archives.push(filePath);
      } else {
        nonArchives.push(filePath);
      }
    }

    if (archives.length > 0) {
      this.context.api.events.emit("import-downloads", archives, (dlIds: string[]) => {
        if (autoInstall) {
          dlIds.forEach((dlId) => {
            this.context.api.events.emit("start-install-download", dlId);
          });
        }
      });
    }

    if (nonArchives.length > 0) {
      onDropNonArchiveFiles(nonArchives);
    }
  };

  private dropModFiles = (paths: string[]) => {
    this.dropMod("files", paths);
  };

  private conditionNotInstalled = (instanceId: string | string[]) => {
    const { mods } = this.props;
    if (typeof instanceId === "string") {
      return mods[instanceId] === undefined;
    } else {
      return instanceId.find((id) => mods[id] !== undefined) === undefined;
    }
  };
}

const empty = {};

const shouldSuppressModActions = (state: IState): boolean => {
  const suppressOnActivities = ["conflicts", "installing_dependencies", "deployment", "purging"];
  const isActivityRunning = (activity: string) =>
    getSafe(state, ["session", "base", "activity", "mods"], []).includes(activity) || // purge/deploy
    getSafe(state, ["session", "base", "activity", activity], []).length > 0; // installing_dependencies
  const suppressingActivities = suppressOnActivities.filter((activity) =>
    isActivityRunning(activity),
  );
  const suppressing = suppressingActivities.length > 0;
  return suppressing;
};

/** Whether the Mods page shows the new table: chosen, and in the modern layout it lives in. */
const showsNewTable = (state: IState) =>
  state.settings.mods?.betaTable === true && (state.settings.window.useModernLayout ?? true);

function mapStateToProps(state: IState): IConnectedProps {
  const profile = selectors.activeProfile(state);
  const gameMode = selectors.activeGameId(state);
  const suppressModActions = shouldSuppressModActions(state);
  const useModernLayout = state.settings.window.useModernLayout ?? true;
  return {
    mods: getSafe(state, ["persistent", "mods", gameMode], empty),
    modState: getSafe(profile, ["modState"], empty),
    downloads: showsNewTable(state)
      ? finishedDownloads(state)
      : getSafe(state, ["persistent", "downloads", "files"], empty),
    gameMode,
    profileId: getSafe(profile, ["id"], undefined),
    language: state.settings.interface.language,
    installPath: selectors.installPath(state),
    downloadPath: selectors.downloadPath(state),
    showDropzone: state.settings.mods.showDropzone,
    autoInstall: state.settings.automation.install,
    useModernLayout,
    suppressModActions,
  };
}

function mapDispatchToProps(dispatch: ThunkDispatch<any, null, Redux.Action>): IActionProps {
  return {
    onSetModAttribute: (gameMode: string, modId: string, attributeId: string, value: any) => {
      dispatch(setModAttribute(gameMode, modId, attributeId, value));
    },
    onSetModsEnabled: (profileId: string, modIds: string[], enabled: boolean) => {
      batchDispatch(
        dispatch,
        modIds.map((modId) => setModEnabled(profileId, modId, enabled)),
      );
    },
    onShowDialog: (type, title, content, actions) =>
      // showDialog thunk returns Bluebird — see comment in notifications.ts
      Promise.resolve(dispatch(showDialog(type, title, content, actions))),
    onRemoveMods: (gameMode: string, modIds: string[]) =>
      batchDispatch(
        dispatch,
        modIds.map((modId) => removeMod(gameMode, modId)),
      ),
    onShowDropzone: (show: boolean) => dispatch(setShowModDropzone(show)),
  };
}

const ConnectedModList = translate(["common"])(
  connect(mapStateToProps, mapDispatchToProps)(ModList),
) as React.ComponentClass<Partial<IBaseProps>>;

/** The Mods page, with the new table's mods built as the store changes while it's shown. */
const ModListPage = (props: Partial<IBaseProps>) => {
  const tableData = useModsTableData(useSelector(showsNewTable));
  return <ConnectedModList {...props} tableData={tableData} />;
};

export default ModListPage as React.ComponentType<{}>;
