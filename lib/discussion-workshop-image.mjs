import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { TournamentError } from './tournament.mjs';

// Workshop skin images: the format is always sniffed from the bytes. Browser
// MIME guesses, data URL labels and filename extensions are never trusted.
export const WORKSHOP_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const WORKSHOP_IMAGE_FORMATS = Object.freeze({
  png:{mime:'image/png',extension:'png'}, jpeg:{mime:'image/jpeg',extension:'jpg'},
  webp:{mime:'image/webp',extension:'webp'}, gif:{mime:'image/gif',extension:'gif'}, avif:{mime:'image/avif',extension:'avif'},
});
// Recommended ratio per slot. Backgrounds use cover, so an image may differ by
// up to this factor (at most one third of the long edge is cropped away).
export const WORKSHOP_SLOT_RATIOS = Object.freeze({ seat:[8,5], 'leaderboard-long':[20,3], 'leaderboard-short':[10,3], champion:[16,9] });
export const WORKSHOP_RATIO_TOLERANCE = 1.5;
const fail = message => { throw new TournamentError(message, 400); };
const crcTable = Uint32Array.from({ length:256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1;
  return value >>> 0;
});
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const value of buffer) crc = crcTable[(crc ^ value) & 255] ^ crc >>> 8;
  return (crc ^ 0xffffffff) >>> 0;
}
const ascii = (data, start, end) => data.toString('latin1', start, end);

export function sniffWorkshopImage(data) {
  if (data.length >= 8 && data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpeg';
  if (data.length >= 12 && ascii(data,0,4) === 'RIFF' && ascii(data,8,12) === 'WEBP') return 'webp';
  if (data.length >= 6 && /^GIF8[79]a$/.test(ascii(data,0,6))) return 'gif';
  if (data.length >= 12 && ascii(data,4,8) === 'ftyp') return 'avif';
  return null;
}

function pngInfo(data) {
  if (data.length < 45) fail('PNG 图片格式无效');
  let offset = 8, width, height, depth, colour, interlace, ended = false, palette = false, afterData = false;
  const compressed = [];
  while (offset < data.length) {
    if (offset + 12 > data.length) fail('PNG 图片不完整');
    const length = data.readUInt32BE(offset), end = offset + 12 + length;
    if (end > data.length) fail('PNG 图片不完整');
    const type = data.toString('ascii', offset + 4, offset + 8), chunk = data.subarray(offset + 8, end - 4);
    if (!/^[A-Za-z]{4}$/.test(type) || crc32(data.subarray(offset + 4,end - 4)) !== data.readUInt32BE(end - 4)) fail('PNG 图片校验失败');
    if (['acTL','fcTL','fdAT'].includes(type)) fail('请上传静态图片，暂不支持动画 PNG');
    if (offset === 8 && type !== 'IHDR') fail('PNG 图片缺少头信息');
    if (type === 'IHDR') {
      if (offset !== 8 || length !== 13) fail('PNG 图片头信息无效');
      width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4); depth = chunk[8]; colour = chunk[9]; interlace = chunk[12];
      checkSize(width, height);
      const depths = {0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
      if (!depths[colour]?.includes(depth) || chunk[10] !== 0 || chunk[11] !== 0 || interlace > 1) fail('PNG 图片头信息无效');
    } else if (type === 'PLTE') {
      if (compressed.length || palette || !length || length % 3 || length > 768 || colour === 3 && length / 3 > 2 ** depth || [0,4].includes(colour)) fail('PNG 调色板无效');
      palette = true;
    } else if (type === 'IDAT') {
      if (afterData || colour === 3 && !palette) fail('PNG 像素数据无效');
      compressed.push(chunk);
    } else if (type === 'IEND') {
      if (length !== 0 || !compressed.length || end !== data.length) fail('PNG 图片结束信息无效');
      ended = true;
    } else if (type[0] === type[0].toUpperCase()) fail('PNG 包含不支持的关键数据块');
    if (compressed.length && type !== 'IDAT') afterData = true;
    offset = end;
  }
  if (!ended) fail('PNG 图片不完整');
  const bits = depth * ({0:1,2:3,3:1,4:2,6:4}[colour]);
  const passes = interlace ? [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]] : [[0,0,1,1]];
  const rows = passes.map(([x,y,dx,dy]) => ({ width:Math.max(0,Math.ceil((width-x)/dx)), height:Math.max(0,Math.ceil((height-y)/dy)) }))
    .filter(pass => pass.width && pass.height).map(pass => ({ bytes:Math.ceil(pass.width * bits / 8), height:pass.height }));
  const expected = rows.reduce((sum, pass) => sum + (pass.bytes + 1) * pass.height, 0);
  let pixels;
  try { pixels = inflateSync(Buffer.concat(compressed), { maxOutputLength:expected + 1 }); }
  catch { fail('PNG 像素数据无法解码'); }
  if (pixels.length !== expected) fail('PNG 像素数据长度无效');
  let rowOffset = 0;
  for (const pass of rows) for (let row = 0; row < pass.height; row++) {
    if (pixels[rowOffset] > 4) fail('PNG 像素过滤方式无效');
    rowOffset += pass.bytes + 1;
  }
  return { width, height };
}

