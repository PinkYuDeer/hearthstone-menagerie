import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, writeFile, readdir, rm, mkdir } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { COLLECTED_SAMPLE_ROOT, buildCollectedSample, readCollectedRounds, archiveCollectedGames,
  verifyCollectedSample } from '../tools/formal-beta/archive-collected-games.mjs';

function fixture(count = 7) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `private-player-${i + 1}`, name: `PrivateName${i + 1}#123456`, seat: i + 1,
    sessionToken: `secret-login-${i + 1}` }));
  const room = { id: 'private-room-id', phase: 'playing', players, judgeSessionToken: 'secret-judge-token' };
  const state = { sources: {} }, sessions = [];
  for (let i = 1; i <= count; i++) {
    const s = { accountId: `private-account-${i}`, playerId: players[i - 1].id, captureId: `private-capture-${i}`,
      runId: `private-run-${i}`, sessionId: `private-session-${i}`, gameUuid: 'private-shared-uuid', journal: [] };
    const add = (kind, data) => { const sequence = s.journal.length + 1; s.journal.push({ factId: `private-fact-${i}-${sequence}`, kind,
      parserVersion: 'client.semantic.v1', status: 'observed', payload: { kind, data, sequence, sessionId: s.sessionId,
        phase: 'recruit', gameRound: 1, observedAt: '2026-10-22T14:20:00Z', sourceId: `private-source-${i}` } }); };
    const account = { hi: '144115211015832391', lo: String(96374000 + i) };
    add('game_started', {}); add('player_registered', { playerId: i, account });
    add('identity_observed', { account, battleTag: players[i - 1].name, players: [], isSpectating: false, source: 'battlegrounds_log_local' });
    add('player_snapshot', { boundary: 'round_start', players: [{ playerId: i, name: players[i - 1].name, account, health: 40, armor: 0 }] });
    state.sources['key-' + i] = s;
    sessions.push({ account_id: s.accountId, account_name: players[i - 1].name, session_id: s.sessionId, canonical_session_id: s.sessionId });
  }
  return { room, roundNumber: 1, state, sessions };
}
function add(f, owner, kind, data, extra = {}) {
  const s = f.state.sources['key-' + owner], sequence = s.journal.length + 1;
  s.journal.push({ kind, factId: `private-added-${owner}-${sequence}`, payload: { kind, data, sequence, sessionId: s.sessionId,
    phase: 'combat', gameRound: 2, observedAt: '2026-10-22T14:22:00Z', ...extra } });
}
function terminal(playerId, rank) { return { playerId, placementStatus: 'final', placement: rank, finalPlacement: rank,
  eliminated: true, playState: 'LOST', evidence: ['stable_outcome_boundary:elimination_rank', 'entity:101:persistent_nonpositive_health'] }; }
async function temporary(t) {
  await mkdir(COLLECTED_SAMPLE_ROOT, { recursive: true });
  const root = await mkdtemp(join(COLLECTED_SAMPLE_ROOT, '.test-'));
  t.after(async () => {
    assert.ok(resolve(root).startsWith(resolve(COLLECTED_SAMPLE_ROOT) + '\\') || resolve(root).startsWith(resolve(COLLECTED_SAMPLE_ROOT) + '/'));
    await rm(root, { recursive: true, force: true });
  });
  return root;
}
function database(file, f) {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT); CREATE TABLE formal_companion_states(room_id TEXT,round_number INTEGER,state TEXT); CREATE TABLE formal_companion_sessions(account_id TEXT,session_id TEXT,canonical_session_id TEXT,account_name TEXT,room_id TEXT,round_number INTEGER)');
  db.prepare('INSERT INTO rooms VALUES(?,?)').run(f.room.id, JSON.stringify(f.room));
  db.prepare('INSERT INTO formal_companion_states VALUES(?,?,?)').run(f.room.id, 1, JSON.stringify(f.state));
  for (const s of f.sessions) db.prepare('INSERT INTO formal_companion_sessions VALUES(?,?,?,?,?,?)').run(s.account_id, s.session_id, s.canonical_session_id, s.account_name, f.room.id, 1);
  db.close();
}

