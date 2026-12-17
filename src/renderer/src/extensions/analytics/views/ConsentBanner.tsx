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

/**
 * Asks for analytics consent without getting in the way: a small card that
 * doesn't block the app and stays until the install has an answer. Yes and
 * No carry equal weight, so neither reads as the expected choice.
 */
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
      className="fixed right-4 bottom-4 z-popover flex max-w-md items-center gap-x-4 rounded-lg border border-stroke-weak bg-surface-mid px-4 py-3 shadow-md"
      data-testid="analytics-consent-banner"
    >
      <Typography as="p" typographyType="body-sm">
        {t("Help improve Vortex by sharing anonymous usage data?")}{" "}
        <TypographyLink brand="info" data-testid="analytics-consent-more" onClick={openHelp}>
          {t("What we collect")}
        </TypographyLink>
        {" | "}
        <TypographyLink
          brand="info"
          data-testid="analytics-consent-privacy"
          onClick={openPrivacyPolicy}
        >
          {t("Privacy Policy")}
        </TypographyLink>
      </Typography>

      <div className="flex shrink-0 gap-x-2">
        <Button
          appearance="moderate"
          brand="neutral"
          data-testid="analytics-consent-no"
          size="sm"
          onClick={decline}
        >
          {t("No")}
        </Button>

        <Button
          appearance="moderate"
          brand="neutral"
          data-testid="analytics-consent-yes"
          size="sm"
          onClick={accept}
        >
          {t("Yes")}
        </Button>
      </div>
    </section>
  );
};
