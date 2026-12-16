import React, { type FC, type PropsWithChildren, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Icon, type IIconSource } from "@/ui/components/icon/Icon";
import { getIconProps } from "@/ui/components/icon/utils/icon_props/iconProps.util";
import { Typography } from "@/ui/components/typography/Typography";
import { Page } from "@/views/components/Page/Page";
import { PageHeader } from "@/views/components/Page/PageHeader";
import { PageScroll } from "@/views/components/Page/PageScroll";

import EmptyPlaceholder from "../../../controls/EmptyPlaceholder";
import ToolEditDialog from "../../../extensions/starter_dashlet/ToolEditDialog";
import { AddToolMenu } from "./add_tool_menu/AddToolMenu";
import { RemoveToolDialog } from "./remove_tool_dialog/RemoveToolDialog";
import { ToolRow } from "./tool_row/ToolRow";
import { useToolsPage } from "./use_tools_page/useToolsPage";

const Panel = ({
  actions,
  children,
  heading,
  icon,
  tooltip,
}: PropsWithChildren<{
  actions?: () => ReactNode;
  heading: string;
  icon: IIconSource;
  tooltip: string;
}>) => (
  <div className="space-y-2">
    <div className="flex items-center gap-x-4" title={tooltip}>
      <Typography
        appearance="subdued"
        className="flex grow items-center gap-x-2 font-semibold"
        typographyType="body-sm"
      >
        <Icon {...getIconProps(icon)} className="shrink-0" size="sm" />

        {heading}
      </Typography>

      {actions?.()}
    </div>

    <div className="space-y-2">{children}</div>
  </div>
);

export const ToolsPage: FC<React.PropsWithChildren<{ active?: boolean }>> = ({ active }) => {
  const { t } = useTranslation();
  const {
    gameMode,
    toolBeingEdited,
    counter,
    launcherTool,
    otherPinnedTools,
    unpinnedTools,
    hiddenTools,
    isToolValid,
    isToolRunning,
    isToolBuiltIn,
    pinnedCount,
    maxPinnedReached,
    MAX_PINNED_TOOLS,
    addNewTool,
    editTool,
    removeTool,
    toolBeingRemoved,
    confirmRemove,
    cancelRemove,
    restoreTool,
    startTool,
    setToolPrimary,
    togglePin,
    moveToolUp,
    moveToolDown,
    closeEditDialog,
  } = useToolsPage();

  return (
    <Page active={active} id="tools-page" scrollable={false}>
      <PageHeader
        pictogramName="tools"
        subtitle={t("Tools are external programs or launch options used alongside the game.")}
        title={t("Tools")}
      />

      <PageScroll className="space-y-6 p-6">
        {gameMode === undefined ? (
          <EmptyPlaceholder
            fill={true}
            icon="game"
            text={t("When you are managing a game, supported tools will appear here")}
          />
        ) : (
          <>
            {/* Edit dialog */}
            {toolBeingEdited !== undefined && (
              <ToolEditDialog tool={toolBeingEdited} onClose={closeEditDialog} />
            )}

            <RemoveToolDialog
              tool={toolBeingRemoved}
              onCancel={cancelRemove}
              onConfirm={confirmRemove}
            />

            {/* Default launcher & pinned tools - only shown when tools exist */}
            {(launcherTool || otherPinnedTools.length > 0 || unpinnedTools.length > 0) && (
              <>
                {/* Default launcher section */}
                <Panel
                  heading={t("Default launcher")}
                  icon="bolt"
                  tooltip={t("Runs instead of the game when you hit Play")}
                >
                  {launcherTool ? (
                    <ToolRow
                      counter={counter}
                      isPinned={true}
                      isPrimary={true}
                      isBuiltIn={isToolBuiltIn(launcherTool)}
                      isRunning={isToolRunning(launcherTool)}
                      isValid={isToolValid(launcherTool)}
                      starter={launcherTool}
                      onEdit={editTool}
                      onRemove={removeTool}
                      onRun={startTool}
                      onSetPrimary={setToolPrimary}
                      onTogglePin={togglePin}
                    />
                  ) : (
                    <Typography appearance="subdued" typographyType="body-sm">
                      {t("Runs instead of the game when you hit Play.")}
                    </Typography>
                  )}
                </Panel>

                {/* Pinned tools section */}
                <Panel
                  heading={t("Pinned tools {{count}}/{{max}}", {
                    count: pinnedCount,
                    max: MAX_PINNED_TOOLS,
                  })}
                  icon={{ name: "keep", filled: true }}
                  tooltip={t("Pin shortcuts to your most used tools in the left menu")}
                >
                  {otherPinnedTools.length > 0 ? (
                    otherPinnedTools.map((starter, idx) => (
                      <ToolRow
                        counter={counter}
                        isFirst={idx === 0}
                        isLast={idx === otherPinnedTools.length - 1}
                        isPinned={true}
                        isPrimary={false}
                        isBuiltIn={isToolBuiltIn(starter)}
                        isRunning={isToolRunning(starter)}
                        isValid={isToolValid(starter)}
                        key={starter.id}
                        showReorder={true}
                        starter={starter}
                        onEdit={editTool}
                        onMoveDown={moveToolDown}
                        onMoveUp={moveToolUp}
                        onRemove={removeTool}
                        onRun={startTool}
                        onSetPrimary={setToolPrimary}
                        onTogglePin={togglePin}
                      />
                    ))
                  ) : (
                    <Typography appearance="subdued" typographyType="body-sm">
                      {t("Pin shortcuts to your most used tools in the left menu.")}
                    </Typography>
                  )}
                </Panel>
              </>
            )}

            {/* Tools section */}
            <Panel
              actions={() => (
                <AddToolMenu
                  hiddenTools={hiddenTools}
                  onAddNew={addNewTool}
                  onRestore={restoreTool}
                />
              )}
              heading={t("Tools")}
              icon="build"
              tooltip={t("Use the + button to add a new tool")}
            >
              {unpinnedTools.length > 0 ? (
                unpinnedTools.map((starter) => (
                  <ToolRow
                    counter={counter}
                    isPinned={false}
                    isPrimary={false}
                    isBuiltIn={isToolBuiltIn(starter)}
                    isRunning={isToolRunning(starter)}
                    isValid={isToolValid(starter)}
                    key={starter.id}
                    pinDisabled={maxPinnedReached}
                    pinDisabledReason={t("Max pinned tools reached ({{count}}/{{max}})", {
                      count: pinnedCount,
                      max: MAX_PINNED_TOOLS,
                    })}
                    starter={starter}
                    onEdit={editTool}
                    onRemove={removeTool}
                    onRun={startTool}
                    onSetPrimary={setToolPrimary}
                    onTogglePin={togglePin}
                  />
                ))
              ) : (
                <Typography appearance="subdued" typographyType="body-sm">
                  {t("Use the + button to add a new tool.")}
                </Typography>
              )}
            </Panel>
          </>
        )}
      </PageScroll>
    </Page>
  );
};
