import { QualifiedPath } from "@nexusmods/paths";

import { GameInstallSchema, type GameInstall } from "./gameInstall";
import { NexusFileId, NexusGameId } from "./ids";
import { AbsolutePathSchema, pathKeyOf } from "./pathKey";
import type { Assert, MutuallyAssignable } from "./typeChecks";
import { z } from "./zodJitless";

/** The kinds of origin a deployed file has. */
export const FileSourceKind = {
  Nexus: "NEXUS",
  VortexGenerated: "VORTEX_GENERATED",
  UserGenerated: "USER_GENERATED",
} as const;
export type FileSourceKind = (typeof FileSourceKind)[keyof typeof FileSourceKind];

/** The algorithms a file hash is computed with. */
export const HashType = {
  Md5: "md5",
} as const;
export type HashType = (typeof HashType)[keyof typeof HashType];

/** Where a deployed file comes from. */
export type FileOrigin =
  | { source: typeof FileSourceKind.Nexus; nexusFileId: NexusFileId }
  | { source: typeof FileSourceKind.VortexGenerated }
  | { source: typeof FileSourceKind.UserGenerated };

/** A file's absolute destination and its content's hash. */
export interface FileEntry {
  /** absolute, "/" separated */
  destinationPath: string;
  fileHash: string;
  hashType: HashType;
  stageModifiedTime?: Temporal.Instant;
}

/** A deployed file: its origin, its content's hash and its absolute destination. */
export type FileSource = FileOrigin & FileEntry;

/** A file Vortex or a game extension writes during a deployment. */
export type GeneratedFileSource = Extract<
  FileSource,
  { source: typeof FileSourceKind.VortexGenerated }
>;

export const isGeneratedFile = (file: FileSource | undefined): file is GeneratedFileSource =>
  file?.source === FileSourceKind.VortexGenerated;

/** The folder of `folderSource` with the file name of `nameSource`. */
const inFolderOf = (folderSource: string, nameSource: string) =>
  QualifiedPath.fromNative(folderSource)
    .parent()
    .join(QualifiedPath.fromNative(nameSource).basename).path;

/**
 * A lockfile's files: one per destination key, in destination order. The later file wins under its
 * own file name, as a deployment links it, in the folder's first spelling, which is the case the
 * disk keeps.
 */
export function lockfileFiles(files: Iterable<FileSource>): FileSource[] {
  const fileByDestination = new Map<string, FileSource>();
  for (const file of files) {
    const key = pathKeyOf(file.destinationPath);
    const earlier = fileByDestination.get(key);
    fileByDestination.set(
      key,
      earlier !== undefined
        ? { ...file, destinationPath: inFolderOf(earlier.destinationPath, file.destinationPath) }
        : file,
    );
  }
  // destinations are unique
  return [...fileByDestination.values()].toSorted((lhs, rhs) =>
    lhs.destinationPath < rhs.destinationPath ? -1 : 1,
  );
}

/** The resolved files of one game, the Plan step's input. */
export interface Lockfile {
  version: 1;
  gameId: NexusGameId;
  install: GameInstall;
  files: FileSource[];
}

const instantSchema = z.codec(
  z.iso.datetime({ offset: true }),
  z.custom<Temporal.Instant>((value) => value instanceof Temporal.Instant),
  { decode: (text) => Temporal.Instant.from(text), encode: (instant) => instant.toString() },
);

const fileFields = {
  fileHash: z.string(),
  hashType: z.enum(HashType),
  destinationPath: AbsolutePathSchema,
  stageModifiedTime: instantSchema.optional(),
};

export const FileEntrySchema: z.ZodType<FileEntry> = z.object(fileFields);

const generatedFileSourceSchema = z.object({
  source: z.literal(FileSourceKind.VortexGenerated),
  ...fileFields,
});

// typecheck fails when the schema and its type drift apart
type _GeneratedFileSourceMatches = Assert<
  MutuallyAssignable<z.infer<typeof generatedFileSourceSchema>, GeneratedFileSource>
>;

export const GeneratedFileSourceSchema: z.ZodType<GeneratedFileSource> = generatedFileSourceSchema;

const fileSourceSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal(FileSourceKind.Nexus),
    nexusFileId: z.string().transform(NexusFileId),
    ...fileFields,
  }),
  generatedFileSourceSchema,
  z.object({ source: z.literal(FileSourceKind.UserGenerated), ...fileFields }),
]);

export const FileSourceSchema: z.ZodType<FileSource> = fileSourceSchema;

const lockfileSchema = z.object({
  version: z.literal(1),
  gameId: z.number().int().transform(NexusGameId),
  install: GameInstallSchema,
  files: z.array(fileSourceSchema),
});

// typecheck fails when the schema and its type drift apart
type _LockfileMatches = Assert<MutuallyAssignable<z.infer<typeof lockfileSchema>, Lockfile>>;

export const LockfileSchema: z.ZodType<Lockfile> = lockfileSchema;
