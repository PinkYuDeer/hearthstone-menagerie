import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';

const challengePrefix = '/.well-known/acme-challenge/';
const maximumContentBytes = 500;

function isCanonicalBase64Url(value) {
  return /^[A-Za-z0-9_-]+$/.test(value)
    && Buffer.from(value, 'base64url').toString('base64url') === value;
}

function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function respond(req, res, status, body = '') {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  if (status === 405) res.setHeader('Allow', 'GET, HEAD');
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}

/**
 * Serves only HTTP-01 key authorizations from the configured private directory.
 * Returns false for other paths, allowing the normal HTTPS gate to handle them.
 */
export function createAcmeHttpHandler({ directory, hostname }) {
  if (typeof directory !== 'string' || !directory) {
    throw new TypeError('An ACME challenge directory is required');
  }
  if (typeof hostname !== 'string' || !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(hostname)) {
    throw new TypeError('A fixed lowercase ACME hostname is required');
  }
  const challengeDirectory = path.resolve(directory);

  return async function handleAcmeHttp(req, res) {
    // Inspect the original path: URL normalization must not turn encoded paths or
    // traversal into a request for a valid challenge file.
    const pathname = String(req.url ?? '').split('?', 1)[0];
    if (!pathname.startsWith(challengePrefix)) return false;
    if (req.headers.host !== hostname) return respond(req, res, 421);
    if (req.method !== 'GET' && req.method !== 'HEAD') return respond(req, res, 405);

    const token = pathname.slice(challengePrefix.length);
    if (token.length < 20 || token.length > 150 || !isCanonicalBase64Url(token)) {
      return respond(req, res, 404);
    }

    let file;
    try {
      const filename = path.join(challengeDirectory, token);
      const before = await lstat(filename);
      if (!before.isFile() || before.isSymbolicLink() || before.size > maximumContentBytes) {
        return respond(req, res, 404);
      }
      file = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const opened = await file.stat();
      const after = await lstat(filename);
      if (!opened.isFile() || !after.isFile() || after.isSymbolicLink()
        || !sameFile(before, opened) || !sameFile(opened, after)
        || opened.size > maximumContentBytes) {
        return respond(req, res, 404);
      }

      // Bound reads even if another local process changes the file while open.
      const buffer = Buffer.alloc(maximumContentBytes + 1);
      let bytesRead = 0;
      while (bytesRead < buffer.length) {
        const read = await file.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead);
        if (read.bytesRead === 0) break;
        bytesRead += read.bytesRead;
      }
      if (bytesRead > maximumContentBytes) return respond(req, res, 404);
      const body = buffer.subarray(0, bytesRead).toString('utf8');
      const parts = body.split('.');
      if (parts.length !== 2 || parts[0] !== token || !isCanonicalBase64Url(parts[1])) {
        return respond(req, res, 404);
      }
      return respond(req, res, 200, body);
    } catch {
      return respond(req, res, 404);
    } finally {
      await file?.close();
    }
  };
}
