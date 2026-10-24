// Local acceptance only: disposable accounts, website SQLite and PG database.
// The default formal database/container is prepared but never used for fixtures.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { deploymentConfig } from './config.mjs';
import { prepareFormalBetaDatabase, startFormalBeta } from './run.mjs';
import { COMPACT_EVENT_FIELDS, COMPACT_EVENT_KINDS } from '../../services/platform/compact-events.ts';

export function compactSmokeEvents(events) {
  const pack = value => Array.isArray(value) ? value.map(pack) : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).map(([key, child]) => [COMPACT_EVENT_FIELDS.includes(key)
      ? String(COMPACT_EVENT_FIELDS.indexOf(key) + 1) : '_' + key, pack(child)])) : value;
  const contexts = [], rows = events.map(value => {
    const context = [value.sessionId, value.sourceId, value.phase];
    let at = contexts.findIndex(saved => JSON.stringify(saved) === JSON.stringify(context));
    if (at < 0) { at = contexts.length; contexts.push(context); }
    const kindId = COMPACT_EVENT_KINDS.indexOf(value.kind) + 1;
    assert.ok(kindId > 0);
    return [value.eventId, String(value.sequence), value.sequence, value.observedAt, value.offset,
      value.gameRound, at, kindId, pack(value.data), null];
  });
  return { v: 1, p: 'formal-smoke/1', c: contexts, e: rows };
}

export function semanticSmokeEvents(names, { sessionId, gameUuid, owner = 1, eliminated = 8 } = {}) {
  const gameAccount = index => ({ hi: '84567', lo: String(90000 + index) });
  let sequence = 0;
  const event = (kind, data) => ({ eventId: `formal-smoke-${++sequence}`, sequence, kind,
    sessionId, sourceId: 'formal-smoke-semantic-core', gameRound: 2, phase: 'combat',
    observedAt: '2026-10-20T08:00:00Z', offset: String(sequence * 100), historical: false, data });
  return [event('game_started', { gameUuid }), event('player_registered', { playerId: owner, account: gameAccount(owner) }),
    event('identity_observed', { account: gameAccount(owner), battleTag: names[owner - 1] }),
    event('player_snapshot', { boundary: 'initial', players: names.map((name, index) => ({
      playerId: index + 1, name, account: gameAccount(index + 1), health: 30, armor: 0, tavernTier: 3, placement: index + 1,
      heroCardId: 'BG20_HERO_201', heroPowerDbId: 71464, heroPowerCardId: 'BG20_HERO_201p',
      lesserTrinketDbId: 112397, greaterTrinketDbId: 0,
    })) }), event('round_changed', { turn: 4, round: 2, phase: 'combat' }),
    event('player_changed', { playerId: eliminated, after: { health: 0 } }),
    event('player_outcome', { playerId: eliminated, placement: 8, finalPlacement: 8, eliminated: true,
      placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] })];
}

export function semanticTerminalSmokeEvents(names, { sessionId, startSequence = 7 } = {}) {
  let sequence = startSequence;
  const event = (kind, data, gameRound = 10, phase = 'combat') => ({
    eventId: `formal-smoke-${++sequence}`, sequence, kind, sessionId,
    sourceId: 'formal-smoke-semantic-core', gameRound, phase,
    observedAt: '2026-10-20T08:00:00Z', offset: String(sequence * 100), historical: false, data,
  });
  const events = [];
  // Player eight already has a first observed death in round two. Preserve it
  // while adding the remaining deaths and the complete terminal leaderboard.
  for (let playerId = 7; playerId >= 2; playerId--) events.push(event('player_changed', {
    playerId, after: { health: 0, placement: playerId },
  }, 10 - playerId));
  for (let playerId = 1; playerId <= 8; playerId++) events.push(event('player_outcome', {
    playerId, placement: playerId, finalPlacement: playerId, eliminated: playerId !== 1,
    placementStatus: 'final', evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'],
  }));
  events.push(event('player_snapshot', { boundary: 'game_end', players: names.map((name, index) => ({
    playerId: index + 1, name, health: index ? 0 : 10, placement: index + 1,
  })) }), event('game_ended', {}, 10, 'complete'));
  return events;
}

