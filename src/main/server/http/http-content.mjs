import { createHash } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';

export function acceptedEncodings(header = '') {
  const preferences = new Map(String(header).toLowerCase().split(',').map(part => {
    const [name, ...parameters] = part.trim().split(';');
    const quality = parameters.find(value => value.trim().startsWith('q='));
    const number = quality ? Number(quality.trim().slice(2)) : 1;
    return [name, Number.isFinite(number) && number >= 0 && number <= 1 ? number : 0];
  }));
  return ['br', 'gzip'].map(name => ({ name, quality: preferences.get(name) ?? preferences.get('*') ?? 0 }))
    .filter(item => item.quality > 0).sort((a, b) => b.quality - a.quality).map(item => item.name);
}

export function contentTag(content, encoding = 'identity') {
  return `"${createHash('sha256').update(content).digest('hex')}-${encoding}"`;
}

export function prepareContent(request, content, { etag = false, compress = true, encoded = null } = {}) {
  let bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
  let encoding = encoded;
  if (!encoded && compress && !request.zooPreview && bytes.length > 1024) {
    encoding = acceptedEncodings(request.headers['accept-encoding'])[0];
    if (encoding === 'br') bytes = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } });
    else if (encoding === 'gzip') bytes = gzipSync(bytes, { level: 6 });
  }
  return { bytes, encoding, tag: etag && contentTag(bytes, encoding) };
}

export function sendPrepared(request, response, { bytes, encoding, tag }, { status = 200, type = 'application/octet-stream',
  cache = 'no-store', compress = true, headers = {} } = {}) {
  const metadata = { 'Content-Type': type, 'Content-Length': bytes.length, 'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff', ...(compress ? { Vary: 'Accept-Encoding' } : {}),
    ...(encoding ? { 'Content-Encoding': encoding } : {}), ...(tag ? { ETag: tag } : {}), ...headers };
  if (tag && ['GET', 'HEAD'].includes(request.method) && String(request.headers['if-none-match'] ?? '').split(',')
    .some(value => value.trim() === '*' || value.trim().replace(/^W\//, '') === tag)) {
    delete metadata['Content-Length'];
    response.writeHead(304, metadata); response.end(); return;
  }
  response.writeHead(status, metadata);
  response.end(request.method === 'HEAD' ? undefined : bytes);
}

export function sendContent(request, response, content, options) {
  sendPrepared(request, response, prepareContent(request, content, options), options);
}