const frameMarkers = new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
function jpegInfo(data) {
  let offset = 2, width = 0, height = 0;
  while (offset < data.length) {
    if (data[offset] !== 0xff) fail('JPEG 标记无效');
    while (data[offset] === 0xff) offset++;
    const marker = data[offset++];
    if (marker === undefined || marker === 0xd9) fail('JPEG 图片缺少像素数据');
    if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
    if (offset + 2 > data.length) fail('JPEG 图片不完整');
    const length = data.readUInt16BE(offset);
    if (length < 2 || offset + length > data.length) fail('JPEG 图片不完整');
    if (frameMarkers.has(marker)) {
      if (width || length < 8) fail('JPEG 图片头信息无效');
      height = data.readUInt16BE(offset + 3); width = data.readUInt16BE(offset + 5);
      const components = data[offset + 7];
      if (!components || length !== 8 + 3 * components) fail('JPEG 图片头信息无效');
      checkSize(width, height);
    }
    if (marker === 0xda) {
      if (!width) fail('JPEG 图片缺少尺寸');
      if (data.lastIndexOf(Buffer.from([0xff,0xd9])) < offset + length) fail('JPEG 图片不完整');
      return { width, height };
    }
    offset += length;
  }
  return fail('JPEG 图片不完整');
}

function webpInfo(data) {
  if (data.length < 20 || data.readUInt32LE(4) + 8 !== data.length) fail('WebP 图片不完整');
  let offset = 12, canvas = null, bitstream = null;
  while (offset < data.length) {
    if (offset + 8 > data.length) fail('WebP 图片不完整');
    const type = ascii(data, offset, offset + 4), size = data.readUInt32LE(offset + 4), start = offset + 8, end = start + size;
    if (end > data.length) fail('WebP 图片不完整');
    const chunk = data.subarray(start, end);
    if (type === 'ANIM' || type === 'ANMF') fail('请上传静态图片，暂不支持动画 WebP');
    if (type === 'VP8X') {
      if (offset !== 12 || size < 10) fail('WebP 图片头信息无效');
      if (chunk[0] & 0x02) fail('请上传静态图片，暂不支持动画 WebP');
      canvas = { width:chunk.readUIntLE(4,3) + 1, height:chunk.readUIntLE(7,3) + 1 };
    } else if (type === 'VP8 ' || type === 'VP8L') {
      if (bitstream || offset !== 12 && !canvas) fail('WebP 图片结构无效');
      if (type === 'VP8 ') {
        if (size < 10 || chunk[0] & 1 || chunk[3] !== 0x9d || chunk[4] !== 0x01 || chunk[5] !== 0x2a) fail('WebP 图片头信息无效');
        bitstream = { width:chunk.readUInt16LE(6) & 0x3fff, height:chunk.readUInt16LE(8) & 0x3fff };
      } else {
        if (size < 5 || chunk[0] !== 0x2f || chunk.readUInt32LE(1) >>> 29) fail('WebP 图片头信息无效');
        const bits = chunk.readUInt32LE(1);
        bitstream = { width:(bits & 0x3fff) + 1, height:(bits >>> 14 & 0x3fff) + 1 };
      }
    } else if (offset === 12) fail('WebP 图片头信息无效');
    offset = end + (size & 1);
  }
  if (offset !== data.length || !bitstream) fail('WebP 图片缺少像素数据');
  if (canvas && (canvas.width !== bitstream.width || canvas.height !== bitstream.height)) fail('WebP 图片尺寸不一致');
  checkSize(bitstream.width, bitstream.height);
  return bitstream;
}

function gifInfo(data) {
  if (data.length < 14) fail('GIF 图片不完整');
  const width = data.readUInt16LE(6), height = data.readUInt16LE(8), table = size => 3 * 2 ** ((size & 7) + 1);
  checkSize(width, height);
  let offset = 13 + (data[10] & 0x80 ? table(data[10]) : 0), frames = 0;
  const blocks = () => {
    for (;;) {
      if (offset >= data.length) fail('GIF 图片不完整');
      const size = data[offset++];
      if (!size) return;
      offset += size;
    }
  };
  for (;;) {
    if (offset >= data.length) fail('GIF 图片不完整');
    const kind = data[offset++];
    if (kind === 0x3b) break;
    if (kind === 0x21) { offset++; blocks(); }
    else if (kind === 0x2c) {
      if (offset + 10 > data.length) fail('GIF 图片不完整');
      const flags = data[offset + 8];
      offset += 9 + (flags & 0x80 ? table(flags) : 0) + 1;
      blocks();
      if (++frames > 1) fail('请上传静态图片，暂不支持动画 GIF');
    } else fail('GIF 图片结构无效');
  }
  if (!frames) fail('GIF 图片缺少像素数据');
  return { width, height };
}

