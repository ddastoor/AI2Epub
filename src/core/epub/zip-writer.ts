import { deflateSync, inflateSync } from 'fflate';

export interface ZipInputEntry {
  /** POSIX path inside the archive (e.g., "OEBPS/content.opf") */
  path: string;
  data: Uint8Array;
  /** True to store uncompressed (required for EPUB mimetype) */
  store?: boolean;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC32_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Deterministic, EPUB 3.3 / OCF-compliant ZIP builder:
 * - Writes `mimetype` as entry #0 at offset 0, uncompressed (method 0), extraFieldLength = 0.
 * - Uses UTF-8 flag (0x0800) on all entries except mimetype (pure ASCII, flags = 0).
 * - Deflates all non-store entries cleanly with fflate.
 */
export function buildZipArchive(entries: ZipInputEntry[], isEpub = true): Uint8Array {
  const enc = new TextEncoder();
  const ordered = [...entries];

  if (isEpub) {
    const mimeIdx = ordered.findIndex((e) => e.path === 'mimetype');
    if (mimeIdx === -1) {
      ordered.unshift({
        path: 'mimetype',
        data: enc.encode('application/epub+zip'),
        store: true,
      });
    } else {
      const [mimeEntry] = ordered.splice(mimeIdx, 1);
      ordered.unshift({ ...mimeEntry, store: true });
    }
  }

  // Fixed DOS timestamp (2026-01-01 00:00:00) for reproducible builds
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of ordered) {
    const nameBytes = enc.encode(entry.path.replace(/^\/+/, ''));
    const uncompressed = entry.data;
    const isStore = Boolean(entry.store) || entry.path === 'mimetype';
    const compressed = isStore ? uncompressed : deflateSync(uncompressed, { level: 6 });
    const method = isStore ? 0 : 8;
    const flags = entry.path === 'mimetype' ? 0 : 0x0800;
    const checksum = crc32(uncompressed);

    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local header signature
    lv.setUint16(4, 20, true); // Version needed (2.0)
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, uncompressed.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra field length MUST be 0 for EPUB mimetype
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, compressed);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central dir signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, uncompressed.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra field length
    cv.setUint16(32, 0, true); // Comment length
    cv.setUint16(34, 0, true); // Disk number start
    cv.setUint16(36, 0, true); // Internal attrs
    cv.setUint32(38, 0, true); // External attrs
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + compressed.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, ordered.length, true);
  ev.setUint16(10, ordered.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of localParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  output.set(eocd, cursor);
  return output;
}

export interface ParsedZipEntry {
  path: string;
  compressionMethod: number;
  extraFieldLength: number;
  localHeaderOffset: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  data: Uint8Array;
}

/**
 * Pure TypeScript ZIP reader using the Central Directory so it can validate EPUB container
 * structure (exact offset 0 mimetype, method 0, extraFieldLength 0) and inspect all files.
 */
export function readZipArchive(bytes: Uint8Array): ParsedZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder('utf-8');

  // Locate End of Central Directory signature 0x06054b50
  let eocdOffset = -1;
  const minPos = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: End of Central Directory signature not found.');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  const results: ParsedZipEntry[] = [];
  let ptr = centralDirOffset;

  for (let i = 0; i < entryCount; i++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) {
      throw new Error(`Invalid ZIP central directory header at index ${i}.`);
    }
    const compressionMethod = view.getUint16(ptr + 10, true);
    const expectedCrc = view.getUint32(ptr + 16, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const uncompressedSize = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const cdExtraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);
    const path = dec.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + cdExtraLen + commentLen;

    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid local file header for "${path}".`);
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    let data: Uint8Array;
    if (compressionMethod === 0) {
      data = new Uint8Array(rawSlice);
    } else if (compressionMethod === 8) {
      data = inflateSync(rawSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method ${compressionMethod} for "${path}".`);
    }

    if (crc32(data) !== expectedCrc) {
      throw new Error(`CRC-32 mismatch for ZIP entry "${path}".`);
    }

    results.push({
      path,
      compressionMethod,
      extraFieldLength: localExtraLen,
      localHeaderOffset,
      crc32: expectedCrc,
      compressedSize,
      uncompressedSize,
      data,
    });
  }

  return results;
}
