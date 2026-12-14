import { useQuery } from "@tanstack/react-query";
import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { modModelPreviewFileQuery } from "@/extensions/nexus_integration/queries/mod_model_previews/modModelPreviews.query";
import { Typography } from "@/ui/components/typography/Typography";
import { joinClasses } from "@/ui/utils/joinClasses";

interface IModelPreviewProps {
  className: string;
  isInteractive?: boolean;
  previewId: string;
}

export const ModelPreview = ({ className, isInteractive, previewId }: IModelPreviewProps) => {
  const { t } = useTranslation();
  const { data: file, isError } = useQuery(modModelPreviewFileQuery(previewId));
  const [src, setSrc] = useState<string>();
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    if (!file) {
      return undefined;
    }

    let isActive = true;
    let url: string | undefined;
    const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0));

    import("@google/model-viewer")
      .then(() => {
        if (!isActive) {
          return undefined;
        }

        url = URL.createObjectURL(new Blob([bytes], { type: "model/gltf-binary" }));
        setSrc(url);
        return url;
      })
      .catch(() => isActive && setHasFailed(true));

    return () => {
      isActive = false;

      if (url) {
        URL.revokeObjectURL(url);
      }
    };
  }, [file]);

  if (isError || hasFailed) {
    return (
      <div className={joinClasses([className, "flex items-center justify-center"])}>
        <Typography appearance="subdued" typographyType="body-sm">
          {t("This model could not be loaded")}
        </Typography>
      </div>
    );
  }

  if (!file || !src) {
    return (
      <div
        aria-hidden
        className={joinClasses([className, "animate-pulse bg-surface-translucent-mid"])}
      />
    );
  }

  return React.createElement("model-viewer", {
    alt: file.filename,
    "auto-rotate": "",
    class: className,
    src,
    ...(isInteractive ? { "camera-controls": "" } : {}),
  });
};
