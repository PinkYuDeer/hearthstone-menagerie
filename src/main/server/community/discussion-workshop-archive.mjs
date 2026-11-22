import { createHash } from 'node:crypto';
import { crc32, inflateRawSync } from 'node:zlib';
import { RoomError } from '#server/engine/room/engine.mjs';

export const WORKSHOP_MAX_ARCHIVE_BYTES = 20 * 1024 * 1024;
const fail = (message) => {
  throw new RoomError(message, 400);
};
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function checkExtra(extra) {
  let offset = 0;
  while (offset < extra.length) {
    if (offset + 4 > extra.length) fail('ZIP 扩展信息不完整');
    const kind = extra.readUInt16LE(offset),
      size = extra.readUInt16LE(offset + 2);
    if (offset + 4 + size > extra.length) fail('ZIP 扩展信息不完整');
    if (kind === 1 || kind === 0x9901) fail('ZIP 暂不支持 ZIP64 或加密文件');
    offset += 4 + size;
  }
}

// Validate bounded ZIP records and content without extracting paths or executing
// submitted files. The archive remains opaque bytes served only as a download.
export function validateWorkshopZip(dataUrl) {
  if (typeof dataUrl !== 'string') fail('请上传 ZIP 压缩文件');
  const match = /^data:application\/(?:zip|x-zip-compressed|octet-stream);base64,/.exec(dataUrl);
  if (!match) fail('请上传 ZIP 压缩文件');
  const base64 = dataUrl.slice(match[0].length);
  if (base64.length > Math.ceil(WORKSHOP_MAX_ARCHIVE_BYTES / 3) * 4) fail('ZIP 不能超过 20 MB');
  if (!base64 || base64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) fail('ZIP 文件编码无效');
  const data = Buffer.from(base64, 'base64');
  if (data.toString('base64') !== base64) fail('ZIP 文件编码无效');
  if (data.length > WORKSHOP_MAX_ARCHIVE_BYTES) fail('ZIP 不能超过 20 MB');
  if (data.length < 22) fail('ZIP 文件不完整');
  let end = -1;
  for (let offset = data.length - 22; offset >= Math.max(0, data.length - 65557); offset--) {
    if (data.readUInt32LE(offset) === 0x06054b50 && offset + 22 + data.readUInt16LE(offset + 20) === data.length) {
      end = offset;
      break;
    }
  }
  if (end < 0) fail('ZIP 文件缺少完整目录');
  const entries = data.readUInt16LE(end + 10),
    directorySize = data.readUInt32LE(end + 12),
    directoryOffset = data.readUInt32LE(end + 16);
  if (data.readUInt16LE(end + 4) || data.readUInt16LE(end + 6) || data.readUInt16LE(end + 8) !== entries)
    fail('ZIP 暂不支持分卷文件');
  if (entries === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) fail('ZIP 暂不支持 ZIP64');
  if (entries > 512) fail('ZIP 最多包含 512 个文件或目录');
  if (directoryOffset + directorySize !== end) fail('ZIP 目录位置无效');
  const localRanges = [],
    names = new Set();
  let offset = directoryOffset,
    totalSize = 0;
  for (let index = 0; index < entries; index++) {
    if (offset + 46 > end || data.readUInt32LE(offset) !== 0x02014b50) fail('ZIP 目录不完整');
    const flags = data.readUInt16LE(offset + 8),
      method = data.readUInt16LE(offset + 10),
      crc = data.readUInt32LE(offset + 16);
    const compressedSize = data.readUInt32LE(offset + 20),
      size = data.readUInt32LE(offset + 24),
      nameSize = data.readUInt16LE(offset + 28),
      extraSize = data.readUInt16LE(offset + 30),
      commentSize = data.readUInt16LE(offset + 32);
    const localOffset = data.readUInt32LE(offset + 42),
      recordEnd = offset + 46 + nameSize + extraSize + commentSize;
    if (recordEnd > end || !nameSize) fail('ZIP 文件目录无效');
    if (data.readUInt16LE(offset + 6) > 20 || flags & ~0x080e || ![0, 8].includes(method)) fail('ZIP 暂不支持加密或此压缩方式');
    if (data.readUInt16LE(offset + 34) || [compressedSize, size, localOffset].includes(0xffffffff))
      fail('ZIP 暂不支持分卷或 ZIP64');
    if (((data.readUInt32LE(offset + 38) >>> 16) & 0xf000) === 0xa000) fail('ZIP 不能包含符号链接');
    const nameBytes = data.subarray(offset + 46, offset + 46 + nameSize);
    let name;
    try {
      name = (
        flags & 0x0800 ? new TextDecoder('utf-8', { fatal: true }).decode(nameBytes) : nameBytes.toString('latin1')
      ).replaceAll('\\', '/');
    } catch {
      fail('ZIP 文件名编码无效');
    }
    if (
      name.includes('\0') ||
      name.startsWith('/') ||
      /^[A-Za-z]:/.test(name) ||
      name.split('/').includes('..') ||
      names.has(name)
    )
      fail('ZIP 文件路径无效或重复');
    names.add(name);
    checkExtra(data.subarray(offset + 46 + nameSize, offset + 46 + nameSize + extraSize));
    if (size > 32 * 1024 * 1024 || (totalSize += size) > 64 * 1024 * 1024) fail('ZIP 解压后单文件最多 32 MiB、总计最多 64 MiB');
    if (localOffset + 30 > directoryOffset || data.readUInt32LE(localOffset) !== 0x04034b50) fail('ZIP 文件头无效');
    const localNameSize = data.readUInt16LE(localOffset + 26),
      localExtraSize = data.readUInt16LE(localOffset + 28),
      start = localOffset + 30 + localNameSize + localExtraSize,
      finish = start + compressedSize;
    if (
      finish > directoryOffset ||
      data.readUInt16LE(localOffset + 6) !== flags ||
      data.readUInt16LE(localOffset + 8) !== method ||
      !data.subarray(localOffset + 30, localOffset + 30 + localNameSize).equals(nameBytes)
    )
      fail('ZIP 文件头与目录不一致');
    checkExtra(data.subarray(localOffset + 30 + localNameSize, start));
    if (
      !(flags & 8) &&
      (data.readUInt32LE(localOffset + 14) !== crc ||
        data.readUInt32LE(localOffset + 18) !== compressedSize ||
        data.readUInt32LE(localOffset + 22) !== size)
    )
      fail('ZIP 文件头与目录不一致');
    let localEnd = finish;
    if (flags & 8) {
      if (localEnd + 4 <= directoryOffset && data.readUInt32LE(localEnd) === 0x08074b50) localEnd += 4;
      if (
        localEnd + 12 > directoryOffset ||
        data.readUInt32LE(localEnd) !== crc ||
        data.readUInt32LE(localEnd + 4) !== compressedSize ||
        data.readUInt32LE(localEnd + 8) !== size
      )
        fail('ZIP 数据描述信息无效');
      localEnd += 12;
    }
    let content, decoded;
    try {
      if (method === 0) content = data.subarray(start, finish);
      else {
        decoded = inflateRawSync(data.subarray(start, finish), { maxOutputLength: size + 1, info: true });
        content = decoded.buffer;
      }
    } catch {
      fail('ZIP 压缩内容无法解码');
    }
    if (decoded && decoded.engine.bytesWritten !== compressedSize) fail('ZIP 压缩数据长度无效');
    if (content.length !== size || crc32(content) !== crc) fail('ZIP 文件内容校验失败');
    localRanges.push([localOffset, localEnd]);
    offset = recordEnd;
  }
  if (offset !== end) fail('ZIP 目录长度无效');
  localRanges.sort((a, b) => a[0] - b[0]);
  let previous = 0;
  for (const [start, finish] of localRanges) {
    if (start !== previous) fail('ZIP 文件内容位置无效');
    previous = finish;
  }
  if (previous !== directoryOffset) fail('ZIP 文件内容位置无效');
  return { data, size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
}

export function workshopArchiveInput(input) {
  if (input === undefined || input === null) return input;
  if (typeof input !== 'object' || Array.isArray(input)) fail('网站主题最多上传一个 ZIP');
  if (input.id !== undefined) {
    if (typeof input.id !== 'string' || !idPattern.test(input.id) || input.dataUrl !== undefined) fail('已有 ZIP 文件编号无效');
    return { id: input.id };
  }
  const name = input.name;
  if (
    typeof name !== 'string' ||
    !name.isWellFormed() ||
    !name.trim() ||
    [...name].length > 120 ||
    /[\x00-\x1f\x7f\/\\]/.test(name) ||
    !/^.+\.zip$/i.test(name.trim())
  )
    fail('ZIP 文件名无效');
  return { name: name.trim(), ...validateWorkshopZip(input.dataUrl) };
}
