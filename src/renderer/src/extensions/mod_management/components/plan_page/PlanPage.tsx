import { FileSourceKind, type NexusFileId, OperationKind } from "@nexusmods/mod-pipeline";
import { VortexGameId } from "@vortex/shared";
import React, { useMemo, useSyncExternalStore } from "react";
import { useSelector } from "react-redux";

import { activeGameId } from "@/extensions/profile_management/selectors";
import { Typography } from "@/ui/components/typography/Typography";
import { Page } from "@/views/components/Page/Page";
import { PageHeader } from "@/views/components/Page/PageHeader";

import { modsForActiveGame } from "../../selectors";
import { lastPlanOf, PlanRun, subscribeToLastPlans, type LastPlan } from "../../util/lastPlans";
import modName from "../../util/modName";
import { modOrigin } from "../../util/resolverInput";
import { PlanView } from "./PlanView";

interface IPlanPageProps {
  /** whether the page is showing */
  readonly active?: boolean;
  /** the id the page was registered under */
  readonly pageId: string;
}

// by run: a short run only writes generated files, a deployment does everything else
const OPERATION_KINDS_OF_RUN: Record<PlanRun, readonly OperationKind[]> = {
  [PlanRun.Deployment]: Object.values(OperationKind).filter((kind) => kind !== OperationKind.Write),
  [PlanRun.GeneratedFiles]: [OperationKind.Write],
};

interface IPlanSectionProps {
  readonly title: string;
  readonly run: PlanRun;
  readonly lastPlan: LastPlan;
  readonly modNames: ReadonlyMap<NexusFileId, string>;
  readonly className: string;
}

/** One run's last plan, under its own heading and time. */
const PlanSection = ({ title, run, lastPlan, modNames, className }: IPlanSectionProps) => (
  <section className={className}>
    <Typography className="px-6 pt-4">
      {`${title}, planned ${lastPlan.plannedAt.toLocaleString()}`}
    </Typography>

    <PlanView
      destinations={lastPlan.destinations}
      key={lastPlan.plannedAt.toString()}
      modNames={modNames}
      operationKinds={OPERATION_KINDS_OF_RUN[run]}
    />
  </section>
);

/** The active game's last plans, the deployment's and the generated files', in a dev build. */
export const PlanPage = ({ active, pageId }: IPlanPageProps) => {
  const gameId = useSelector(activeGameId);
  const mods = useSelector(modsForActiveGame);
  const lastPlanOfRun = (run: PlanRun) =>
    gameId === undefined || gameId === "" ? undefined : lastPlanOf(VortexGameId(gameId), run);
  const deploymentPlan = useSyncExternalStore(subscribeToLastPlans, () =>
    lastPlanOfRun(PlanRun.Deployment),
  );
  const generatedFilesPlan = useSyncExternalStore(subscribeToLastPlans, () =>
    lastPlanOfRun(PlanRun.GeneratedFiles),
  );

  // a lockfile names a Nexus file, not its mod
  const modNames = useMemo(() => {
    const names = new Map<NexusFileId, string>();
    for (const mod of Object.values(mods)) {
      const origin = modOrigin(mod, gameId);
      if (origin.source === FileSourceKind.Nexus) {
        names.set(origin.nexusFileId, modName(mod));
      }
    }
    return names;
  }, [mods, gameId]);

  return (
    <Page active={active} pageId={pageId} scrollable={false}>
      <PageHeader
        pictogramName="tools"
        subtitle="This page is only visible in development mode."
        title="Plan"
      />

      {deploymentPlan === undefined && generatedFilesPlan === undefined && (
        <Typography className="p-6">
          No plan yet. A deployment followed by a plugin sort plans Skyrim SE.
        </Typography>
      )}

      {generatedFilesPlan !== undefined && (
        <PlanSection
          className="flex h-96 shrink-0 flex-col"
          lastPlan={generatedFilesPlan}
          modNames={modNames}
          run={PlanRun.GeneratedFiles}
          title="Generated files"
        />
      )}

      {deploymentPlan !== undefined && (
        <PlanSection
          className="flex min-h-0 flex-1 flex-col"
          lastPlan={deploymentPlan}
          modNames={modNames}
          run={PlanRun.Deployment}
          title="Deployment"
        />
      )}
    </Page>
  );
};

export default PlanPage;
