import type { IExtensionDownloadInfo } from "../../types/extensions";

export interface ILanguage {
  key: string;
  displayName: string;
  ext: Array<Partial<IExtensionDownloadInfo>>;
}

/**
 * A single selectable language entry. The `Picker` is keyed purely by value, so we
 * flatten the languages-with-extensions structure into one entry per option and key it
 * by a composite `id` (a language may be provided by more than one extension, giving
 * several options that share the same `key`). The mod ID identifies the provider
 * even if the catalog order, extension name or file version changes.
 */
export interface ILanguageOption {
  id: string;
  key: string;
  modId?: number;
  label: string;
}

/**
 * Flatten `languages` into one `ILanguageOption` per selectable entry, mirroring the
 * option set the old react-bootstrap `<select>` produced: a language with fewer than two
 * extensions yields a single option (using its first ext if present), otherwise one
 * option per extension.
 */
export function buildLanguageOptions(
  languages: ILanguage[],
  t: (input: string) => string,
): ILanguageOption[] {
  const optionFor = (
    language: ILanguage,
    ext: Partial<IExtensionDownloadInfo>,
  ): ILanguageOption => ({
    id: `${language.key}::${ext.modId ?? ext.name ?? "local"}`,
    key: language.key,
    modId: ext.modId,
    label:
      ext.modId !== undefined
        ? `${language.displayName} (${t("Extension")} by ${ext["author"] || "unknown author"})`
        : language.displayName,
  });

  return languages.reduce<ILanguageOption[]>((prev, language) => {
    if (language.ext.length < 2) {
      prev.push(
        optionFor(language, language.ext.length > 0 ? language.ext[0] : { name: undefined }),
      );
    } else {
      language.ext.forEach((ext) => prev.push(optionFor(language, ext)));
    }
    return prev;
  }, []);
}
