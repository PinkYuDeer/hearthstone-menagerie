import { readFile, stat, readdir, realpath } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep, extname, join } from 'node:path';
import { readReleasePointer, readReleaseManifest } from "./release-state.mjs";
import { acceptedEncodings, sendContent } from "./http-content.mjs";

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const missing = () => Object.assign(new Error('文件不存在'), { status: 404 });
const inside = (root, file) => { const path = relative(root, file); return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path); };

export function createStaticHttp({ staticDirectory, releaseRoot }) {
  const manifests = new Map();
  function manifest(id) {
    if (!manifests.has(id)) manifests.set(id, readReleaseManifest(releaseRoot, id));
    return manifests.get(id);
  }
  async function locate(request, pathname) {
    // Sidecars are transport representations, never public URL aliases.
    // In particular they must not bypass a protected asset's dedicated route.
    if (/\.(?:br|gz)$/i.test(pathname)) throw missing();
    // Without a release root (the beta site) pages are served straight from dist.
    const pointer = !request.zooPreview && releaseRoot && readReleasePointer(releaseRoot);
    const name = pathname.replace(/^\/+/, '');
    const candidates = pointer ? [pointer.current] : [null];
    // A page already open during publication can still request its immutable
    // assets. Only manifest-declared hashed files may cross version boundaries.
    if (pointer && /\.[a-f0-9]{12}\.[^/]+$/.test(name)) {
      candidates.push(pointer.previous, ...(await readdir(join(releaseRoot, 'versions'))));
    }
    for (const id of new Set(candidates)) {
      if (pointer && !id) continue;
      const root = id ? join(releaseRoot, 'versions', id) : staticDirectory;
      const file = resolve(root, name);
      if (!inside(root, file)) throw Object.assign(new Error('禁止访问该路径'), { status: 403 });
      let entry;
      if (id) {
        try { entry = manifest(id).files.find(item => item.path === name); }
        catch (error) { if (error.code === 'ENOENT' && id !== pointer.current) continue; throw error; }
        if (!entry || id !== pointer.current && !entry.immutable) continue;
      }
      try {
        if (!(await stat(file)).isFile()) continue;
        if (!inside(await realpath(root), await realpath(file))) throw Object.assign(new Error('禁止访问该路径'), { status: 403 });
        return { file, entry, root };
      } catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) continue; throw error; }
    }
    throw missing();
  }
  async function send(request, response, pathname, { headers = {}, cache, beforeSend } = {}) {
    const asset = await locate(request, pathname);
    const type = TYPES[extname(asset.file).toLowerCase()] ?? 'application/octet-stream';
    let bytes, encoding;
    if (!request.zooPreview && /^(?:text\/|application\/(?:json|wasm))|image\/svg/.test(type)) {
      for (const name of acceptedEncodings(request.headers['accept-encoding'])) {
        try { bytes = await readFile(asset.file + (name === 'br' ? '.br' : '.gz')); encoding = name; break; }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    }
    bytes ??= await readFile(asset.file);
    beforeSend?.(asset.file);
    sendContent(request, response, bytes, { type, encoded: encoding, etag: !request.zooPreview,
      compress: !request.zooPreview && Boolean(encoding || /^(?:text\/|application\/json)|image\/svg/.test(type)),
      cache: request.zooPreview ? 'no-store' : cache ?? (asset.entry?.immutable ? 'public, max-age=31536000, immutable' : 'private, no-cache'), headers });
  }
  return { locate, send };
}