test('seven genuine owner journals stay incomplete even when every snapshot contains eight players', () => {
  const f = fixture();
  for (const s of Object.values(f.state.sources)) s.journal.at(-1).payload.data.players = Array.from({ length: 8 }, (_, i) => ({ playerId: i + 1, health: 40 }));
  const sample = buildCollectedSample(f);
  assert.equal(sample.coverage.eventOwners, 7); assert.equal(sample.coverage.expectedOwners, 8);
  assert.equal(sample.coverage.startOwners, 7); assert.equal(sample.coverage.complete, false);
  assert.ok(sample.coverage.incompleteReasons.includes('missing_event_owners'));
  assert.equal(sample.room.players.length, 8);
});
test('six own eliminations plus two own endings can close eight owners without eight game_ended', () => {
  const f = fixture(8);
  for (let i = 1; i <= 6; i++) add(f, i, 'player_outcome', terminal(i, 9 - i));
  for (const i of [7, 8]) add(f, i, 'game_ended', {});
  const sample = buildCollectedSample(f);
  assert.equal(sample.coverage.terminalOwners, 8); assert.equal(sample.coverage.gameEndedOwners, 2);
  assert.equal(sample.coverage.ownFinalOutcomeOwners, 6); assert.equal(sample.coverage.complete, true);
});
test('observing another player final placement cannot close the source owner', () => {
  const f = fixture(1); add(f, 1, 'player_outcome', terminal(8, 8));
  const source = buildCollectedSample(f).sources[0];
  assert.equal(source.replay.terminal, false); assert.equal(source.replay.ownFinalOutcome, false);
  assert.equal(source.replay.terminalParsing, 'terminal_not_observed_in_received_semantics');
});
test('own death signals lacking stable final placement remain observed_elimination_unconfirmed', () => {
  const f = fixture(1); add(f, 1, 'player_changed', { playerId: 1, after: { health: -2, armor: 0, placement: 7 } });
  add(f, 1, 'player_outcome', { playerId: 1, playState: 'LOST', eliminated: true, placement: 7, placementStatus: 'leaderboard_with_terminal_playstate' });
  const sample = buildCollectedSample(f), source = sample.sources[0];
  assert.equal(source.replay.terminal, false); assert.equal(source.replay.terminalParsing, 'observed_elimination_unconfirmed');
  assert.equal(sample.coverage.observedEliminationUnconfirmedOwners, 1);
  assert.match(sample.coverage.inputCompleteness, /raw-log completeness is not established/);
});
test('foreign session end and dynamic leaderboard placement cannot prove an owner terminal', () => {
  const f = fixture(1); add(f, 1, 'game_ended', {}, { sessionId: 'another-session' });
  add(f, 1, 'player_outcome', { playerId: 1, placement: 2, placementStatus: 'observed_leaderboard' });
  const source = buildCollectedSample(f).sources[0]; assert.equal(source.replay.terminal, false);
});
test('late spectating preserves actual reducer rejection and separately proves earlier owner terminal', () => {
  const f = fixture(1); add(f, 1, 'player_outcome', terminal(1, 6)); add(f, 1, 'game_ended', {});
  add(f, 1, 'perspective_changed', { isSpectating: true, source: 'power_spectator_marker' });
  const sample = buildCollectedSample(f), source = sample.sources[0];
  assert.equal(source.replay.identityStatus, 'awaiting_local_perspective');
  assert.ok(source.replay.issueCodes.includes('spectating_session_rejected'));
  assert.equal(source.replay.terminal, true); assert.equal(source.replay.ownFinalPlacement, 6);
  assert.equal(source.replay.terminalIdentityBasis, 'verified_pre_spectator_prefix');
  assert.equal(sample.coverage.startOwners, 1); assert.equal(sample.coverage.gameEndedOwners, 1);
});
test('anonymization keeps matching identities and account equality while dropping names and credentials', () => {
  const f = fixture(1); add(f, 1, 'player_activity', { playerId: 1, name: 'PrivateName1#123456', action: 'test', deviceToken: 'do-not-copy-secret' });
  const sample = buildCollectedSample(f), text = JSON.stringify(sample), source = sample.sources[0];
  for (const secret of ['PrivateName1', 'private-account', 'private-player', 'private-session', 'private-capture', '144115211015832391', '96374001', 'do-not-copy-secret', 'secret-login', 'secret-judge']) assert.ok(!text.includes(secret), secret);
  assert.equal(source.replay.identityStatus, 'verified');
  assert.deepEqual(source.journal[1].payload.data.account, source.journal[2].payload.data.account);
  assert.equal(source.ownerAccountName, source.journal[2].payload.data.battleTag);
  assert.equal(source.playerId, sample.room.players[0].playerId);
});
test('read-only export preserves source database, hashes, deterministic replay and content deduplication', async t => {
  const root = await temporary(t), file = join(root, 'fixture.sqlite'), out = join(root, 'samples'), f = fixture();
  add(f, 1, 'player_outcome', terminal(1, 8)); add(f, 2, 'game_ended', {}); database(file, f);
  const before = createHash('sha256').update(await readFile(file)).digest('hex');
  const rounds = readCollectedRounds({ database: file }); assert.equal(rounds.length, 1);
  assert.ok(!JSON.stringify(rounds).includes('secret-login')); assert.ok(!JSON.stringify(rounds).includes('secret-judge'));
  const [first] = await archiveCollectedGames({ database: file, outputDirectory: out }); assert.equal(first.created, true);
  const report = await verifyCollectedSample(first.directory); assert.equal(report.verified, true); assert.equal(report.facts, 30);
  assert.equal(report.coverage.terminalOwners, 2); assert.ok(report.sources.every(s => s.identityStatus === 'verified'));
  const [second] = await archiveCollectedGames({ database: file, outputDirectory: out }); assert.equal(second.created, false);
  assert.equal(first.directory, second.directory);
  const after = createHash('sha256').update(await readFile(file)).digest('hex'); assert.equal(after, before);
  assert.ok(!(await readdir(out)).some(name => name.endsWith('.tmp')));
});
test('changed journals get immutable new content versions and tampering fails verification', async t => {
  const root = await temporary(t), file = join(root, 'fixture.sqlite'), out = join(root, 'samples'), f = fixture(1); database(file, f);
  const [first] = await archiveCollectedGames({ database: file, outputDirectory: out });
  add(f, 1, 'game_ended', {});
  const db = new DatabaseSync(file); db.prepare('UPDATE formal_companion_states SET state=?').run(JSON.stringify(f.state)); db.close();
  const [second] = await archiveCollectedGames({ database: file, outputDirectory: out });
  assert.notEqual(first.directory, second.directory); assert.equal((await verifyCollectedSample(first.directory)).facts, 4);
  const manifest = JSON.parse(await readFile(join(second.directory, 'manifest.json')));
  await writeFile(join(second.directory, manifest.sources[0].file), '{}');
  await assert.rejects(verifyCollectedSample(second.directory), /sample_source_hash_mismatch/);
});
test('watch retains current and previous owned snapshots, preserves manual and foreign samples, and freezes complete coverage', async t => {
  const root = await temporary(t), file = join(root, 'fixture.sqlite'), out = join(root, 'samples'), f = fixture(8); database(file, f);
  const update = () => { const db = new DatabaseSync(file); db.prepare('UPDATE formal_companion_states SET state=?').run(JSON.stringify(f.state)); db.close(); };
  const options = { database: file, outputDirectory: out, active: true };
  const [manual] = await archiveCollectedGames({ database: file, outputDirectory: out });
  const [first] = await archiveCollectedGames(options), scopeRoot = dirname(first.directory);
  add(f, 1, 'player_activity', { playerId: 1, action: 'first-change' }); update();
  const [second] = await archiveCollectedGames(options);
  const foreignName = 'snapshot-' + 'f'.repeat(20), foreign = join(scopeRoot, foreignName);
  await mkdir(foreign); await writeFile(join(foreign, 'manifest.json'), JSON.stringify({ contentSha256: 'f'.repeat(64) }));
  add(f, 2, 'player_activity', { playerId: 2, action: 'second-change' }); update();
  const [third] = await archiveCollectedGames(options);
  await assert.rejects(readFile(join(first.directory, 'manifest.json')), { code: 'ENOENT' });
  assert.equal((await verifyCollectedSample(manual.directory)).verified, true);
  assert.equal((await verifyCollectedSample(second.directory)).verified, true);
  assert.equal((await verifyCollectedSample(third.directory)).verified, true);
  assert.deepEqual((await readdir(scopeRoot)).sort(), [basename(second.directory), basename(third.directory), foreignName, 'latest.json'].sort());
  const pointerFile = join(scopeRoot, 'latest.json'), before = await readFile(pointerFile, 'utf8');
  const pointer = JSON.parse(before); assert.equal(pointer.current, basename(third.directory));
  assert.equal(pointer.previous, basename(second.directory)); assert.equal(pointer.frozen, false);
  const [unchanged] = await archiveCollectedGames(options);
  assert.equal(unchanged.created, false); assert.equal(unchanged.unchanged, true); assert.equal(unchanged.directory, third.directory);
  assert.equal(await readFile(pointerFile, 'utf8'), before);
  for (let i = 1; i <= 6; i++) add(f, i, 'player_outcome', terminal(i, 9 - i));
  for (const i of [7, 8]) add(f, i, 'game_ended', {});
  update(); const [complete] = await archiveCollectedGames(options);
  const frozen = JSON.parse(await readFile(pointerFile, 'utf8'));
  assert.equal(complete.frozen, true); assert.equal(frozen.frozen, true);
  assert.equal(frozen.current, basename(complete.directory)); assert.equal(frozen.previous, basename(third.directory));
  assert.equal((await verifyCollectedSample(complete.directory)).coverage.terminalOwners, 8);
  assert.equal((await verifyCollectedSample(manual.directory)).verified, true);
  assert.ok((await readdir(scopeRoot)).includes(foreignName));
  assert.equal((await readdir(scopeRoot)).filter(name => name.startsWith('snapshot-') && name !== foreignName).length, 2);
});
test('watch cache covers room and owner-session anonymization dependencies', async t => {
  const root = await temporary(t), file = join(root, 'fixture.sqlite'), f = fixture(1); database(file, f);
  const options = { database: file, outputDirectory: join(root, 'samples'), active: true };
  const [first] = await archiveCollectedGames(options);
  f.room.phase = 'completed';
  const db = new DatabaseSync(file); db.prepare('UPDATE rooms SET state=?').run(JSON.stringify(f.room)); db.close();
  const [roomChanged] = await archiveCollectedGames(options);
  assert.equal(roomChanged.created, true); assert.notEqual(first.directory, roomChanged.directory);
  const sessionsDb = new DatabaseSync(file); sessionsDb.prepare('UPDATE formal_companion_sessions SET account_name=?').run('ChangedOwner#123456'); sessionsDb.close();
  const [sessionChanged] = await archiveCollectedGames(options);
  assert.equal(sessionChanged.created, true); assert.notEqual(roomChanged.directory, sessionChanged.directory);
  assert.equal((await archiveCollectedGames(options))[0].unchanged, true);
});
test('watch refuses a previous pointer outside its generated snapshot names', async t => {
  const root = await temporary(t), file = join(root, 'fixture.sqlite'), f = fixture(1); database(file, f);
  const options = { database: file, outputDirectory: join(root, 'samples'), active: true };
  const [first] = await archiveCollectedGames(options), pointerFile = join(dirname(first.directory), 'latest.json');
  const pointer = JSON.parse(await readFile(pointerFile, 'utf8')); pointer.previous = '../../foreign';
  await writeFile(pointerFile, JSON.stringify(pointer));
  f.room.phase = 'completed'; const db = new DatabaseSync(file); db.prepare('UPDATE rooms SET state=?').run(JSON.stringify(f.room)); db.close();
  await assert.rejects(archiveCollectedGames(options), /invalid_active_sample_pointer/);
  assert.equal((await verifyCollectedSample(first.directory)).verified, true);
});
test('output escapes and raw payloads fail without touching source or leaving partial samples', async t => {
  const root = await temporary(t), file = join(root, 'fixture.sqlite'), out = join(root, 'samples'), f = fixture(1); database(file, f);
  await assert.rejects(archiveCollectedGames({ database: file, outputDirectory: join(COLLECTED_SAMPLE_ROOT, '..', 'escaped') }), /outside_private_root/);
  add(f, 1, 'player_snapshot', { rawLog: 'raw-sensitive-line' });
  const db = new DatabaseSync(file); db.prepare('UPDATE formal_companion_states SET state=?').run(JSON.stringify(f.state)); db.close();
  await assert.rejects(archiveCollectedGames({ database: file, outputDirectory: out }), /raw_data_not_allowed/);
  await assert.rejects(readdir(out), { code: 'ENOENT' });
});
test('same owner across captures or interpretations is counted once and empty journals add no owner', () => {
  const f = fixture(1), s = structuredClone(f.state.sources['key-1']); s.captureId = 'capture-new'; s.runId = 'run-new';
  f.state.sources.second = s; f.state.sources.empty = { ...structuredClone(s), accountId: 'empty-account', captureId: 'empty-capture', journal: [] };
  const sample = buildCollectedSample(f); assert.equal(sample.coverage.eventOwners, 1); assert.equal(sample.coverage.startOwners, 1);
});
