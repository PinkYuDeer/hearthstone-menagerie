export const slots = [
  { id: 'seat', label: '入座背景', width: 360 },
  { id: 'leaderboard-long', label: '积分榜长条', width: 840 },
  { id: 'leaderboard-short', label: '积分榜短条', width: 360 },
  { id: 'champion', label: '结算第一名大图', width: 840 }
] as const;
export type Slot = (typeof slots)[number];
const stored = /^\/api\/discussions\/images\/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const prefix = 'data:image/png;base64,';

// A local draft reaches this frame before its pixels have been validated by the server.
function staticPng(source: string) {
  if (!source.startsWith(prefix)) return false;
  const encoded = source.slice(prefix.length);
  if (!encoded.length || encoded.length > 2796204 || encoded.length % 4 || !/^[a-z\d+/]+={0,2}$/i.test(encoded)) return false;
  let bytes: string;
  try {
    bytes = atob(encoded);
  } catch {
    return false;
  }
  if (bytes.length > 2 * 1024 * 1024 || !bytes.startsWith('\x89PNG\r\n\x1a\n')) return false;
  const uint32 = (i: number) =>
    bytes.charCodeAt(i) * 0x1000000 + (bytes.charCodeAt(i + 1) << 16) + (bytes.charCodeAt(i + 2) << 8) + bytes.charCodeAt(i + 3);
  let imageData = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = uint32(offset);
    const type = bytes.slice(offset + 4, offset + 8);
    if (offset === 8 && (type !== 'IHDR' || size !== 13)) return false;
    if (['acTL', 'fcTL', 'fdAT'].includes(type) || size > bytes.length - offset - 12) return false;
    if (type === 'IHDR') {
      const width = uint32(offset + 8),
        height = uint32(offset + 12);
      if (offset !== 8 || !width || !height || width > 4096 || height > 4096 || width * height > 8388608) return false;
    }
    offset += size + 12;
    if (type === 'IEND') return size === 0 && offset === bytes.length && imageData;
    if (type === 'IDAT') imageData = true;
  }
  return false;
}
export function normalizePreviewImages(images: unknown) {
  const result = new Map<string, string>();
  if (!Array.isArray(images) || images.length > 4) return result;
  for (const image of images) {
    if (!image || !slots.some((slot) => slot.id === image.slot) || result.has(image.slot)) continue;
    const source = image.dataUrl || image.url;
    if (typeof source === 'string' && (stored.test(source) || staticPng(source))) result.set(image.slot, source);
  }
  return result;
}
export function acceptsPreviewMessage(event: MessageEvent, parent: Window, origin: string) {
  return event.source === parent && event.origin === origin && event.data?.type === 'zoo:workshop-preview';
}
