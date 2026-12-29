/**
 * Read one file out of a remote zip with HTTP range requests (KON-79).
 *
 * The EIA-860M archive year files are over 130 MB and Cloud Run has 1 GiB, /tmp included,
 * so only the zip's central directory and the one wanted member are ever transferred.
 * Single-disk, non-Zip64 archives with stored or deflated members.
 */
import { crc32, inflateRawSync } from "node:zlib";

/** End-of-central-directory record (22 bytes) plus the longest possible zip comment. */
const TAIL_BYTES = 22 + 0xffff;
const LOCAL_HEADER_BYTES = 30;

export interface ZipMember {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  headerOffset: number;
}

/** Bytes `start`..`end` inclusive of the remote file. */
export type ReadRange = (start: number, end: number) => Promise<Buffer>;

export async function listZipMembers(read: ReadRange, size: number): Promise<ZipMember[]> {
  const tailStart = Math.max(0, size - TAIL_BYTES);
  const tail = await read(tailStart, size - 1);
  const end = tail.lastIndexOf("PK\x05\x06", undefined, "latin1");
  if (end < 0) throw new Error("Zip end-of-central-directory record not found");
  const count = tail.readUInt16LE(end + 10);
  const length = tail.readUInt32LE(end + 12);
  const offset = tail.readUInt32LE(end + 16);
  if (count === 0xffff || offset === 0xffffffff) throw new Error("Zip64 archives are not supported");

  const directory =
    offset >= tailStart
      ? tail.subarray(offset - tailStart, offset - tailStart + length)
      : await read(offset, offset + length - 1);

  const members: ZipMember[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (directory.readUInt32LE(at) !== 0x02014b50) throw new Error("Corrupt zip central directory");
    const nameLength = directory.readUInt16LE(at + 28);
    members.push({
      name: directory.toString("utf8", at + 46, at + 46 + nameLength),
      method: directory.readUInt16LE(at + 10),
      crc: directory.readUInt32LE(at + 16),
      compressedSize: directory.readUInt32LE(at + 20),
      headerOffset: directory.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
  }
  return members;
}

export async function readZipMember(read: ReadRange, member: ZipMember): Promise<Buffer> {
  // The local header's name and extra lengths can differ from the central directory's.
  const header = await read(member.headerOffset, member.headerOffset + LOCAL_HEADER_BYTES - 1);
  if (header.readUInt32LE(0) !== 0x04034b50) throw new Error(`Corrupt zip local header for ${member.name}`);
  const start = member.headerOffset + LOCAL_HEADER_BYTES + header.readUInt16LE(26) + header.readUInt16LE(28);
  const packed = await read(start, start + member.compressedSize - 1);
  if (member.method !== 0 && member.method !== 8) {
    throw new Error(`Unsupported zip compression method ${member.method} for ${member.name}`);
  }
  const data = member.method === 8 ? inflateRawSync(packed) : packed;
  if (crc32(data) !== member.crc) throw new Error(`CRC mismatch reading ${member.name} from the zip`);
  return data;
}