const wait = ms => new Promise(ok => setTimeout(ok, ms));
const execute = promisify(execFile);
async function protectedListeners() {
  if (process.platform !== 'win32') return null;
  const result = await execute('pwsh', ['-NoProfile', '-Command',
    'Get-NetTCPConnection -State Listen -LocalPort 4173,4175,4182 -ErrorAction SilentlyContinue | Select-Object LocalPort,OwningProcess | Sort-Object LocalPort | ConvertTo-Json -Compress'],
  { windowsHide: true });
  return JSON.parse(result.stdout.trim() || '[]');
}
async function eventually(label, operation, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const result = await operation(); if (result) return result; await wait(200); }
  throw new Error('Acceptance timed out: ' + label);
}

async function runPlatformTests(connectionString, directory, redact, files) {
  const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...files], {
    cwd: resolve(import.meta.dirname, '../..'), windowsHide: true,
    env: { ...process.env, PLATFORM_TEST_DATABASE_URL: connectionString }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', value => { output += value; });
  const code = await new Promise((ok, fail) => { child.once('error', fail); child.once('exit', ok); });
  await writeFile(join(directory, 'platform-tests.log'), redact(output));
  const value = { exitCode: code, files, summary: output.split(/\r?\n/).filter(line => /^ℹ (tests|pass|fail|skipped|duration_ms) /.test(line)) };
  console.log('FORMAL_SMOKE_PG_TESTS ' + JSON.stringify(value));
  return value;
}

