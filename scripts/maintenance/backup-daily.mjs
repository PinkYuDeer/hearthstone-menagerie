import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, constants } from 'node:fs';
import { appendFile, copyFile, lstat, mkdir, open, readFile, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { backupsRoot, localConfigRoot, logsRoot, sharedBackupsRoot } from '#server/paths.mjs';

const OWNER = 'zoo-beta-daily-v1', SHARED_OWNER = 'zoo-online-backup-v1';
const ID = /^\d{8}T\d{9}Z-[a-f0-9-]{36}$/, DAY = /^\d{4}-\d{2}-\d{2}$/;
const ROOT = sharedBackupsRoot;
const selected = path => /^sqlite\/formal-beta(?:-ingest)?\.sqlite$/.test(path) || path.startsWith('attachments/formal-beta/');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw Object.assign(new Error(code), { code }); };
async function hash(file) { const h = createHash('sha256'); for await (const chunk of createReadStream(file)) h.update(chunk); return h.digest('hex'); }
function child(root, path) {
  if (typeof path !== 'string' || path.includes('\\') || path.includes(':') || /[\x00-\x1f]/.test(path)
      || /[<>"|?*]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part)
        || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) fail('UNSAFE_PATH');
  const target = resolve(root, path), rel = relative(resolve(root), target);
  if (!rel || rel === '..' || rel.startsWith('..\\') || rel.startsWith('../') || isAbsolute(rel)) fail('UNSAFE_PATH');
  return target;
}
async function noLinks(path) {
  for (let p = resolve(path);;) {
    try { if ((await lstat(p)).isSymbolicLink()) fail('LINK_REJECTED'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const parent = dirname(p); if (parent === p) break; p = parent;
  }
}
async function regular(path, independent = false) {
  await noLinks(path); const s = await lstat(path);
  if (!s.isFile() || independent && s.nlink !== 1) fail('NON_REGULAR_FILE'); return s;
}
async function tree(root, sub = '', files = [], dirs = []) {
  await noLinks(join(root, sub));
  for (const entry of await readdir(join(root, sub), { withFileTypes: true })) {
    const path = sub ? `${sub}/${entry.name}` : entry.name; child(root, path);
    if (entry.isSymbolicLink()) fail('LINK_REJECTED');
    if (entry.isDirectory()) { dirs.push(path); await tree(root, path, files, dirs); }
    else if (entry.isFile()) files.push(path); else fail('NON_REGULAR_FILE');
  }
  return { files, dirs };
}
function records(root, files, onlyBeta = false) {
  if (!Array.isArray(files)) fail('INVALID_MANIFEST'); const seen = new Set();
  for (const f of files) {
    child(root, f.path); const key = f.path.toLowerCase();
    if (seen.has(key) || !/^(sqlite|attachments|postgres)\//.test(f.path) || onlyBeta && !selected(f.path)
        || !Number.isSafeInteger(f.bytes) || f.bytes < 0 || !/^[a-f0-9]{64}$/.test(f.sha256)) fail('INVALID_MANIFEST');
    seen.add(key);
  }
  if (onlyBeta && !['sqlite/formal-beta.sqlite', 'sqlite/formal-beta-ingest.sqlite'].every(p => seen.has(p))) fail('BETA_DATABASE_MISSING');
}
async function metadata(root, owner) {
  await regular(join(root, 'manifest.json'), true); await regular(join(root, 'complete.json'), true);
  const bytes = await readFile(join(root, 'manifest.json')), complete = await readFile(join(root, 'complete.json'));
  const m = JSON.parse(bytes), c = JSON.parse(complete);
  if (m.owner !== owner || m.version !== 1 || c.owner !== owner || c.manifestSha256 !== sha(bytes)) fail('COMPLETION_INVALID');
  records(root, m.files, owner === OWNER);
  const actual = await tree(root), expected = new Set(['manifest.json', 'complete.json', ...m.files.map(f => f.path)]);
  const emptyAllowed = owner === SHARED_OWNER ? new Set(['sqlite', 'attachments', ...(m.sources ?? []).map(s => s.attachments)]) : new Set();
  if (actual.files.length !== expected.size || actual.files.some(p => !expected.has(p))
      || actual.dirs.some(d => !emptyAllowed.has(d) && !m.files.some(f => f.path.startsWith(`${d}/`)))) fail('UNLISTED_CONTENT');
  return { m, digest: sha(bytes), completeDigest: sha(complete), dirs: actual.dirs };
}
async function verify(root, files, independent = false) {
  for (const f of files) { const p = child(root, f.path), s = await regular(p, independent);
    if (s.size !== f.bytes || await hash(p) !== f.sha256) fail('PAYLOAD_DIGEST_MISMATCH'); }
}
function day(date) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type).value).join('-');
}
async function local(root, date) {
  const data = await metadata(root, OWNER);
  if (data.m.day !== date || !ID.test(data.m.sourceId) || day(new Date(data.m.createdAt)) !== date) fail('LOCAL_MANIFEST_INVALID');
  await verify(root, data.m.files, true); return data;
}
async function removeOwned(root, date) {
  const data = await local(root, date); // Never remove an unknown file, link, or unowned tree.
  for (const path of [...data.m.files.map(f => f.path), 'complete.json', 'manifest.json']) {
    await regular(child(root, path), true); await unlink(child(root, path));
  }
  for (const dir of data.dirs.sort((a, b) => b.split('/').length - a.split('/').length)) {
    await noLinks(child(root, dir)); await rmdir(child(root, dir));
  }
  await noLinks(root); await rmdir(root);
}
function running(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; } catch (error) { if (error.code === 'ESRCH') return false; return true; }
}
async function acquireLock(path, now, events) {
  const value = { pid: process.pid, startedAt: now.toISOString(), token: randomUUID() };
  const bytes = JSON.stringify(value) + '\n';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const handle = await open(path, 'wx', 0o600);
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      return async () => {
        await regular(path, true);
        if (await readFile(path, 'utf8') === bytes) await unlink(path);
      };
    } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const stat = await regular(path, true), priorBytes = await readFile(path, 'utf8');
    let prior; try { prior = JSON.parse(priorBytes); } catch { /* Fresh incomplete locks remain held. */ }
    const started = Date.parse(prior?.startedAt);
    const stale = prior && Number.isSafeInteger(prior.pid) && prior.pid > 0 && Number.isFinite(started)
      ? !running(prior.pid) || now.getTime() - started > 2 * 60 * 60 * 1000
      : now.getTime() - stat.mtimeMs > 2 * 60 * 60 * 1000;
    if (!stale) fail('LOCK_HELD');
    const current = await regular(path, true);
    if (current.ino !== stat.ino || current.mtimeMs !== stat.mtimeMs || await readFile(path, 'utf8') !== priorBytes) continue;
    await unlink(path); events.push('STALE_LOCK_TAKEN');
  }
  fail('LOCK_HELD');
}
export async function importDaily({ snapshotRoot = join(ROOT, 'snapshots'), dailyRoot = join(backupsRoot, 'daily'), now = new Date(), dryRun = false } = {}) {
  snapshotRoot = resolve(snapshotRoot); dailyRoot = resolve(dailyRoot);
  const overlap = (a, b) => { const r = relative(a, b); return !r || r !== '..' && !r.startsWith('..\\') && !r.startsWith('../') && !isAbsolute(r); };
  if (overlap(snapshotRoot, dailyRoot) || overlap(dailyRoot, snapshotRoot)) fail('ROOTS_OVERLAP');
  await noLinks(snapshotRoot); await noLinks(dailyRoot);
  const today = day(now), boundary = new Date(`${today}T00:00:00Z`); boundary.setUTCDate(boundary.getUTCDate() - 6);
  const cutoff = boundary.toISOString().slice(0, 10), choices = new Map(), existing = new Map(), events = []; let releaseLock;
  try {
    if (!dryRun) { await mkdir(dailyRoot, { recursive: true }); releaseLock = await acquireLock(join(dailyRoot, '.daily.lock'), now, events); }
    for (const entry of await readdir(snapshotRoot, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) fail('LINK_REJECTED');
      if (!entry.isDirectory() || !ID.test(entry.name)) fail('UNEXPECTED_SNAPSHOT_ENTRY');
      const root = child(snapshotRoot, entry.name), data = await metadata(root, SHARED_OWNER), m = data.m;
      if (m.id !== entry.name || !Number.isFinite(Date.parse(m.createdAt))) fail('INVALID_SNAPSHOT');
      const date = day(new Date(m.createdAt)); if (date < cutoff || date > today || Date.parse(m.createdAt) > now.getTime()) continue;
      const files = m.files.filter(f => selected(f.path)); records(root, files, true);
      if (!Array.isArray(m.sources) || !['formal-beta', 'formal-beta-ingest'].every(name => m.sources.some(s => s.name === name && s.sqlite === `sqlite/${name}.sqlite` && s.attachments === `attachments/${name}`))) fail('BETA_SOURCE_MISSING');
      const prior = choices.get(date);
      if (!prior || Date.parse(m.createdAt) > Date.parse(prior.m.createdAt) || m.createdAt === prior.m.createdAt && m.id > prior.m.id) choices.set(date, { ...data, root, files });
    }
    let entries = []; try { entries = await readdir(dailyRoot, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    for (const entry of entries) {
      if (entry.name === '.daily.lock' && releaseLock) { await regular(join(dailyRoot, entry.name), true); continue; }
      if (entry.isSymbolicLink() || !entry.isDirectory() || !DAY.test(entry.name)) fail('UNKNOWN_LOCAL_ENTRY');
      existing.set(entry.name, await local(child(dailyRoot, entry.name), entry.name));
    }
    for (const item of choices.values()) await verify(item.root, item.files);
    const dates = [...choices.keys()].sort(), expired = [...existing.keys()].filter(d => d < cutoff); let copied = 0, unchanged = 0;
    for (const date of dates) {
      const item = choices.get(date), old = existing.get(date);
      if (old?.m.sourceId === item.m.id && old.m.sourceManifestSha256 === item.digest) { unchanged++; continue; }
      copied++; if (dryRun) continue;
      const target = child(dailyRoot, date), stage = child(dailyRoot, `.partial-${date}-${randomUUID()}`); await mkdir(stage);
      const m = { owner: OWNER, version: 1, day: date, createdAt: item.m.createdAt, sourceId: item.m.id, sourceManifestSha256: item.digest, files: item.files };
      const bytes = Buffer.from(JSON.stringify(m, null, 2) + '\n');
      await writeFile(join(stage, 'manifest.json'), bytes, { flag: 'wx', mode: 0o600 });
      for (const f of item.files) {
        const from = child(item.root, f.path), to = child(stage, f.path); await verify(item.root, [f]);
        await noLinks(to); await mkdir(dirname(to), { recursive: true }); await copyFile(from, to, constants.COPYFILE_EXCL);
        await verify(stage, [f], true); await verify(item.root, [f]);
      }
      const after = await metadata(item.root, SHARED_OWNER);
      if (after.digest !== item.digest || after.completeDigest !== item.completeDigest) fail('SOURCE_CHANGED');
      await writeFile(join(stage, 'complete.json'), JSON.stringify({ owner: OWNER, manifestSha256: sha(bytes) }) + '\n', { flag: 'wx', mode: 0o600 });
      await local(stage, date); if (old) await removeOwned(target, date); await noLinks(target); await rename(stage, target);
    }
    if (!dryRun) for (const date of expired) await removeOwned(child(dailyRoot, date), date);
    return { ok: true, dryRun, events, dates, copied, unchanged, expiredDates: expired.sort(), files: [...choices.values()].reduce((n, i) => n + i.files.length, 0) };
  } catch (error) { error.events = events; throw error; }
  finally { if (releaseLock) await releaseLock(); }
}
export async function runUnifiedBackup({ configFile = join(localConfigRoot, 'backup.json') } = {}) {
  await regular(configFile); const { unifiedEntry, ...config } = JSON.parse(await readFile(configFile, 'utf8'));
  if (typeof unifiedEntry !== 'string' || !isAbsolute(unifiedEntry)) fail('UNIFIED_ENTRY_MISSING');
  await regular(unifiedEntry);
  // The existing cross-repository CLI rejects unknown configuration keys.
  const temporary = join(dirname(configFile), `.backup-unified-${randomUUID()}.json`);
  await writeFile(temporary, JSON.stringify(config), { flag: 'wx', mode: 0o600 });
  try {
    await new Promise((ok, no) => { const p = spawn(process.execPath, [unifiedEntry, '--destination', ROOT, '--config', temporary], { windowsHide: true, stdio: 'ignore' });
      p.once('error', () => no(Object.assign(new Error('UNIFIED_BACKUP_FAILED'), { code: 'UNIFIED_BACKUP_FAILED' })));
      p.once('close', code => code === 0 ? ok() : no(Object.assign(new Error('UNIFIED_BACKUP_FAILED'), { code: 'UNIFIED_BACKUP_FAILED', exitCode: code }))); });
  } finally { await regular(temporary, true); await unlink(temporary); }
}
async function logRun(result) {
  await noLinks(logsRoot); await mkdir(logsRoot, { recursive: true });
  const file = join(logsRoot, 'backup-daily.log'); await noLinks(file);
  try { await regular(file, true); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await appendFile(file, JSON.stringify(result) + '\n', { mode: 0o600 });
}
export async function main(args = process.argv.slice(2), { mirror = importDaily, unified = runUnifiedBackup, output = value => console.log(JSON.stringify(value)), logger = logRun } = {}) {
  if (args.some(a => !['--import-existing', '--dry-run'].includes(a)) || new Set(args).size !== args.length) fail('INVALID_ARGUMENT');
  const dryRun = args.includes('--dry-run'), result = { ok: true, startedAt: new Date().toISOString(), dryRun, steps: [] };
  let failure;
  const step = async (name, action) => {
    const startedAt = new Date().toISOString();
    try { const value = await action(); result.steps.push({ name, startedAt, endedAt: new Date().toISOString(), ok: true, ...value }); }
    catch (error) { failure ??= error; result.ok = false; result.steps.push({ name, startedAt, endedAt: new Date().toISOString(), ok: false,
      code: /^[A-Z_]+$/.test(error.code ?? '') ? error.code : 'DAILY_BACKUP_FAILED', events: error.events ?? [] }); }
  };
  if (!dryRun && !args.includes('--import-existing')) {
    // Preserve NY dates before the shared backup's independent retention runs.
    await step('mirror-before', () => mirror({ dryRun: false })); await step('unified', () => unified());
  }
  await step('mirror-after', () => mirror({ dryRun }));
  result.endedAt = new Date().toISOString();
  result.counts = result.steps.reduce((sum, s) => ({ copied: sum.copied + (s.copied ?? 0), unchanged: sum.unchanged + (s.unchanged ?? 0), expired: sum.expired + (s.expiredDates?.length ?? 0) }), { copied: 0, unchanged: 0, expired: 0 });
  await logger(result); output(result); if (failure) throw failure; return result;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => {
  console.error(JSON.stringify({ ok: false, code: /^[A-Z_]+$/.test(e.code ?? '') ? e.code : 'DAILY_BACKUP_FAILED' })); process.exitCode = 1;
});
