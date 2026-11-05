import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hasSameSiteRequestSource } from "#server/http/request-source.mjs";
import { acceptsUpdateGzip, prepareUpdateGzip, openUpdateGzip } from "./companion-update-compression.mjs";

export const COMPANION_UPDATE_MANIFEST_PATH = '/companion/v1/updates/windows-x64/stable';
export const COMPANION_UPDATE_BLOB_PREFIX = '/companion/v1/updates/blobs/';
export const COMPANION_OPTIONAL_RUNTIME_CAPABILITY = 'optional-runtime-v1';
const CAPABILITIES_HEADER = 'x-zoo-update-capabilities';
export const COMPANION_UPDATE_LIMITS = Object.freeze({ files: 4096, fileBytes: 512 * 1024 * 1024,
  totalBytes: 2 * 1024 * 1024 * 1024, envelopeBytes: 4 * 1024 * 1024, payloadBytes: 3 * 1024 * 1024 });
const RESERVED = new Set(['deployment.json', 'update-installed.json', 'release-manifest.json', 'plugins', 'legacy']);
const HEX_SHA = /^[a-f0-9]{64}$/;
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\.|$)/i;
const jsonBytes = value => Buffer.from(JSON.stringify(value) + '\n');
const invalid = message => { throw new Error(`Invalid companion update: ${message}`); };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const missing = error => error?.code === 'ENOENT';

