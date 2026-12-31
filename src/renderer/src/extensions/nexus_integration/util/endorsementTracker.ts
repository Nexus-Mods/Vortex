import type { EndorsedStatus } from "@nexusmods/nexus-api";

import type { IExtensionApi } from "@/types/IExtensionContext";

const EVENT_BY_STATUS: Partial<Record<EndorsedStatus, string>> = {
  Endorsed: "mods_endorsement_given",
  Abstained: "mods_endorsement_removed",
};

export const createEndorsementTracker = (api: IExtensionApi) => ({
  trackEndorsementChanged: (props: { mod_uid: string | undefined; status: string }) => {
    const eventName = EVENT_BY_STATUS[props.status as EndorsedStatus];
    if (eventName === undefined) {
      return;
    }
    api.events.emit("analytics-track-mixpanel-event", {
      eventName,
      properties: props.mod_uid === undefined ? {} : { mod_uid: props.mod_uid },
    });
  },
});
