/**
 * Minimal ZIP reader and stored-method writer.
 * Owns archive bytes. Callers pass already-read entries onward; this module
 * does not touch the filesystem.
 */

const MAX_ENTRIES = 20000;
const MAX_ENTRY_BYTES = 32 * 1024 * 1024;
const MAX_TOTAL_BYTES = 80 * 1024 * 1024;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (~c) >>> 0;
}

function u16(bytes, offset) {
  if (offset < 0 || offset + 2 > bytes.length) {
    throw new Error("ZIP header is truncated");
  }
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function u32(bytes, offset) {
  if (offset < 0 || offset + 4 > bytes.length) {
    throw new Error("ZIP header is truncated");
  }
  return (
    (bytes[offset]
      | (bytes[offset + 1] << 8)
      | (bytes[offset + 2] << 16)
      | (bytes[offset + 3] << 24)) >>> 0
  );
}

function findEocd(bytes) {
  const min = Math.max(0, bytes.length - 22 - 65535);
  for (let i = bytes.length - 22; i >= min; i -= 1) {
    if (
      bytes[i] === 0x50
      && bytes[i + 1] === 0x4b
      && bytes[i + 2] === 0x05
      && bytes[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

function safePath(name) {
  const normalized = name.replaceAll("\\", "/").replace(/^\/+/, "");
  const parts = normalized.split("/").filter((part) => part && part !== "." && part !== "..");
  return parts.join("/");
}

async function inflateLimited(compressed, declaredSize) {
  const limit = Math.min(
    MAX_ENTRY_BYTES,
    declaredSize > 0 ? declaredSize : MAX_ENTRY_BYTES,
  );
  const stream = new Blob([compressed]).stream().pipeThrough(
    new DecompressionStream("deflate-raw"),
  );
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const step = await reader.read();
      if (step.done) break;
      total += step.value.length;
      if (total > limit) {
        throw new Error("uncompressed ZIP entry exceeds the size limit");
      }
      chunks.push(step.value);
    }
  } finally {
    reader.releaseLock?.();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * @param {Uint8Array} bytes
 * @returns {Promise<{ entries: { path: string, data: Uint8Array }[], warnings: string[] }>}
 */
export async function readZip(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new Error("ZIP input must be bytes");
  }
  const eocd = findEocd(bytes);
  if (eocd < 0) throw new Error("This file is not a ZIP archive");
  const entryCount = u16(bytes, eocd + 10);
  const cdSize = u32(bytes, eocd + 12);
  const cdOffset = u32(bytes, eocd + 16);
  if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error("This archive uses Zip64. Unzip it, then drop the folder.");
  }
  if (entryCount > MAX_ENTRIES) {
    throw new Error("This archive has too many files");
  }
  const warnings = [];
  const entries = [];
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;
  let total = 0;
  for (let n = 0; n < entryCount; n += 1) {
    if (cursor + 46 > bytes.length || cursor + 46 > cdEnd) {
      throw new Error("ZIP directory is truncated");
    }
    if (u32(bytes, cursor) !== 0x02014b50) {
      throw new Error("ZIP directory entry is invalid");
    }
    const flags = u16(bytes, cursor + 8);
    const method = u16(bytes, cursor + 10);
    const compressedSize = u32(bytes, cursor + 20);
    const uncompressedSize = u32(bytes, cursor + 24);
    const nameLength = u16(bytes, cursor + 28);
    const extraLength = u16(bytes, cursor + 30);
    const commentLength = u16(bytes, cursor + 32);
    const localOffset = u32(bytes, cursor + 42);
    const nameStart = cursor + 46;
    const nameBytes = bytes.subarray(nameStart, nameStart + nameLength);
    const path = safePath(new TextDecoder("utf-8", { fatal: false }).decode(nameBytes));
    cursor = nameStart + nameLength + extraLength + commentLength;
    if (!path || path.endsWith("/")) continue;
    if (flags & 0x1) {
      warnings.push(`${path}: skipped because it is encrypted`);
      continue;
    }
    if (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff) {
      warnings.push(`${path}: skipped because it uses Zip64`);
      continue;
    }
    if (uncompressedSize > MAX_ENTRY_BYTES) {
      warnings.push(`${path}: skipped because it is larger than 32 MB`);
      continue;
    }
    if (localOffset + 30 > bytes.length || u32(bytes, localOffset) !== 0x04034b50) {
      warnings.push(`${path}: skipped because its local header is missing`);
      continue;
    }
    const localName = u16(bytes, localOffset + 26);
    const localExtra = u16(bytes, localOffset + 28);
    const dataStart = localOffset + 30 + localName + localExtra;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) {
      warnings.push(`${path}: skipped because its bytes are truncated`);
      continue;
    }
    const compressed = bytes.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) {
      data = compressed;
    } else if (method === 8) {
      try {
        data = await inflateLimited(compressed, uncompressedSize);
      } catch (error) {
        warnings.push(`${path}: ${error instanceof Error ? error.message : "could not decompress"}`);
        continue;
      }
    } else {
      warnings.push(`${path}: skipped because compression method ${method} is unsupported`);
      continue;
    }
    total += data.length;
    if (total > MAX_TOTAL_BYTES) {
      warnings.push("Stopped reading the archive after 80 MB of text and documents");
      break;
    }
    entries.push({ path, data });
  }
  return { entries, warnings };
}

function dosDateTime(date) {
  const d = date instanceof Date ? date : new Date();
  const year = Math.max(1980, d.getUTCFullYear());
  const dosTime = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2);
  const dosDate = ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  return { dosTime, dosDate };
}

/**
 * Write an uncompressed ZIP. Names must already be safe basenames.
 * @param {{ name: string, text: string }[]} files
 * @returns {Uint8Array}
 */
export function zipStored(files) {
  const encoder = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;
  const { dosTime, dosDate } = dosDateTime(new Date("2026-01-01T00:00:00Z"));
  for (const file of files) {
    const name = encoder.encode(safePath(file.name));
    const data = encoder.encode(file.text);
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length + data.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0x800, true);
    view.setUint16(8, 0, true);
    view.setUint16(10, dosTime, true);
    view.setUint16(12, dosDate, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, data.length, true);
    view.setUint32(22, data.length, true);
    view.setUint16(26, name.length, true);
    view.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const cd = new DataView(central.buffer);
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, dosTime, true);
    cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint16(30, 0, true);
    cd.setUint16(32, 0, true);
    cd.setUint16(34, 0, true);
    cd.setUint16(36, 0, true);
    cd.setUint32(38, 0, true);
    cd.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const cdSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const end = new DataView(eocd.buffer);
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(4, 0, true);
  end.setUint16(6, 0, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  end.setUint16(20, 0, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let cursor = 0;
  for (const part of locals) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centrals) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);
  return out;
}
