import { queryOptions, skipToken } from "@tanstack/react-query";

import { NEXUS_API_URL } from "../../constants";

export interface IModModelPreview {
  id: string;
  filename: string;
  size_bytes: number;
  format: "glb" | "nif";
}

export interface IModModelPreviewFile extends IModModelPreview {
  data: string;
}

const getData = async <T>(path: string): Promise<T> => {
  const response = await fetch(`${NEXUS_API_URL}/v3${path}`);

  if (!response.ok) {
    throw new Error(`GET /v3${path} answered ${response.status}`);
  }

  return ((await response.json()) as { data: T }).data;
};

export const modModelPreviewKeys = {
  all: ["nexus", "mods", "model-previews"] as const,
  list: (modUid: string | undefined) => [...modModelPreviewKeys.all, "list", modUid] as const,
  file: (previewId: string) => [...modModelPreviewKeys.all, "file", previewId] as const,
};

export const modModelPreviewsQuery = (modUid: string | typeof skipToken) =>
  queryOptions({
    queryKey: modModelPreviewKeys.list(modUid === skipToken ? undefined : modUid),
    queryFn:
      modUid === skipToken
        ? skipToken
        : () => getData<IModModelPreview[]>(`/mods/${encodeURIComponent(modUid)}/model-previews`),
  });

export const modModelPreviewFileQuery = (previewId: string) =>
  queryOptions({
    queryKey: modModelPreviewKeys.file(previewId),
    queryFn: () =>
      getData<IModModelPreviewFile>(`/model-previews/${encodeURIComponent(previewId)}`),
    staleTime: Infinity,
  });