export function validateCompanionUpdatePath(path) {
  if (typeof path !== 'string' || !path || path.length > 200 || /[\x00-\x1f\x7f<>:"\\|?*]/.test(path)) invalid('file path');
  const parts = path.split('/');
  if (parts.some(part => !part || part.length > 100 || part === '.' || part === '..' || /[. ]$/.test(part) || DEVICE_NAME.test(part))
      || RESERVED.has(parts[0].toLowerCase())) invalid('reserved or non-canonical path');
  return path;
}

export function validateCompanionUpdatePayload(payload) {
  if (!payload || payload.schemaVersion !== 1 || payload.product !== 'Zoo Companion' || payload.rid !== 'win-x64'
      || payload.channel !== 'stable' || typeof payload.version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(payload.version)
      || !Number.isSafeInteger(payload.build) || payload.build <= 0 || payload.build > 253402300799999
      || typeof payload.releaseId !== 'string' || !/^[0-9a-f]{32}$/.test(payload.releaseId)
      || !Array.isArray(payload.files) || !payload.files.length || payload.files.length > COMPANION_UPDATE_LIMITS.files) invalid('manifest fields');
  const paths = new Set(); let total = 0;
  for (const file of payload.files) {
    if (!file || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || file.bytes > COMPANION_UPDATE_LIMITS.fileBytes
        || typeof file.sha256 !== 'string' || !HEX_SHA.test(file.sha256)) invalid('file length or hash');
    const path = validateCompanionUpdatePath(file.path).toLowerCase();
    if (paths.has(path)) invalid('duplicate path');
    paths.add(path); total += file.bytes;
  }
  for (const path of paths) {
    const parts = path.split('/');
    while (parts.length > 1) { parts.pop(); if (paths.has(parts.join('/'))) invalid('file/directory path conflict'); }
  }
  if (total > COMPANION_UPDATE_LIMITS.totalBytes || !paths.has('zoo.desktop.exe')) invalid('incomplete or oversized application');
  if (payload.capabilities !== undefined && (!Array.isArray(payload.capabilities) || payload.capabilities.length > 16
      || new Set(payload.capabilities).size !== payload.capabilities.length
      || payload.capabilities.some(value => typeof value !== 'string' || !/^[a-z][a-z0-9-]{1,63}$/.test(value)))) invalid('capabilities');
  const runtimeFiles = [...paths].filter(path => path.startsWith('.runtime/'));
  if (payload.runtime !== undefined) {
    const version = /^10\.0\.(0|[1-9][0-9]{0,5})$/;
    const runtime = payload.runtime;
    if (!runtime || !version.test(runtime.minimumVersion) || !version.test(runtime.bundledVersion)
        || Number(runtime.bundledVersion.split('.')[2]) < Number(runtime.minimumVersion.split('.')[2])) invalid('runtime versions');
    const framework = `.runtime/shared/Microsoft.NETCore.App/${runtime.bundledVersion}/`;
    for (const required of ['.runtime/dotnet.exe', `.runtime/host/fxr/${runtime.bundledVersion}/hostfxr.dll`,
      ...['coreclr.dll', 'hostpolicy.dll', 'System.Private.CoreLib.dll', 'Microsoft.NETCore.App.deps.json',
        'Microsoft.NETCore.App.runtimeconfig.json'].map(name => framework + name),
      'Zoo.Desktop.runtimeconfig.json', 'Zoo.Agent.runtimeconfig.json', 'runtime-layout.json'])
      if (!paths.has(required.toLowerCase())) invalid('incomplete runtime layout');
  } else if (runtimeFiles.length) invalid('unsigned runtime declaration');
  return payload;
}

function decodeBase64(value, limit, label) {
  if (typeof value !== 'string' || value.length > Math.ceil(limit / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) invalid(label);
  const bytes = Buffer.from(value, 'base64');
  if (!bytes.length || bytes.length > limit || bytes.toString('base64') !== value) invalid(label);
  return bytes;
}

function publicKeyObject(value) {
  if (value?.type === 'public') return value;
  try {
    const n = decodeBase64(value?.modulus, 1024, 'public modulus'), e = decodeBase64(value?.exponent, 8, 'public exponent');
    if (n.length < 256) invalid('RSA key is smaller than 2048 bits');
    const key = createPublicKey({ key: { kty: 'RSA', n: n.toString('base64url'), e: e.toString('base64url') }, format: 'jwk' });
    if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048) invalid('RSA public key');
    return key;
  } catch { invalid('RSA public key'); }
}

export function verifyCompanionUpdateEnvelope(envelope, publicKey) {
  if (!envelope || envelope.schemaVersion !== 1 || jsonBytes(envelope).length > COMPANION_UPDATE_LIMITS.envelopeBytes) invalid('envelope');
  const bytes = decodeBase64(envelope.payload, COMPANION_UPDATE_LIMITS.payloadBytes, 'payload encoding');
  const signature = decodeBase64(envelope.signature, 1024, 'signature encoding');
  if (!verify('RSA-SHA256', bytes, publicKeyObject(publicKey), signature)) invalid('signature');
  let payload;
  try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { invalid('payload JSON'); }
  return validateCompanionUpdatePayload(payload);
}

// Checking every parent also rejects a junction used in place of a configured
// repository or app directory. No HTTP input ever becomes a filesystem path.
async function assertNoLinks(path, allowMissing = false) {
  let current = resolve(path);
  while (true) {
    try { if ((await lstat(current)).isSymbolicLink()) invalid('linked file or directory'); }
    catch (error) { if (!allowMissing || !missing(error)) throw error; }
    const parent = dirname(current); if (parent === current) return; current = parent;
  }
}

async function openRegular(path, maximum = Number.MAX_SAFE_INTEGER) {
  await assertNoLinks(path);
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > maximum) invalid('file type or size');
    return { handle, info };
  } catch (error) { await handle.close(); throw error; }
}

async function hashHandle(handle) {
  const hash = createHash('sha256');
  for await (const chunk of handle.createReadStream({ autoClose: false, start: 0 })) hash.update(chunk);
  return hash.digest('hex');
}

async function inspectFile(path) {
  const { handle, info } = await openRegular(path, COMPANION_UPDATE_LIMITS.fileBytes);
  try { return { bytes: info.size, sha256: await hashHandle(handle) }; }
  finally { await handle.close(); }
}

async function readJsonFile(path, maximum = COMPANION_UPDATE_LIMITS.envelopeBytes) {
  const { handle } = await openRegular(path, maximum);
  try { return JSON.parse((await handle.readFile('utf8')).replace(/^\uFEFF/, '')); }
  finally { await handle.close(); }
}

