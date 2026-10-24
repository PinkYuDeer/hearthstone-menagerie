import { mkdir, cp, writeFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { resolve, join, isAbsolute, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { randomUUID, randomBytes, createHash, scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { REPOSITORY, FORMAL_REPOSITORY, BackupError, assertNoLinks, within, verifySnapshot, inspectSqlite, safeErrorCode } from './backup-core.mjs';

const fail = code => { throw new BackupError(code); };
export function dataFingerprints(file, tables = ['accounts', 'rooms', 'account_match_history']) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const result = {};
    if (tables === 'all') tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => row.name);
    for (const table of tables) {
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)) continue;
      const rows = db.prepare(`SELECT * FROM "${table.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort();
      const hash = createHash('sha256'); for (const row of rows) hash.update(row + '\n');
      result[table] = { rows: rows.length, sha256: hash.digest('hex') };
    }
    return result;
  } finally { db.close(); }
}
function scoreSummaries(file, accountStats) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const archived = db.prepare('SELECT room_id,state FROM account_match_history').all().map(row => [row.room_id, JSON.parse(row.state)]);
    const current = db.prepare('SELECT id,state FROM rooms').all().map(row => [row.id, JSON.parse(row.state)]);
    const rooms = Object.fromEntries([...archived, ...current]);
    return new Map(db.prepare('SELECT id,name FROM accounts ORDER BY id').all().map(account => [account.name, { id: account.id, stats: accountStats({ rooms }, account.name, { includeAnimals: false, includeMatches: false }) }]));
  } finally { db.close(); }
}
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const changedTables = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(table => JSON.stringify(before[table]) !== JSON.stringify(after[table]));
function snapshotRoomState(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return { version: 1, rooms: Object.fromEntries(db.prepare('SELECT id,state FROM rooms').all().map(row => [row.id, JSON.parse(row.state)])), sessions: {} }; }
  finally { db.close(); }
}
function temporaryLogin(file) {
  const db = new DatabaseSync(file);
  try {
    const account = db.prepare('SELECT id,name,password_hash,password_setup_required FROM accounts WHERE redeemed_invite_id IS NOT NULL ORDER BY id LIMIT 1').get();
    if (!account) fail('RESTORE_LOGIN_ACCOUNT_MISSING');
    const password = randomBytes(32).toString('hex'), salt = randomBytes(16).toString('hex');
    const key = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    db.prepare('UPDATE accounts SET password_hash=?,password_setup_required=0 WHERE id=?').run(`scrypt$${salt}$${key.toString('hex')}`, account.id);
    return { credentials: { name: account.name, password }, restore: () => {
      const copy = new DatabaseSync(file);
      try { copy.prepare('UPDATE accounts SET password_hash=?,password_setup_required=? WHERE id=?').run(account.password_hash, account.password_setup_required, account.id); }
      finally { copy.close(); }
    } };
  } finally { db.close(); }
}
export function installReadOnlyPreviewGuard(server) {
  const handlers = server.listeners('request'); server.removeAllListeners('request');
  server.on('request', (request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1:4176').pathname;
    if (!['GET', 'HEAD'].includes(request.method) && !(request.method === 'POST' && path === '/api/auth/login')) {
      response.writeHead(405, { 'Content-Type': 'application/json', Allow: 'GET, HEAD', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: 'Restore preview is read-only' })); return;
    }
    for (const handler of handlers) handler.call(server, request, response);
  });
}
export async function prepareRestoreDrill({ snapshot, destination, source = 'main', repository = REPOSITORY }) {
  if (!isAbsolute(snapshot ?? '') || !isAbsolute(destination ?? '') || !isAbsolute(repository)) fail('ABSOLUTE_RESTORE_PATH_REQUIRED');
  snapshot = resolve(snapshot); destination = resolve(destination); repository = resolve(repository);
  for (const protectedRoot of [REPOSITORY, FORMAL_REPOSITORY, repository, snapshot]) if (within(protectedRoot, destination) || within(destination, protectedRoot)) fail('RESTORE_DESTINATION_OVERLAP');
  await assertNoLinks(destination);
  const manifest = await verifySnapshot(snapshot);
  if (!manifest.sources.some(item => item.name === source)) fail('RESTORE_SOURCE_UNKNOWN');
  const selected = manifest.sources.find(item => item.name === source);
  const directory = join(destination, `drill-${new Date().toISOString().replace(/[-:.]/g, '')}-${randomUUID()}`);
  await mkdir(directory, { recursive: true });
  await cp(snapshot, join(directory, 'backup'), { recursive: true, dereference: false, errorOnExist: true, force: false });
  await verifySnapshot(join(directory, 'backup'));
  const dataDirectory = join(directory, 'runtime/data'); await mkdir(dataDirectory, { recursive: true });
  await cp(join(directory, 'backup', selected.sqlite), join(dataDirectory, 'rooms.json.sqlite'), { errorOnExist: true, force: false });
  await cp(join(directory, 'backup', selected.attachments), join(dataDirectory, 'attachments'), { recursive: true });
  const database = inspectSqlite(join(dataDirectory, 'rooms.json.sqlite'));
  const backupFingerprints = dataFingerprints(join(directory, 'backup', selected.sqlite));
  const restoredFingerprints = dataFingerprints(join(dataDirectory, 'rooms.json.sqlite'));
  if (JSON.stringify(backupFingerprints) !== JSON.stringify(restoredFingerprints)) fail('RESTORE_DATA_FINGERPRINT_MISMATCH');
  // Code and assets are copied outside both repositories before any app import.
  const codeDirectory = join(directory, 'runtime');
  for (const name of ['server.mjs', 'lib', 'dist']) {
    await assertNoLinks(join(repository, name));
    await cp(join(repository, name), join(codeDirectory, name), { recursive: true, dereference: false, filter: async path => { await assertNoLinks(path); return true; } });
  }
  for (const name of ['services/platform/contracts.ts', 'tools/formal-beta/acme-http.mjs', 'protocol']) {
    try { await stat(join(repository, name)); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    await mkdir(dirname(join(codeDirectory, name)), { recursive: true });
    await cp(join(repository, name), join(codeDirectory, name), { recursive: true, dereference: false, filter: async path => { await assertNoLinks(path); return true; } });
  }
  await writeFile(join(codeDirectory, 'package.json'), JSON.stringify({ private: true, type: 'module' }) + '\n', { flag: 'wx' });
  const report = { version: 1, directory, snapshot, source, dataDirectory, codeDirectory, database, preservation: { backup: backupFingerprints, restoredBeforeStartup: restoredFingerprints, exactMatch: true }, postgresArchive: manifest.postgres ? join(directory, 'backup', manifest.postgres.archive) : null, port: 4176, host: '127.0.0.1', started: false, running: false, httpPolicy: 'GET/HEAD plus POST /api/auth/login only' };
  report.startupEffects = { before: dataFingerprints(join(dataDirectory, 'rooms.json.sqlite'), 'all'), note: 'Application startup migrations run only in this isolated runtime; HTTP login/activity may also write its disposable copy.' };
  await writeFile(join(directory, 'restore-report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return report;
}
export async function startRestorePreview(report, { durationSeconds = 15 } = {}) {
  if (report.port !== 4176 || report.host !== '127.0.0.1' || !within(report.directory, report.dataDirectory) || !within(report.directory, report.codeDirectory)) fail('RESTORE_PREVIEW_GUARD');
  const runtimeSqlite = join(report.dataDirectory, 'rooms.json.sqlite');
  const backupSqlite = join(report.directory, 'backup', 'sqlite', `${report.source}.sqlite`);
  const { accountStats } = await import(pathToFileURL(join(report.codeDirectory, 'lib/account-stats.mjs')).href);
  const expectedSummaries = scoreSummaries(backupSqlite, accountStats);
  const { TournamentEngine } = await import(pathToFileURL(join(report.codeDirectory, 'lib/tournament.mjs')).href);
  const expectedRooms = new TournamentEngine(snapshotRoomState(backupSqlite)).listRooms();
  const { createServer } = await import(pathToFileURL(join(report.codeDirectory, 'server.mjs')).href);
  // Explicitly disable all external companion/oracle/Meng integrations in the copy.
  const server = await createServer({ dataFile: join(report.dataDirectory, 'rooms.json'), sqliteFile: join(report.dataDirectory, 'rooms.json.sqlite'), staticDirectory: join(report.codeDirectory, 'dist'), mengConfig: null, oracleGate: { enabled: false }, joinOrigin: 'http://127.0.0.1:4176', publicOrigin: 'http://127.0.0.1:4176', platformInternalToken: '', platformApiOrigin: '', formalCompanion: false });
  let login;
  try {
  installReadOnlyPreviewGuard(server);
  report.preservation.afterStartup = dataFingerprints(runtimeSqlite);
  report.preservation.startupChangedTables = Object.keys(report.preservation.backup).filter(table => JSON.stringify(report.preservation.backup[table]) !== JSON.stringify(report.preservation.afterStartup[table]));
  report.startupEffects.after = dataFingerprints(runtimeSqlite, 'all');
  report.startupEffects.changedTables = changedTables(report.startupEffects.before, report.startupEffects.after);
  const actualSummaries = scoreSummaries(runtimeSqlite, accountStats);
  report.preservation.accountScoreSummaries = { accounts: expectedSummaries.size, backupSha256: digest([...expectedSummaries]), restoredSha256: digest([...actualSummaries]), exactMatch: digest([...expectedSummaries]) === digest([...actualSummaries]) };
  if (!report.preservation.accountScoreSummaries.exactMatch) fail('RESTORE_SCORE_SUMMARY_MISMATCH');
    await new Promise((ok, no) => { server.once('error', no); server.listen(4176, '127.0.0.1', ok); });
    const response = await fetch('http://127.0.0.1:4176/', { signal: AbortSignal.timeout(10_000) });
    if (!response.ok || !(await response.text()).includes('<html')) fail('RESTORE_HTTP_CHECK_FAILED');
    const roomBefore = dataFingerprints(runtimeSqlite).rooms;
    const denied = await fetch('http://127.0.0.1:4176/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(10_000) });
    if (denied.status !== 405) fail('RESTORE_READ_ONLY_CHECK_FAILED');
    login = temporaryLogin(runtimeSqlite);
    const authenticated = await fetch('http://127.0.0.1:4176/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:4176' }, body: JSON.stringify(login.credentials), signal: AbortSignal.timeout(10_000) });
    if (authenticated.status !== 200) fail('RESTORE_LOGIN_CHECK_FAILED');
    const cookie = authenticated.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    const profile = await fetch('http://127.0.0.1:4176/api/auth/me', { headers: { cookie }, signal: AbortSignal.timeout(10_000) });
    const restoredAccount = profile.status === 200 ? (await profile.json()).account : null;
    if (!restoredAccount || restoredAccount.name !== login.credentials.name || restoredAccount.id !== expectedSummaries.get(login.credentials.name)?.id) fail('RESTORE_SESSION_CHECK_FAILED');
    const scores = await fetch('http://127.0.0.1:4176/api/account/stats?view=summary', { headers: { cookie }, signal: AbortSignal.timeout(10_000) });
    if (scores.status !== 200) fail('RESTORE_SCORES_HTTP_FAILED');
    if (digest(await scores.json()) !== digest(expectedSummaries.get(login.credentials.name).stats)) fail('RESTORE_SCORES_HTTP_MISMATCH');
    const roomList = await fetch('http://127.0.0.1:4176/api/rooms', { headers: { cookie }, signal: AbortSignal.timeout(10_000) });
    if (roomList.status !== 200 || digest((await roomList.json()).rooms) !== digest(expectedRooms)) fail('RESTORE_ROOMS_HTTP_MISMATCH');
    if (JSON.stringify(roomBefore) !== JSON.stringify(dataFingerprints(runtimeSqlite).rooms)) fail('RESTORE_HTTP_CHANGED_ROOMS');
    report.started = true; report.running = true; report.httpStatus = response.status; report.previewUrl = 'http://127.0.0.1:4176/';
    report.acceptance = { login: true, session: true, accountIdentityMatchesBackup: true, scoreSummaryHttpStatus: scores.status, scoreSummaryMatchesBackup: true, roomListHttpStatus: roomList.status, roomSummariesMatchBackup: true, mutationBlockedStatus: denied.status, roomStateUnchangedByHttp: true, temporaryPasswordInMemoryOnly: true };
    await writeFile(join(report.directory, 'restore-report.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(`RESTORE_PREVIEW_READY ${report.previewUrl}; external copy: ${report.directory}`);
    if (durationSeconds > 0) await new Promise(ok => setTimeout(ok, durationSeconds * 1000));
  } finally {
    server.closeEventStreams(); server.closeAllConnections();
    await new Promise(ok => server.close(ok));
    login?.restore(); report.running = false; report.stoppedAt = new Date().toISOString();
    report.preservation.afterHttp = dataFingerprints(runtimeSqlite);
    report.startupEffects.httpChangedTables = changedTables(report.startupEffects.after ?? report.startupEffects.before, dataFingerprints(runtimeSqlite, 'all'));
    await writeFile(join(report.directory, 'restore-report.json'), JSON.stringify(report, null, 2) + '\n');
  }
  return report;
}
async function docker(args, { input, capture = false } = {}) {
  return new Promise((ok, no) => {
    const child = spawn('docker', args, { windowsHide: true, stdio: ['pipe', capture ? 'pipe' : 'ignore', 'ignore'] });
    let output = ''; const timer = setTimeout(() => child.kill(), 120_000);
    child.stdout?.on('data', chunk => { if (output.length < 200_000) output += chunk; });
    child.once('error', () => { clearTimeout(timer); no(new BackupError('RESTORE_DOCKER_FAILED')); });
    child.once('close', code => { clearTimeout(timer); code === 0 ? ok(output) : no(new BackupError('RESTORE_DOCKER_FAILED')); });
    if (input) pipeline(createReadStream(input), child.stdin).catch(() => child.kill()); else child.stdin.end();
  });
}
export async function restorePostgresIsolated(report) {
  if (!report.postgresArchive || !within(join(report.directory, 'backup'), report.postgresArchive)) fail('RESTORE_POSTGRES_GUARD');
  const container = `zoo-restore-drill-${randomUUID().replaceAll('-', '')}`;
  // New container, no bind mounts, no published ports, no external network.
  await docker(['run', '-d', '--rm', '--network', 'none', '--name', container, '--label', 'zoo.environment=restore-drill', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=zoo_restore_drill', 'postgres:18-alpine']);
  try {
    let ready = false;
    for (let i = 0; i < 80; i++) {
      try { await docker(['exec', container, 'pg_isready', '-U', 'postgres', '-d', 'zoo_restore_drill']); ready = true; break; }
      catch { await new Promise(ok => setTimeout(ok, 250)); }
    }
    if (!ready) fail('RESTORE_POSTGRES_NOT_READY');
    await docker(['exec', '-i', container, 'pg_restore', '-U', 'postgres', '-d', 'zoo_restore_drill', '--exit-on-error', '--no-owner', '--no-privileges'], { input: report.postgresArchive });
    const tableCount = (await docker(['exec', container, 'psql', '-U', 'postgres', '-d', 'zoo_restore_drill', '-Atc', "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'"], { capture: true })).trim();
    if (!/^\d+$/.test(tableCount) || Number(tableCount) < 1) fail('RESTORE_POSTGRES_TABLES_MISSING');
    report.postgresRestore = { ok: true, tables: Number(tableCount), network: 'none', publishedPorts: [] };
    await writeFile(join(report.directory, 'restore-report.json'), JSON.stringify(report, null, 2) + '\n');
    return report.postgresRestore;
  } finally { await docker(['rm', '-f', container]); }
}
export async function main(args = process.argv.slice(2)) {
  const options = {}, seen = new Set(); let start = false, pg = false, seconds = 15;
  for (let i = 0; i < args.length; i++) {
    const argument = args[i]; if (seen.has(argument)) fail('DUPLICATE_ARGUMENT'); seen.add(argument);
    if (argument === '--start') { start = true; continue; }
    if (argument === '--restore-postgres') { pg = true; continue; }
    const names = { '--snapshot': 'snapshot', '--destination': 'destination', '--source': 'source', '--repository': 'repository', '--duration-seconds': 'seconds' };
    if (!names[argument] || !args[i + 1] || args[i + 1].startsWith('--')) fail('INVALID_ARGUMENT');
    const value = args[++i]; if (argument === '--duration-seconds') seconds = Number(value); else options[names[argument]] = value;
  }
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 3600) fail('INVALID_PREVIEW_DURATION');
  const report = await prepareRestoreDrill(options);
  if (pg) await restorePostgresIsolated(report);
  if (start) await startRestorePreview(report, { durationSeconds: seconds });
  console.log(JSON.stringify(report, null, 2)); return report;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => {
  console.error(`RESTORE_DRILL_FAILED ${safeErrorCode(error)}`); process.exitCode = 1;
});
