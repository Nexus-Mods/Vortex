/** Minimal Gamebryo files a fake game needs: plugin headers and a one-file archive. */

/** A plugin's master flag. */
export const MASTER = 0x1;
/** A plugin's light flag. */
export const LIGHT = 0x200;

/** A plugin file holding only its TES4 header record. */
export function pluginHeader(flags) {
  const header = Buffer.alloc(24 + 18);
  header.write("TES4", 0, "latin1");
  header.writeUInt32LE(18, 4);
  header.writeUInt32LE(flags, 8);
  header.writeUInt16LE(44, 20);
  header.write("HEDR", 24, "latin1");
  header.writeUInt16LE(12, 28);
  header.writeFloatLE(1.71, 30);
  header.writeUInt32LE(0x800, 38);
  return header;
}

/**
 * A Skyrim SE archive of one folder holding one file. Its name hashes are zero: Vortex reads the
 * names stored next to them.
 */
export function archiveOf(folderName, fileName, content) {
  const HEADER_SIZE = 36;
  const FOLDER_RECORD_SIZE = 24;
  const FILE_RECORD_SIZE = 16;
  const folder = Buffer.from(`${folderName}\0`, "latin1");
  const file = Buffer.from(`${fileName}\0`, "latin1");
  const data = Buffer.from(content, "latin1");
  const folderBlockOffset = HEADER_SIZE + FOLDER_RECORD_SIZE;
  const fileRecordOffset = folderBlockOffset + 1 + folder.length;
  const fileNamesOffset = fileRecordOffset + FILE_RECORD_SIZE;
  const dataOffset = fileNamesOffset + file.length;

  const archive = Buffer.alloc(dataOffset + data.length);
  archive.write("BSA\0", 0, "latin1");
  archive.writeUInt32LE(0x69, 4);
  archive.writeUInt32LE(HEADER_SIZE, 8);
  // the archive stores folder and file names
  archive.writeUInt32LE(0x1 | 0x2, 12);
  archive.writeUInt32LE(1, 16);
  archive.writeUInt32LE(1, 20);
  archive.writeUInt32LE(folder.length, 24);
  archive.writeUInt32LE(file.length, 28);

  archive.writeUInt32LE(1, HEADER_SIZE + 8);
  // a folder's offset counts the file names block as if it came first
  archive.writeBigUInt64LE(BigInt(folderBlockOffset + file.length), HEADER_SIZE + 16);

  archive.writeUInt8(folder.length, folderBlockOffset);
  folder.copy(archive, folderBlockOffset + 1);
  archive.writeUInt32LE(data.length, fileRecordOffset + 8);
  archive.writeUInt32LE(dataOffset, fileRecordOffset + 12);

  file.copy(archive, fileNamesOffset);
  data.copy(archive, dataOffset);
  return archive;
}