async function atomicWrite(path, bytes, mode = 0o644) {
  await assertNoLinks(path, true);
  const temp = join(dirname(path), `.${randomBytes(16).toString('hex')}.tmp`);
  try {
    const handle = await open(temp, 'wx', mode);
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
}

async function acquireOperationLock(path) {
  await assertNoLinks(path, true);
  const database = new DatabaseSync(path);
  try { database.exec('BEGIN EXCLUSIVE'); }
  catch (error) {
    database.close();
    if (error.errcode === 5 || error.errcode === 6) invalid('another update operation holds the lock');
    throw error;
  }
  // The OS releases SQLite's file lock even after a forced process exit. Keep
  // this path permanently: unlinking it could let two processes lock different
  // files with the same name. Old empty sentinel files are valid empty databases.
  return { close() { try { database.exec('ROLLBACK'); } finally { database.close(); } } };
}

export function resolveUpdateSigningKeyLocation({ signingDirectory, signingKeyFile } = {}, environment = process.env) {
  if (signingDirectory !== undefined && signingKeyFile !== undefined) invalid('choose a signing directory or signing key file');
  // Explicit fixture directories never consult the operator's real key.
  if (signingDirectory !== undefined) return { path: join(resolve(signingDirectory), 'private-key.pem'), allowCreate: true };
  const configured = signingKeyFile ?? environment.ZOO_UPDATE_SIGNING_KEY;
  if (typeof configured !== 'string' || !configured.trim()) invalid('set ZOO_UPDATE_SIGNING_KEY to an existing PEM file');
  return { path: resolve(configured), allowCreate: false };
}

export async function loadOrCreateUpdateSigningKey(signingDirectory, signingKeyFile) {
  const { path, allowCreate } = resolveUpdateSigningKeyLocation({ signingDirectory, signingKeyFile });
  const directory = dirname(path);
  if (allowCreate) { await assertNoLinks(directory, true); await mkdir(directory, { recursive: true, mode: 0o700 }); }
  let pem;
  try { pem = await readSigningKey(path); }
  catch (error) {
    if (!missing(error)) throw error;
    if (!allowCreate) invalid('configured signing key is missing; restore the existing key instead of generating one');
    const lock = await acquireOperationLock(join(directory, '.key-generation.lock'));
    try {
      try { pem = await readSigningKey(path); }
      catch (again) {
        if (!missing(again)) throw again;
        pem = generateKeyPairSync('rsa', { modulusLength: 3072,
          privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
        await atomicWrite(path, Buffer.from(pem), 0o600);
      }
    } finally { lock.close(); }
  }
  let privateKey;
  try { privateKey = createPrivateKey(pem); } catch { invalid('signing key cannot be read'); }
  if (privateKey.asymmetricKeyType !== 'rsa' || privateKey.asymmetricKeyDetails.modulusLength < 2048) invalid('RSA signing key');
  const publicKey = createPublicKey(privateKey), jwk = publicKey.export({ format: 'jwk' });
  return { privateKey, publicKey, updatePublicKey: {
    modulus: Buffer.from(jwk.n, 'base64url').toString('base64'), exponent: Buffer.from(jwk.e, 'base64url').toString('base64') } };
}

async function readSigningKey(path) {
  const { handle } = await openRegular(path, 16384);
  try { return await handle.readFile('utf8'); } finally { await handle.close(); }
}

function normalizeServerUrl(value) {
  let url;
  try { url = new URL(value); } catch { invalid('server origin'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash
      || url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase())) invalid('server origin');
  return url.origin;
}

async function applicationFiles(appDirectory) {
  await assertNoLinks(appDirectory);
  const files = [];
  async function walk(directory, prefix = '') {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!prefix && RESERVED.has(entry.name.toLowerCase())) continue;
      const path = prefix + entry.name; validateCompanionUpdatePath(path);
      if (entry.isSymbolicLink()) invalid('linked application entry');
      if (entry.isDirectory()) await walk(join(directory, entry.name), path + '/');
      else if (entry.isFile()) {
        files.push({ path, ...await inspectFile(join(directory, entry.name)) });
        if (files.length > COMPANION_UPDATE_LIMITS.files) invalid('too many application files');
      } else invalid('application file type');
    }
  }
  await walk(appDirectory);
  return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

async function existingPayload(path, publicKey) {
  try { return verifyCompanionUpdateEnvelope(await readJsonFile(path), publicKey); }
  catch (error) { if (missing(error)) return null; throw error; }
}

async function publishedRelease(path, publicKey) {
  let opened;
  try {
    opened = await openRegular(path, COMPANION_UPDATE_LIMITS.envelopeBytes);
    const bytes = await opened.handle.readFile();
    const payload = verifyCompanionUpdateEnvelope(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')), publicKey);
    return { bytes, payload };
  } catch (error) { if (missing(error)) return null; throw error; }
  finally { if (opened) await opened.handle.close(); }
}

function olderVersion(left, right) {
  const a = left.split('.').map(Number), b = right.split('.').map(Number);
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return a[index] < b[index];
  return false;
}

async function validateRuntimeBridge(repository, bridge, target) {
  if (bridge.runtime || !bridge.capabilities?.includes(COMPANION_OPTIONAL_RUNTIME_CAPABILITY)
      || bridge.build >= target.build || !olderVersion(bridge.version, target.version)) invalid('runtime bridge must be a capable older self-contained release');
  for (const name of ['Zoo.Agent.exe', 'Zoo.Update.exe', 'coreclr.dll', 'hostfxr.dll', 'hostpolicy.dll', 'System.Private.CoreLib.dll'])
    if (!bridge.files.some(file => file.path === name)) invalid('runtime bridge self-contained files');
  for (const name of ['Zoo.Desktop.runtimeconfig.json', 'Zoo.Agent.runtimeconfig.json']) {
    const file = bridge.files.find(entry => entry.path === name);
    if (!file || file.bytes > 65536) invalid('runtime bridge configuration');
    const path = join(repository, 'blobs', file.sha256), actual = await inspectFile(path);
    if (actual.bytes !== file.bytes || actual.sha256 !== file.sha256) invalid('runtime bridge configuration hash');
    const options = (await readJsonFile(path, 65536))?.runtimeOptions;
    if (!options || options.framework || options.frameworks || !Array.isArray(options.includedFrameworks)
        || !options.includedFrameworks.some(framework => framework.name === 'Microsoft.NETCore.App'
          && /^10\.0\.\d+$/.test(framework.version))) invalid('runtime bridge requires self-contained runtime configuration');
  }
}

// Preparation does not touch the public repository. The package publisher calls
// publishCompanionUpdate only after its directory replacement has succeeded.
export async function prepareCompanionUpdate({ packageDirectory, installedDirectory, repositoryDirectory, signingDirectory, signingKeyFile,
  serverUrl, version = '0.1.1', now = Date.now() }) {
  const app = join(resolve(packageDirectory), 'app');
  await assertNoLinks(app);
  const key = await loadOrCreateUpdateSigningKey(signingDirectory, signingKeyFile);
  const old = installedDirectory ? await existingPayload(join(resolve(installedDirectory), 'app/update-installed.json'), key.publicKey) : null;
  const published = repositoryDirectory ? await existingPayload(join(resolve(repositoryDirectory), 'stable.json'), key.publicKey) : null;
  let runtime;
  try { runtime = await readJsonFile(join(app, 'runtime-layout.json')); }
  catch (error) { if (!missing(error)) throw error; }
  const payload = validateCompanionUpdatePayload({ schemaVersion: 1, product: 'Zoo Companion', rid: 'win-x64', channel: 'stable',
    version, build: Math.max(now, (old?.build ?? 0) + 1, (published?.build ?? 0) + 1),
    releaseId: randomBytes(16).toString('hex'), capabilities: [COMPANION_OPTIONAL_RUNTIME_CAPABILITY],
    ...(runtime ? { runtime } : {}), files: await applicationFiles(app) });
  const bytes = jsonBytes(payload);
  if (bytes.length > COMPANION_UPDATE_LIMITS.payloadBytes) invalid('payload size');
  const envelope = { schemaVersion: 1, payload: bytes.toString('base64'), signature: sign('RSA-SHA256', bytes, key.privateKey).toString('base64') };
  verifyCompanionUpdateEnvelope(envelope, key.publicKey);
  await atomicWrite(join(app, 'deployment.json'), jsonBytes({ serverUrl: normalizeServerUrl(serverUrl), updatePublicKey: key.updatePublicKey }));
  await atomicWrite(join(app, 'update-installed.json'), jsonBytes(envelope));
  return { payload, envelope, updatePublicKey: key.updatePublicKey };
}

export async function publishCompanionUpdate({ packageDirectory, repositoryDirectory, signingDirectory, signingKeyFile }) {
  const app = join(resolve(packageDirectory), 'app'), repository = resolve(repositoryDirectory);
  await assertNoLinks(app); await assertNoLinks(repository, true);
  const key = await loadOrCreateUpdateSigningKey(signingDirectory, signingKeyFile);
  const envelope = await readJsonFile(join(app, 'update-installed.json'));
  const payload = verifyCompanionUpdateEnvelope(envelope, key.publicKey);
  const deployment = await readJsonFile(join(app, 'deployment.json'));
  verifyCompanionUpdateEnvelope(envelope, deployment.updatePublicKey);
  const actual = await applicationFiles(app);
  if (JSON.stringify(actual) !== JSON.stringify(payload.files)) invalid('package files differ from signed manifest');
  await mkdir(repository, { recursive: true });
  const lock = await acquireOperationLock(join(repository, '.publish.lock'));
  let addedFiles = 0, reusedFiles = 0;
  try {
    const currentRelease = await publishedRelease(join(repository, 'stable.json'), key.publicKey);
    const current = currentRelease?.payload;
    if (current && (payload.build < current.build || payload.build === current.build && payload.releaseId !== current.releaseId
        || payload.releaseId === current.releaseId && payload.build !== current.build)) invalid('release build must increase');
    if (current?.releaseId === payload.releaseId && JSON.stringify(current) !== JSON.stringify(payload)) invalid('release id cannot identify different content');
    const blobs = join(repository, 'blobs'); await assertNoLinks(blobs, true); await mkdir(blobs, { recursive: true });
    for (const file of payload.files) {
      const target = join(blobs, file.sha256);
      try {
        const existing = await inspectFile(target);
        if (existing.bytes !== file.bytes || existing.sha256 !== file.sha256) invalid('corrupt repository blob');
        reusedFiles++; await prepareUpdateGzip(repository, file, assertNoLinks); continue;
      } catch (error) { if (!missing(error)) throw error; }
      const temporary = join(blobs, `.${randomBytes(16).toString('hex')}.tmp`);
      try {
        const source = join(app, ...file.path.split('/'));
        await assertNoLinks(source);
        await copyFile(source, temporary, constants.COPYFILE_EXCL);
        const copied = await inspectFile(temporary);
        if (copied.bytes !== file.bytes || copied.sha256 !== file.sha256) invalid('application changed during publication');
        await rename(temporary, target); addedFiles++;
        await prepareUpdateGzip(repository, file, assertNoLinks);
      } finally { await rm(temporary, { force: true }); }
    }
    // Old self-contained clients cannot install an app-relative runtime. Keep
    // one signed, self-contained bridge that already understands that layout.
    // Publish it first so interrupted publication still has a usable old feed.
    if (payload.runtime) {
      const bridge = await publishedRelease(join(repository, 'bridge.json'), key.publicKey);
      const candidate = bridge ?? (current && !current.runtime ? currentRelease : null);
      if (candidate) {
        await validateRuntimeBridge(repository, candidate.payload, payload);
        if (!bridge) await atomicWrite(join(repository, 'bridge.json'), candidate.bytes);
      }
    }
    // Readers observe either the complete old release or the complete new one.
    await atomicWrite(join(repository, 'stable.json'), jsonBytes(envelope));
    return { version: payload.version, build: payload.build, releaseId: payload.releaseId, addedFiles, reusedFiles };
  } finally { lock.close(); }
}

function sendJson(request, response, status, body, headers = {}) {
  const bytes = jsonBytes(body);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': bytes.length,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'", ...headers });
  response.end(request.method === 'HEAD' ? undefined : bytes); return true;
}

export function createCompanionUpdateHttp({ repositoryDirectory, authorize = () => false,
  clientIp = request => request.socket?.remoteAddress ?? 'unknown', now = Date.now } = {}) {
  const repository = repositoryDirectory ? resolve(repositoryDirectory) : null;
  const manifestRequests = new Map();
  return async (request, response, url) => {
    const rawPath = (request.url ?? '').split('?')[0];
    if (!rawPath.startsWith('/companion/v1/updates') && !url.pathname.startsWith('/companion/v1/updates')) return false;
    const blobMatch = /^\/companion\/v1\/updates\/blobs\/([a-f0-9]{64})$/.exec(rawPath);
    if (rawPath !== url.pathname || url.search || rawPath !== COMPANION_UPDATE_MANIFEST_PATH && !blobMatch)
      return sendJson(request, response, 404, { code: 'update_not_found', error: 'Update resource not found.' });
    if (!['GET', 'HEAD'].includes(request.method))
      return sendJson(request, response, 405, { code: 'method_not_allowed', error: 'Use GET or HEAD.' }, { Allow: 'GET, HEAD' });
    if (blobMatch) {
      if (!hasSameSiteRequestSource(request))
        return sendJson(request, response, 403, { code: 'UPDATE_SOURCE_REQUIRED', error: '请从本站下载更新。' },
          { Vary: 'Cookie, Authorization', 'Cross-Origin-Resource-Policy': 'same-origin' });
      if (!await authorize(request, { kind: 'blob', hash: blobMatch[1] }))
        return sendJson(request, response, 401, { code: 'UPDATE_ACCOUNT_REQUIRED',
          error: '请先登录网站账户再下载更新；旧版伴侣请从已登录的网站下载完整新版。' }, { Vary: 'Cookie, Authorization' });
    } else {
      // Older clients may inspect the small signed feed before logging in. Do
      // not let that compatibility endpoint become an unbounded anonymous feed.
      const time = now();
      for (const [ip, entry] of manifestRequests) if (entry.until <= time) manifestRequests.delete(ip);
      const ip = String(clientIp(request)).slice(0, 128);
      const entry = manifestRequests.get(ip) ?? { count: 0, until: time + 60000 };
      if (++entry.count > 60 || manifestRequests.size >= 10000 && !manifestRequests.has(ip))
        return sendJson(request, response, 429, { code: 'update_rate_limited', error: '请稍后重试更新检查。' }, { 'Retry-After': '60' });
      manifestRequests.set(ip, entry);
    }
    if (!repository) return sendJson(request, response, 404, { code: 'update_unavailable', error: 'No companion update is configured.' });
    let opened;
    try {
      const capable = String(request.headers[CAPABILITIES_HEADER] ?? '').split(',')
        .some(value => value.trim() === COMPANION_OPTIONAL_RUNTIME_CAPABILITY);
      const path = blobMatch ? join(repository, 'blobs', blobMatch[1]) : join(repository, 'stable.json');
      if (!blobMatch && !capable) {
        try { opened = await openRegular(join(repository, 'bridge.json'), COMPANION_UPDATE_LIMITS.envelopeBytes); }
        catch (error) { if (!missing(error)) throw error; }
      }
      opened ??= await openRegular(path, blobMatch ? COMPANION_UPDATE_LIMITS.fileBytes : COMPANION_UPDATE_LIMITS.envelopeBytes);
      const hash = await hashHandle(opened.handle);
      if (blobMatch && hash !== blobMatch[1]) invalid('repository blob hash');
      let compressed = false;
      if (blobMatch && acceptsUpdateGzip(request.headers['accept-encoding'])) {
        const gzip = await openUpdateGzip(repository, hash, opened.info.size, { assertNoLinks, openRegular, hashHandle });
        if (gzip) { await opened.handle.close(); opened = gzip; compressed = true; }
      }
      const headers = { 'Content-Type': blobMatch ? 'application/octet-stream' : 'application/json; charset=utf-8',
        'Content-Length': opened.info.size, ETag: `"${hash}${compressed ? '-gzip' : ''}"`,
        ...(compressed ? { 'Content-Encoding': 'gzip' } : {}),
        ...(blobMatch ? { 'Cross-Origin-Resource-Policy': 'same-origin' } : {}),
        'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' + (blobMatch ? ', Accept-Encoding' : ', X-Zoo-Update-Capabilities'),
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" };
      const tags = String(request.headers['if-none-match'] ?? '').split(',').map(value => value.trim().replace(/^W\//, ''));
      if (tags.includes(headers.ETag) || tags.includes('*')) {
        delete headers['Content-Length']; response.writeHead(304, headers); response.end();
        await opened.handle.close(); return true;
      }
      response.writeHead(200, headers);
      if (request.method === 'HEAD') { response.end(); await opened.handle.close(); return true; }
      const stream = opened.handle.createReadStream({ start: 0, autoClose: true });
      stream.on('error', () => response.destroy()); response.on('close', () => stream.destroy()); stream.pipe(response);
      return true;
    } catch (error) {
      if (opened) await opened.handle.close().catch(() => {});
      if (response.headersSent) { response.destroy(); return true; }
      // Do not reveal filesystem names or signing-key details to callers.
      return sendJson(request, response, missing(error) ? 404 : 503,
        { code: missing(error) ? 'update_unavailable' : 'update_invalid', error: 'Companion update is unavailable.' });
    }
  };
}