export async function runFormalSmoke({ pgOnly = false, platformTestFiles = ['tests/platform/*.test.mjs'], priorPlatformReport } = {}) {
  const id = randomUUID().replaceAll('-', ''), directory = resolve('outputs/formal-beta/acceptance-' + id);
  await mkdir(directory, { recursive: true });
  const report = { status: 'running', startedAt: new Date().toISOString(), checks: [],
    ports: { website: 4176, platform: 4183, postgres: 55435 },
    scope: 'eight-player HTTP lifecycle with synthetic semantic facts; no desktop/game; no public login; no service switch',
    fullEightPlayerRoundtrip: false };
  const check = label => { report.checks.push(label); console.log('FORMAL_SMOKE_PASS ' + label); };
  let admin, runtime, databaseCreated = false, roleCreated = false;
  const protectedBefore = await protectedListeners();
  const database = 'zoo_formal_acceptance_' + id, role = 'zoo_formal_acceptance_role_' + id;
  const rolePassword = randomBytes(32).toString('hex'), password = randomBytes(24).toString('base64url');
  const hidden = [rolePassword, password];
  const redact = value => hidden.reduce((text, secret) => text.replaceAll(secret, '[redacted]'), String(value))
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/g, '[redacted-database-url]')
    .replace(/z(?:session|dev)_[A-Za-z0-9_-]+/g, '[redacted-bearer]');
  try {
    const adminConnection = await prepareFormalBetaDatabase(deploymentConfig());
    hidden.push(new URL(adminConnection).password);
    admin = new pg.Pool({ connectionString: adminConnection, max: 2, connectionTimeoutMillis: 5000 });
    await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${rolePassword}'`); roleCreated = true;
    await admin.query(`CREATE DATABASE ${database} OWNER ${role}`); databaseCreated = true;
    const connection = new URL(adminConnection); connection.username = role; connection.password = rolePassword; connection.pathname = '/' + database;
    check('created isolated acceptance PG database and login role on dedicated 55435');
    if (platformTestFiles.length) {
      report.pgTests = await runPlatformTests(connection.href, directory, redact, platformTestFiles);
      assert.equal(report.pgTests.exitCode, 0, 'Isolated platform checks failed; inspect the redacted local log');
      check('selected platform checks pass against real isolated PostgreSQL');
    } else {
      assert.ok(priorPlatformReport, 'Skipping repeated PG tests requires a prior passed local report');
      const prior = JSON.parse(await readFile(resolve(priorPlatformReport), 'utf8'));
      assert.equal(prior.status, 'passed'); assert.equal(prior.pgTests.exitCode, 0);
      report.pgTests = { ...prior.pgTests, reusedFrom: resolve(priorPlatformReport), rerun: false };
      check('reuse prior passed real PostgreSQL regression evidence without rerunning it');
    }
    if (!pgOnly) {
      // Tests may leave fixtures. Recreate only our disposable database before
      // starting the real runner, leaving the default formal database untouched.
      await admin.query(`DROP DATABASE ${database} WITH (FORCE)`); databaseCreated = false;
      await admin.query(`CREATE DATABASE ${database} OWNER ${role}`); databaseCreated = true;
      const config = deploymentConfig({ websitePort: 4176, platformPort: 4183, dataDirectory: join(directory, 'website') });
      runtime = await startFormalBeta({ config, connectionString: connection.href });
      const origin = config.legacyOrigin, store = runtime.platform.platformStore, engine = runtime.website.tournamentEngine;
      async function json(path, body, headers = {}, expected = 200) {
        const response = await fetch(new URL(path, origin), { method: body === undefined ? 'GET' : 'POST', redirect: 'manual',
          headers: { 'content-type': 'application/json', ...headers },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) });
        const value = await response.json();
        assert.equal(response.status, expected, `Unexpected ${path} response: ${value.code ?? 'unknown'}`);
        const cookie = response.headers.getSetCookie().find(row => row.startsWith('zoo_account='))?.split(';')[0];
        return { value, ...(cookie ? { cookie } : {}) };
      }
      const names = Array.from({ length: 8 }, (_, index) => `验收玩家${index + 1}#80${String(index + 1).padStart(2, '0')}`);
      const users = [];
      for (let index = 0; index < 8; index++) {
        const inviteCode = index ? runtime.website.accounts.createInvite(users[0].value.account.id).code
          : runtime.website.accounts.pendingBootstrapInvite().code;
        const user = await json('/api/auth/register', { name: names[index], password, inviteCode }, {}, 201);
        user.actor = (await json('/api/session', { role: 'player' }, { cookie: user.cookie }, 201)).value;
        users.push(user);
      }
      check('eight disposable website accounts register and obtain their own player sessions');
      const created = (await json('/api/rooms', { title: '隔离语义运输验收', plannedRounds: 1 }, {
        cookie: users[0].cookie, authorization: 'Bearer ' + users[0].actor.token,
      }, 201)).value.room;
      for (let index = 0; index < 8; index++) await json(`/api/rooms/${created.id}/actions`, {
        type: 'join', seat: index + 1, revision: engine.getPrivateRoom(created.id).revision,
      }, { cookie: users[index].cookie, authorization: 'Bearer ' + users[index].actor.token });
      const room = () => engine.getPrivateRoom(created.id);
      const ids = room().players.map(player => player.id);
      const userHeaders = index => ({ cookie: users[index].cookie, authorization: 'Bearer ' + users[index].actor.token });
      const viewFor = async index => (await json(`/api/rooms/${created.id}`, undefined, userHeaders(index))).value.room;
      const phases = [room().phase];
      assert.equal(room().phase, 'draw');
      assert.equal(room().settings.automaticReferee, true);
      assert.equal(room().judges.length, 0); assert.equal(room().judgeSessionToken, null);
      check('eighth real HTTP join automatically starts first-round draw with no ninth judge');
      // The only engine fixture fixes random animal choices to role five so
      // lifecycle acceptance does not depend on animal-specific declarations.
      // All phase transitions and acknowledgements remain real HTTP actions.
      room().current.picks = Object.fromEntries(ids.map(playerId => [playerId, 5]));
      report.fixture = { animalId: 5, appliesTo: 'all eight random first-round picks',
        phaseOverrides: false, semanticEvents: 'synthetic; not extracted from a real game log' };
      await eventually('draw reveal animation finishes', () => Date.now() >= Date.parse(room().current.animalRefreshOpensAt));
      for (let index = 0; index < 8; index++) {
        await json(`/api/rooms/${created.id}/actions`, { type: 'confirm_draw_animal', expectedRoleId: 5,
          revision: room().revision }, userHeaders(index));
        assert.equal(room().phase, index === 7 ? 'pregame' : 'draw');
      }
      phases.push(room().phase);
      check('eight real player draw confirmations automatically enter pregame');
      for (let index = 0; index < 8; index++) {
        await json(`/api/rooms/${created.id}/companion`, { type: 'pregame_ready', confirmed: true,
          revision: room().revision }, userHeaders(index));
        assert.equal(room().phase, index === 7 ? 'playing' : 'pregame');
        if (index < 7) assert.equal((await viewFor(index)).formalCompanion.pregameReady.confirmedPlayerIds.length, index + 1);
      }
      phases.push(room().phase);
      check('eight own HTTP pregame-ready receipts automatically start playing');
      const login = (await json('/collector/v1/sessions/login', { name: names[0], password,
        deviceName: 'Isolated semantic fixture', clientVersion: 'formal-smoke/1', privacyVersion: '2026-10-16' })).value;
      assert.equal(login.account.id, users[0].value.account.id);
      const sessionId = 'formal-smoke-game-' + id, gameUuid = 'formal-smoke-uuid-' + id;
      const ready = (await json('/collector/v1/sessions/handshake', { accountId: login.account.id,
        gameSessionId: sessionId, gameUuid, gameActive: true }, { authorization: 'Bearer ' + login.sessionToken })).value;
      assert.equal(ready.status, 'ready'); assert.equal(ready.binding.roomId, created.id); assert.equal(ready.binding.playerId, ids[0]);
      assert.equal(ready.capturePlan.mode, 'formal'); check('native login and handshake resolve the same website account and real seat');
      const events = semanticSmokeEvents(names, { sessionId, gameUuid });
      const body = compactSmokeEvents(events), binding = ready.binding;
      const headers = { authorization: 'Bearer ' + binding.deviceToken, 'x-server-recovery-epoch': binding.serverRecoveryEpoch };
      const sent = (await json(`/collector/v1/captures/${binding.captureId}/events`, body, headers, 201)).value;
      assert.equal(sent.receipts.length, 7);
      const repeated = (await json(`/collector/v1/captures/${binding.captureId}/events`, body, headers, 201)).value;
      assert.ok(repeated.receipts.every(item => item.status === 'duplicate'));
      check('compact semantic upload accepts seven events and exact retry creates no duplicate observations');
      await eventually('real parser worker commits semantic input', async () => {
        const row = (await store.pool.query(`SELECT r.committed_seq,c.input_seq FROM platform_parser_runs r
          JOIN platform_captures c ON c.id=r.capture_id WHERE c.id=$1`, [binding.captureId])).rows[0];
        return row && row.input_seq === '7' && row.committed_seq === row.input_seq;
      });
      const counts = (await store.pool.query(`SELECT
        (SELECT count(*)::int FROM platform_facts) AS facts,
        (SELECT count(*)::int FROM platform_frames) AS raw_frames,
        (SELECT count(*)::int FROM platform_game_events) AS events`)).rows[0];
      assert.deepEqual(counts, { facts: 7, raw_frames: 0, events: 7 });
      check('real .NET parser worker emits seven durable facts with zero raw frames');
      await eventually('room consumer applies authoritative rank', () => room().current.rankings[7] === ids[7]
        && room().current.eliminationRounds[ids[7]] === 2);
      assert.equal(room().phase, 'playing', 'one local elimination must not finish the whole game');
      await eventually('room outbox acknowledged', async () => !(await store.pool.query(`SELECT 1 FROM platform_outbox o
        LEFT JOIN platform_live_test_deliveries d ON d.id=o.id WHERE o.kind='facts_committed' AND d.id IS NULL`)).rowCount);
      check('real room consumer applies rank eight and elimination round two and acknowledges outbox');
      const view = (await json(`/api/rooms/${created.id}`, undefined, { cookie: users[0].cookie,
        authorization: 'Bearer ' + users[0].actor.token })).value.room;
      assert.equal(view.formalCompanion.acceptedSources, 1); assert.equal(view.formalCompanion.ownCapture, 'verified');
      const roster = view.formalCompanion.rosterStatus;
      assert.equal(roster.players.length, 8);
      const ownStatus = roster.players.find(player => player.playerId === ids[0]);
      assert.equal(ownStatus.health, 30); assert.equal(ownStatus.armor, 0); assert.equal(ownStatus.tavernTier, 3);
      assert.equal(ownStatus.heroCardId, 'BG20_HERO_201'); assert.equal(ownStatus.heroPowerDbId, 71464);
      assert.equal(ownStatus.lesserTrinketDbId, 112397); assert.equal(ownStatus.greaterTrinketDbId, 0);
      assert.equal(roster.players.find(player => player.playerId === ids[7]).eliminated, true);
      check('thin public player state reaches the live eight-player roster through real compact transport and parser');
      const safe = JSON.stringify(view);
      for (const privateValue of ['_journal', sessionId, gameUuid, binding.captureId, '84567']) assert.equal(safe.includes(privateValue), false);
      check('website snapshot reports verified capture and omits journal, game identity and collector identifiers');
      const terminal = semanticTerminalSmokeEvents(names, { sessionId, startSequence: events.length });
      const ended = (await json(`/collector/v1/captures/${binding.captureId}/events`, compactSmokeEvents(terminal), headers, 201)).value;
      assert.equal(ended.receipts.length, terminal.length);
      const totalEvents = events.length + terminal.length;
      await eventually('real parser commits complete terminal proof', async () => {
        const row = (await store.pool.query(`SELECT r.committed_seq,c.input_seq FROM platform_parser_runs r
          JOIN platform_captures c ON c.id=r.capture_id WHERE c.id=$1`, [binding.captureId])).rows[0];
        return row && row.input_seq === String(totalEvents) && row.committed_seq === row.input_seq;
      });
      await eventually('complete terminal proof automatically enters postgame', () => room().phase === 'postgame');
      assert.deepEqual(room().current.rankings, ids);
      assert.equal(room().current.eliminationRounds[ids[7]], 2);
      for (let index = 1; index < 7; index++) assert.equal(room().current.eliminationRounds[ids[index]], 9 - index);
      phases.push(room().phase);
      check('complete eight-player terminal proof registers every rank and automatically enters postgame');
      const terminalCounts = (await store.pool.query(`SELECT
        (SELECT count(*)::int FROM platform_facts) AS facts,
        (SELECT count(*)::int FROM platform_frames) AS raw_frames,
        (SELECT count(*)::int FROM platform_game_events) AS events`)).rows[0];
      assert.deepEqual(terminalCounts, { facts: totalEvents, raw_frames: 0, events: totalEvents });
      for (let index = 0; index < 8; index++) {
        const before = await viewFor(index);
        assert.equal(before.formalCompanion.requirements.length, 0);
        assert.equal(before.formalCompanion.issues.length, 0);
        await json(`/api/rooms/${created.id}/companion`, { type: 'review', revision: room().revision }, userHeaders(index));
        assert.equal(room().phase, index === 7 ? 'finished' : 'postgame');
        assert.equal((await viewFor(index)).formalCompanion.review.confirmedPlayerIds.length, index + 1);
      }
      phases.push(room().phase);
      assert.equal(room().rounds.length, 1); assert.equal(room().rounds[0].results.length, 8);
      assert.ok(room().rounds[0].confirmedAt);
      assert.deepEqual(room().rounds[0].results.toSorted((a, b) => a.rank - b.rank).map(row => row.playerId), ids);
      await eventually('terminal room outbox acknowledged', async () => !(await store.pool.query(`SELECT 1 FROM platform_outbox o
        LEFT JOIN platform_live_test_deliveries d ON d.id=o.id WHERE o.kind='facts_committed' AND d.id IS NULL`)).rowCount);
      check('eight own HTTP reviews automatically prepare settlement, commit eight results and finish the room');
      report.transport = { acceptedEvents: 7, facts: counts.facts, rawFrames: 0, acceptedSources: 1,
        rank: 8, eliminationRound: 2, judges: room().judges.length };
      report.lifecycle = { phases, playerDrawConfirmations: 8, pregameReadyReceipts: 8, reviewReceipts: 8,
        totalAcceptedEvents: totalEvents, facts: terminalCounts.facts, rawFrames: terminalCounts.raw_frames,
        archivedRounds: room().rounds.length, archivedResults: room().rounds[0].results.length,
        finalPhase: room().phase, judges: room().judges.length };
      report.fullEightPlayerRoundtrip = true;
    }
    report.status = 'passed';
  } catch (error) {
    report.status = 'failed'; report.error = redact(error.code ?? error.message); throw error;
  } finally {
    await runtime?.stop();
    if (admin) {
      if (databaseCreated) await admin.query(`DROP DATABASE ${database} WITH (FORCE)`);
      if (roleCreated) await admin.query(`DROP ROLE ${role}`);
      await admin.end();
    }
    let protectedFailure;
    try {
      assert.deepEqual(await protectedListeners(), protectedBefore);
      report.protectedListeners = { unchanged: true, listeners: protectedBefore };
    } catch (error) { report.status = 'failed'; report.protectedListeners = { unchanged: false }; protectedFailure = error; }
    report.finishedAt = new Date().toISOString();
    await writeFile(join(directory, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    console.log('FORMAL_SMOKE_REPORT ' + join(directory, 'report.json'));
    if (protectedFailure) throw protectedFailure;
  }
  return report;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.slice(2).some(arg => arg !== '--pg-only')) throw new Error('Only --pg-only is supported');
  try { await runFormalSmoke({ pgOnly: process.argv.includes('--pg-only') }); }
  catch (error) { console.error('FORMAL_SMOKE_FAILED ' + (error.code ?? 'acceptance_failed')); process.exitCode = 1; }
}
