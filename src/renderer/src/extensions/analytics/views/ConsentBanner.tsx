import React, { useCallback, type FC } from "react";
import { useTranslation } from "react-i18next";
import { useDispatch, useSelector } from "react-redux";

import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import { Typography } from "@/ui/components/typography/Typography";
import { TypographyLink } from "@/ui/components/typography/TypographyLink";

import { setAnalytics } from "../actions/analytics.action";
import { HELP_ARTICLE, PRIVACY_POLICY } from "../constants";

const isUnanswered = (state: IState): boolean => state.settings.analytics?.enabled === undefined;

/** Non-blocking consent prompt, shown until the install has an answer. Yes and No are equal. */
export const ConsentBanner: FC = () => {
  const { t } = useTranslation(["common"]);
  const dispatch = useDispatch();
  const unanswered = useSelector(isUnanswered);

  const accept = useCallback(() => dispatch(setAnalytics(true)), [dispatch]);
  const decline = useCallback(() => dispatch(setAnalytics(false)), [dispatch]);
  const openHelp = useCallback(() => window.api.shell.openUrl(HELP_ARTICLE), []);
  const openPrivacyPolicy = useCallback(() => window.api.shell.openUrl(PRIVACY_POLICY), []);

  if (!unanswered) {
    return null;
  }

  return (
    <section
      aria-label={t("Usage data")}
      className="fixed right-4 bottom-4 z-popover flex max-w-xl items-center gap-x-9 rounded-lg border border-stroke-weak bg-surface-low p-6 shadow-lg"
      data-testid="analytics-consent-banner"
    >
      <div className="flex flex-col gap-y-1">
        <Typography appearance="moderate" className="font-semibold">
          {t("Do you agree to share usage data to improve Vortex?")}
        </Typography>

        <div className="flex items-center gap-x-1.5">
          <TypographyLink
            appearance="moderate"
            data-testid="analytics-consent-more"
            typographyType="body-sm"
            onClick={openHelp}
          >
            {t("What we collect")}
          </TypographyLink>

          <Typography appearance="subdued" aria-hidden={true} as="span" typographyType="body-sm">
            ·
          </Typography>

          <TypographyLink
            appearance="moderate"
            data-testid="analytics-consent-privacy"
            typographyType="body-sm"
            onClick={openPrivacyPolicy}
          >
            {t("Privacy Policy")}
          </TypographyLink>
        </div>
      </div>

      <div className="flex shrink-0 gap-x-3">
        <Button
          appearance="moderate"
          brand="neutral"
          data-testid="analytics-consent-no"
          onClick={decline}
        >
          {t("No")}
        </Button>

        <Button
          appearance="moderate"
          brand="neutral"
          data-testid="analytics-consent-yes"
          onClick={accept}
        >
          {t("Yes")}
        </Button>
      </div>
    </section>
  );
};