function boxes(data, start, end) {
  const result = [];
  for (let offset = start; offset < end;) {
    if (offset + 8 > end) fail('AVIF 图片不完整');
    let size = data.readUInt32BE(offset), header = 8;
    if (size === 1) {
      if (offset + 16 > end) fail('AVIF 图片不完整');
      size = Number(data.readBigUInt64BE(offset + 8)); header = 16;
    } else if (size === 0) size = end - offset;
    if (size < header || offset + size > end) fail('AVIF 图片不完整');
    result.push({ type:ascii(data, offset + 4, offset + 8), start:offset + header, end:offset + size });
    offset += size;
  }
  return result;
}
function avifInfo(data) {
  const top = boxes(data, 0, data.length), ftyp = top[0];
  if (ftyp?.type !== 'ftyp' || ftyp.end - ftyp.start < 8) fail('AVIF 图片头信息无效');
  const brands = [ascii(data, ftyp.start, ftyp.start + 4)];
  for (let offset = ftyp.start + 8; offset + 4 <= ftyp.end; offset += 4) brands.push(ascii(data, offset, offset + 4));
  if (!brands.includes('avif')) fail('请上传 PNG、JPEG、WebP、GIF 或 AVIF 图片');
  if (brands.includes('avis')) fail('请上传静态图片，暂不支持动画 AVIF');
  const meta = top.find(box => box.type === 'meta');
  if (!meta || !top.some(box => box.type === 'mdat')) fail('AVIF 图片缺少像素数据');
  const child = (box, type, skip = 0) => box && boxes(data, box.start + skip, box.end).find(item => item.type === type);
  const ipco = child(child(meta, 'iprp', 4), 'ipco');
  const sizes = ipco ? boxes(data, ipco.start, ipco.end).filter(box => box.type === 'ispe' && box.end - box.start >= 12)
    .map(box => ({ width:data.readUInt32BE(box.start + 4), height:data.readUInt32BE(box.start + 8) })) : [];
  if (!sizes.length) fail('AVIF 图片缺少尺寸');
  const largest = sizes.reduce((best, size) => size.width * size.height > best.width * best.height ? size : best);
  checkSize(largest.width, largest.height);
  return largest;
}

function checkSize(width, height) {
  if (!width || !height || width > 4096 || height > 4096 || width * height > 8388608) fail('图片尺寸须在 4096×4096 以内且不超过 8,388,608 像素');
}
const parsers = { png:pngInfo, jpeg:jpegInfo, webp:webpInfo, gif:gifInfo, avif:avifInfo };
const ratioText = value => String(Math.round(value * 100) / 100);
export function workshopRatioError(slot, width, height) {
  const [w, h] = WORKSHOP_SLOT_RATIOS[slot] || [];
  if (!w || !width || !height) return '';
  const target = w / h, actual = width / height, min = target / WORKSHOP_RATIO_TOLERANCE, max = target * WORKSHOP_RATIO_TOLERANCE;
  if (actual >= min - 1e-9 && actual <= max + 1e-9) return '';
  return `宽高比须在 ${ratioText(min)}:1 至 ${ratioText(max)}:1 之间（建议 ${w}:${h}，当前约 ${ratioText(actual)}:1），请裁剪后再上传`;
}

export function workshopImageFormat(data) {
  const format = sniffWorkshopImage(Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  return WORKSHOP_IMAGE_FORMATS[format] || WORKSHOP_IMAGE_FORMATS.png;
}

// Accept any image data URL label: the bytes decide the stored format.
export function validateWorkshopImage(dataUrl, slot) {
  const match = typeof dataUrl === 'string' ? /^data:image\/[a-z0-9.+-]{1,40};base64,/i.exec(dataUrl) : null;
  if (!match) fail('创意图片只支持 PNG、JPEG、WebP、GIF 或 AVIF 静态图片');
  const base64 = dataUrl.slice(match[0].length);
  if (base64.length > Math.ceil(WORKSHOP_MAX_IMAGE_BYTES / 3) * 4) fail('每张图片不能超过 2 MiB');
  if (!base64 || base64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) fail('图片编码无效');
  const data = Buffer.from(base64, 'base64');
  if (data.toString('base64') !== base64) fail('图片编码无效');
  if (data.length > WORKSHOP_MAX_IMAGE_BYTES) fail('每张图片不能超过 2 MiB');
  const format = sniffWorkshopImage(data);
  if (!format) fail('创意图片只支持 PNG、JPEG、WebP、GIF 或 AVIF 静态图片');
  const { width, height } = parsers[format](data);
  const ratio = slot === undefined ? '' : workshopRatioError(slot, width, height);
  if (ratio) fail(ratio);
  return { data, width, height, format, mimeType:WORKSHOP_IMAGE_FORMATS[format].mime, sha256:createHash('sha256').update(data).digest('hex') };
}

export function validateWorkshopPng(dataUrl) {
  const result = validateWorkshopImage(dataUrl);
  if (result.format !== 'png') fail('PNG 图片格式无效');
  return result;
}
