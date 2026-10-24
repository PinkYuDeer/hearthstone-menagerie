import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createFormalCompanion } from '../lib/formal-companion.mjs';

const account = index => ({ id: `account-${index}`, name: `选手${index}#100${index}` });
const gameAccount = index => ({ hi: '10000', lo: String(20000 + index) });
function fixture(t, options = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const room = { id: 'formal-room', title: '正式赛事', phase: 'playing', revision: 1, roundNumber: 1,
    current: { skills: [], rankings: Array(8).fill(null) },
    players: Array.from({ length: 8 }, (_, i) => ({ id: `player-${i + 1}`, name: account(i + 1).name,
      seat: i + 1, membership: 'active', sessionToken: `session-${i + 1}` })) };
  const engine = { rooms: { [room.id]: room }, getPrivateRoom(id) { return this.rooms[id]; },
    getRoom(id) { return { id, revision: this.rooms[id].revision }; },
    session(token) { const player = Object.values(this.rooms).flatMap(room => room.players).find(item => item.sessionToken === token);
      return { token, role: 'player', name: player?.name }; } };
  const applied = [], broadcasts = [];
  let reject = false;
  const transaction = async (roomId, operation, committed, { persistExtra } = {}) => {
    const before = structuredClone(engine.rooms);
    try {
      const result = operation(); db.exec('BEGIN IMMEDIATE');
      try { persistExtra?.(result); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; }
      committed?.(result); return result;
    } catch (error) { engine.rooms = before; throw error; }
  };
  const bridge = createFormalCompanion({ engine, db, transaction, broadcast: value => broadcasts.push(value),
    applyEffects: input => { if (reject) throw new Error('retryable persistence failure'); applied.push(structuredClone(input)); }, ...options });
  return { bridge, engine, db, applied, broadcasts, setReject: value => { reject = value; } };
}
const fact = (sequence, kind, data = {}, { sessionId = 'game-1', gameRound = 2, phase = 'combat', ...extra } = {}) => ({
  factId: `${sessionId}:fact-${sequence}`, kind, status: 'observed',
  payload: { kind, eventId: `${sessionId}:event-${sequence}`, sequence, sessionId, gameRound, phase,
    historical: false, observedAt: '2026-10-20T01:00:00Z', sourceId: 'semantic-core', data, ...extra },
});
function evidence(owner = 1, { sessionId = `game-${owner}`, gameUuid = 'uuid-one', allNames = false, offset = 0 } = {}) {
  const row = (sequence, kind, data, extra = {}) => fact(sequence, kind, data, { sessionId, ...extra });
  const players = Array.from({ length: 8 }, (_, index) => ({ playerId: index + 1 + offset,
    name: allNames || index + 1 === owner ? account(index + 1).name : `选手${index + 1}`,
    account: gameAccount(index + 1), health: 30, placement: index + 1 }));
  return [row(1, 'game_started', gameUuid ? { gameUuid } : {}),
    row(2, 'player_registered', { playerId: owner + offset, account: gameAccount(owner) }),
    row(3, 'identity_observed', { account: gameAccount(owner), battleTag: account(owner).name }),
    row(4, 'player_snapshot', { boundary: 'initial', players }),
    row(5, 'round_changed', { turn: 4, round: 2, phase: 'combat' })];
}
const delivery = (facts, owner = 1, extra = {}) => ({ deliveryId: `delivery-${owner}`, roomId: 'formal-room',
  playerId: `player-${owner}`, accountId: `account-${owner}`, captureId: `capture-${owner}`, runId: `run-${owner}`, facts, ...extra });
const viewer = owner => ({ accountId: account(owner).id, accountName: account(owner).name, playerId: `player-${owner}` });
const hand = (bridge, owner = 1, context = {}) => bridge.handshake(account(owner), { gameSessionId: `game-${owner}`, gameUuid: 'uuid-one', ...context });

function archiveRoomAndCreateNext(f) {
  const old = structuredClone(f.engine.rooms['formal-room']); old.phase = 'disbanded';
  f.db.exec('CREATE TABLE account_match_history(room_id TEXT PRIMARY KEY,state TEXT NOT NULL)');
  f.db.prepare('INSERT INTO account_match_history VALUES(?,?)').run(old.id, JSON.stringify(old));
  delete f.engine.rooms[old.id];
  const next = structuredClone(old); next.id = 'next-room'; next.phase = 'playing'; next.revision = 1;
  next.current = { skills: [], rankings: Array(8).fill(null) };
  for (const player of next.players) { player.id = 'next-' + player.id; player.sessionToken = 'next-' + player.sessionToken; }
  f.engine.rooms[next.id] = next;
  return { old, next };
}

test('optional public combat memory survives the formal journal and restart without automatic battle or rank effects', async t => {
  const f = fixture(t); await hand(f.bridge);
  const data = { gameUuid: 'uuid-one', entries: [
    { ownerId: 3, opponentId: 4, listOrdinal: 31, damage: 16, damageTarget: 4, isDefeated: true },
    { ownerId: 4, opponentId: 3, listOrdinal: 0, damage: null, damageTarget: null, isDefeated: null },
  ], evidence: 'client_public_combat_cache', quality: 'supplementary', gameBinding: 'observed_current_game',
    roundAssociation: 'list_ordinal_unverified', autoAdjudication: false };
  const item = fact(6, 'public_combat_memory', data), body = delivery([...evidence(), item]);
  const receipt = await f.bridge.ingest(body);
  assert.equal(receipt.effects, 0); assert.deepEqual(await f.bridge.ingest(body), receipt);
  const saved = JSON.parse(f.db.prepare('SELECT state FROM formal_companion_states WHERE room_id=?').get('formal-room').state);
  const source = Object.values(saved.sources)[0];
  assert.deepEqual(source.journal.filter(row => row.kind === 'public_combat_memory'), [item]);
  assert.deepEqual(source.projection._journal.filter(row => row.kind === 'public_combat_memory'), [item]);
  const restored = createFormalCompanion({ engine: f.engine, db: f.db, transaction: async (_id, operation) => operation() });
  assert.deepEqual(restored.projections('formal-room')[0]._journal.filter(row => row.kind === 'public_combat_memory'), [item]);
  assert.ok(f.applied.every(batch => batch.effects.length === 0));
  assert.deepEqual(f.engine.rooms['formal-room'].current.rankings, Array(8).fill(null));
});

test('dissolved formal captures drain only their proven original evidence into a durable private archive', async t => {
  const f = fixture(t), { bridge, db } = f;
  await hand(bridge, 1, { captureId: 'capture-1', gameActive: true });
  await bridge.ingest(delivery(evidence()));
  const originalState = db.prepare('SELECT state FROM formal_companion_states WHERE room_id=?').get('formal-room').state;
  const { next } = archiveRoomAndCreateNext(f);
  const context = { roomId: 'formal-room', playerId: 'player-1', captureId: 'capture-1' };
  assert.equal(bridge.validateArchivedBinding(account(1), context), true);
  for (const changed of [{ captureId: 'unknown' }, { playerId: 'player-2' }, { roomId: 'next-room' },
    { gameSessionId: 'game-2' }, { gameUuid: 'different-game' }])
    assert.equal(bridge.validateArchivedBinding(account(1), { ...context, ...changed }), false);
  assert.equal(bridge.validateArchivedBinding(account(2), context), false);
  const pending = delivery([fact(6, 'player_activity', { action: 'buy' })], 1, { deliveryId: 'late-original-evidence' });
  const before = JSON.stringify(next), broadcasts = f.broadcasts.length, effects = f.applied.length;
  const receipt = await bridge.ingest(pending);
  assert.equal(receipt.reason, 'formal_archived_game_evidence'); assert.equal(receipt.archived, true);
  assert.deepEqual(await bridge.ingest(structuredClone(pending)), receipt, 'lost ACK reuses the durable receipt without a live room');
  const archived = db.prepare('SELECT * FROM formal_companion_evidence_archive WHERE delivery_id=?').get(pending.deliveryId);
  assert.equal(archived.room_id, 'formal-room'); assert.equal(archived.session_id, 'game-1');
  assert.deepEqual(JSON.parse(archived.body), pending, 'complete immutable evidence and original provenance survive ACK');
  assert.equal(JSON.stringify(next), before); assert.equal(f.broadcasts.length, broadcasts); assert.equal(f.applied.length, effects);
  assert.equal(db.prepare('SELECT state FROM formal_companion_states WHERE room_id=?').get('formal-room').state, originalState);
  assert.equal(bridge.projections(next.id).length, 0);
  await assert.rejects(bridge.ingest({ ...pending, facts: [fact(7, 'game_ended')] }), { code: 'formal_delivery_key_conflict' });
  for (const changed of [{ captureId: 'unknown' }, { accountId: 'account-2' }, { playerId: 'player-2' },
    { gameSessionId: 'game-2' }]) await assert.rejects(bridge.ingest({ ...pending, ...changed,
    deliveryId: 'wrong-scope-' + JSON.stringify(changed) }), { code: 'formal_capture_scope_forbidden' });
  await assert.rejects(bridge.ingest({ ...pending, deliveryId: 'foreign-archived-facts',
    facts: [fact(7, 'player_activity', {}, { sessionId: 'another-game' })] }), { code: 'formal_capture_scope_forbidden' });
  await assert.rejects(bridge.ingest({ ...pending, deliveryId: 'raw-archived-fact',
    facts: [{ ...fact(7, 'player_activity'), rawLog: 'not allowed' }] }), { code: 'invalid_formal_fact' });
  await assert.rejects(bridge.ingest({ ...pending, deliveryId: 'conflicting-archived-game',
    facts: [fact(7, 'game_started', { gameUuid: 'different-game' })] }), { code: 'formal_game_uuid_conflict' });
});

test('archived evidence and its ACK roll back together when durable history storage fails', async t => {
  const f = fixture(t); await hand(f.bridge); await f.bridge.ingest(delivery(evidence()));
  archiveRoomAndCreateNext(f);
  const pending = delivery([fact(6, 'game_ended')], 1, { deliveryId: 'archive-rollback' });
  f.db.exec("CREATE TRIGGER reject_archived_evidence BEFORE INSERT ON formal_companion_evidence_archive BEGIN SELECT RAISE(ABORT,'archive write failed'); END");
  await assert.rejects(f.bridge.ingest(pending), /archive write failed/);
  assert.equal(f.db.prepare('SELECT count(*) n FROM formal_companion_deliveries WHERE id=?').get(pending.deliveryId).n, 0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM formal_companion_evidence_archive').get().n, 0);
  f.db.exec('DROP TRIGGER reject_archived_evidence');
  assert.equal((await f.bridge.ingest(pending)).archived, true);
});

test('a restart wait marker carrying the same owners archived session is preserved without blocking the new games facts', async t => {
  const clock = '2026-10-23T14:24:00Z', f = fixture(t, { now: () => clock });
  await hand(f.bridge, 2, { captureId: 'retired-capture-2', gameUuid: undefined });
  const { next } = archiveRoomAndCreateNext(f);
  await hand(f.bridge, 2, { gameSessionId: 'next-game-2', captureId: 'next-capture-2', gameUuid: undefined, gameActive: true });
  const marker = delivery([fact(1, 'coverage_gap', { reason: 'local_parser_state_lost_waiting_for_new_game' },
    { sessionId: 'game-2', phase: 'unknown', gameRound: null, observedAt: clock })], 2,
  { deliveryId: 'retired-session-marker', roomId: next.id, playerId: 'next-player-2', captureId: 'next-capture-2' });
  const before = JSON.stringify(next);
  const receipt = await f.bridge.ingest(marker);
  assert.equal(receipt.reason, 'formal_retired_parser_wait'); assert.equal(receipt.archived, true);
  const row = f.db.prepare('SELECT * FROM formal_companion_evidence_archive WHERE delivery_id=?').get(marker.deliveryId);
  assert.equal(row.room_id, 'formal-room'); assert.equal(row.session_id, 'game-2'); assert.deepEqual(JSON.parse(row.body), marker);
  assert.equal(JSON.stringify(next), before);
  const facts = evidence(2, { sessionId: 'next-game-2', gameUuid: null }).map(fact => ({ ...fact,
    payload: { ...fact.payload, sequence: fact.payload.sequence + 1, gameRound: 0, phase: 'hero_selection', observedAt: clock } }));
  facts[4].payload.data = { turn: 0, round: 0, phase: 'hero_selection' };
  facts.push(fact(7, 'selection_snapshot', { playerId: 2, category: 'hero_selection', choiceId: 1,
    candidates: [{ cardId: 'BG20_HERO_201' }, { cardId: 'BG35_HERO_001' }], selected: [] },
  { sessionId: 'next-game-2', gameRound: 0, phase: 'hero_selection', observedAt: clock }));
  await f.bridge.ingest({ ...marker, deliveryId: 'new-game-hero-offer', facts });
  const selected = f.bridge.snapshot(next.id, { isJudge: true }).selectionPreviews.players;
  assert.deepEqual(selected.map(row => row.playerId), ['next-player-2']); assert.equal(selected[0].candidates.length, 2);
  const current = JSON.parse(f.db.prepare('SELECT state FROM formal_companion_states WHERE room_id=?').get(next.id).state);
  assert.ok(Object.values(current.sources).every(source => source.journal.every(fact => fact.kind !== 'coverage_gap')));
  assert.equal(current.gameUuid, null, 'the waiting marker cannot manufacture a shared game UUID');
  assert.equal(f.db.prepare('SELECT game_uuid FROM formal_companion_sessions WHERE session_id=?').get('next-game-2').game_uuid, null);
});

test('archived-session wait isolation rejects unrelated facts, accounts, captures, live rooms and changed attempts', async t => {
  const variants = [
    body => body.facts[0].payload.data.reason = 'another-gap',
    body => body.facts[0].payload.gameRound = 0,
    body => body.facts[0].payload.historical = true,
    body => body.facts.push(fact(2, 'game_started', {}, { sessionId: 'game-2' })),
    body => body.captureId = 'another-capture',
    body => body.accountId = 'account-1',
    (body, f) => f.engine.rooms['next-room'].current.companionAttemptId = 'next-attempt',
    (body, f) => f.db.prepare('DELETE FROM account_match_history').run(),
    (body, f, old) => { f.engine.rooms[old.id] = old; },
  ];
  for (const change of variants) {
    const f = fixture(t); await hand(f.bridge, 2, { captureId: 'old-capture-2' });
    const { old, next } = archiveRoomAndCreateNext(f);
    await hand(f.bridge, 2, { gameSessionId: 'new-game-2', captureId: 'new-capture-2' });
    const body = delivery([fact(1, 'coverage_gap', { reason: 'local_parser_state_lost_waiting_for_new_game' },
      { sessionId: 'game-2', phase: 'unknown', gameRound: null })], 2,
    { roomId: next.id, playerId: 'next-player-2', captureId: 'new-capture-2' });
    change(body, f, old);
    await assert.rejects(f.bridge.ingest(body), { code: 'formal_capture_scope_forbidden' }, String(change));
    assert.equal(f.db.prepare('SELECT count(*) n FROM formal_companion_evidence_archive').get().n, 0);
    assert.equal(f.db.prepare('SELECT count(*) n FROM formal_companion_deliveries').get().n, 0);
  }
});

async function bothArchivedWaitingFixture(t) {
  const f = fixture(t); await hand(f.bridge, 2, { gameUuid: 'old-game-uuid', captureId: 'old-capture-2' });
  const { next } = archiveRoomAndCreateNext(f); next.current.companionAttemptId = 'saved-next-attempt';
  await hand(f.bridge, 2, { gameSessionId: 'new-game-2', gameUuid: 'new-game-uuid', captureId: 'new-capture-2' });
  next.phase = 'disbanded';
  f.db.prepare('INSERT INTO account_match_history VALUES(?,?)').run(next.id, JSON.stringify(next));
  delete f.engine.rooms[next.id];
  const marker = delivery([fact(1, 'coverage_gap', { reason: 'local_parser_state_lost_waiting_for_new_game' },
    { sessionId: 'game-2', phase: 'unknown', gameRound: null })], 2,
  { deliveryId: 'both-archived-marker', roomId: next.id, playerId: 'next-player-2', captureId: 'new-capture-2' });
  return { ...f, marker };
}

test('both dissolved rooms retain exact restart evidence and establish only the saved handshake capture before later facts drain', async t => {
  const f = await bothArchivedWaitingFixture(t), { bridge, db, marker } = f;
  assert.equal(db.prepare('SELECT count(*) n FROM formal_companion_captures').get().n, 0, 'the head blocked every first fact');
  const histories = db.prepare('SELECT * FROM account_match_history ORDER BY room_id').all();
  const states = db.prepare('SELECT * FROM formal_companion_states ORDER BY room_id').all();
  const receipt = await bridge.ingest(marker); assert.equal(receipt.reason, 'formal_retired_parser_wait');
  assert.deepEqual(await bridge.ingest(marker), receipt);
  const archived = db.prepare('SELECT * FROM formal_companion_evidence_archive WHERE delivery_id=?').get(marker.deliveryId);
  assert.equal(archived.room_id, 'formal-room'); assert.equal(archived.session_id, 'game-2');
  assert.deepEqual(JSON.parse(archived.body), marker);
  const capture = db.prepare('SELECT * FROM formal_companion_captures WHERE capture_id=?').get(marker.captureId);
  assert.equal(capture.room_id, 'next-room'); assert.equal(capture.canonical_session_id, 'new-game-2');
  assert.equal(capture.player_id, 'next-player-2'); assert.equal(capture.account_id, 'account-2');
  const current = { ...marker, deliveryId: 'both-archived-next-facts', gameSessionId: 'new-game-2',
    facts: evidence(2, { sessionId: 'new-game-2', gameUuid: 'new-game-uuid' }) };
  assert.equal((await bridge.ingest(current)).reason, 'formal_archived_game_evidence');
  const nextArchive = db.prepare('SELECT * FROM formal_companion_evidence_archive WHERE delivery_id=?').get(current.deliveryId);
  assert.equal(nextArchive.room_id, 'next-room'); assert.deepEqual(JSON.parse(nextArchive.body), current);
  assert.deepEqual(db.prepare('SELECT * FROM account_match_history ORDER BY room_id').all(), histories);
  assert.deepEqual(db.prepare('SELECT * FROM formal_companion_states ORDER BY room_id').all(), states);
  assert.deepEqual(f.engine.rooms, {}); assert.equal(f.applied.length, 0);
});

test('both-archived marker evidence, capture mapping and ACK are one atomic durable transaction', async t => {
  const f = await bothArchivedWaitingFixture(t);
  f.db.exec("CREATE TRIGGER fail_both_archive BEFORE INSERT ON formal_companion_captures BEGIN SELECT RAISE(ABORT,'capture archive failed'); END");
  await assert.rejects(f.bridge.ingest(f.marker), /capture archive failed/);
  for (const table of ['formal_companion_deliveries', 'formal_companion_evidence_archive', 'formal_companion_captures'])
    assert.equal(f.db.prepare(`SELECT count(*) n FROM ${table}`).get().n, 0);
  f.db.exec('DROP TRIGGER fail_both_archive');
  assert.equal((await f.bridge.ingest(f.marker)).reason, 'formal_retired_parser_wait');
});

test('a dissolved capture with no prior fact can drain its own game using only its exact saved handshake selection', async t => {
  const f = await bothArchivedWaitingFixture(t), { bridge, db, marker } = f;
  const context = { roomId: marker.roomId, playerId: marker.playerId, captureId: marker.captureId };
  assert.equal(bridge.validateArchivedBinding(account(2), context), true);
  const current = { ...marker, deliveryId: 'first-own-facts-after-dissolve', gameSessionId: 'new-game-2',
    facts: evidence(2, { sessionId: 'new-game-2', gameUuid: 'new-game-uuid' }) };
  assert.equal((await bridge.ingest(current)).reason, 'formal_archived_game_evidence');
  assert.equal(db.prepare('SELECT count(*) n FROM formal_companion_captures').get().n, 0, 'a read-only handshake proof need not fabricate a capture row');
  assert.equal(bridge.validateArchivedBinding(account(1), context), false);
  assert.equal(bridge.validateArchivedBinding(account(2), { ...context, gameSessionId: 'game-2' }), false);
  assert.equal(bridge.validateArchivedBinding(account(2), { ...context, captureId: 'another-capture' }), false);
  assert.equal(bridge.validateArchivedBinding(account(2), { ...context, gameUuid: 'old-game-uuid' }), false);
});

test('both-archived marker recovery rejects wrong captures, sessions, attempts, UUIDs, raw fields and unproven history', async t => {
  const stateChange = (f, change) => {
    const state = JSON.parse(f.db.prepare('SELECT state FROM formal_companion_states WHERE room_id=?').get('next-room').state);
    change(state); f.db.prepare('UPDATE formal_companion_states SET state=? WHERE room_id=?').run(JSON.stringify(state), 'next-room');
  };
  const variants = [
    body => body.captureId = 'another-capture',
    body => body.playerId = 'next-player-1',
    body => body.accountId = 'account-1',
    body => body.gameSessionId = body.facts[0].payload.sessionId = 'unbound-parser',
    body => body.gameUuid = 'new-game-uuid',
    body => body.gameUuid = 'unproved-uuid',
    body => body.facts[0].payload.raw = 'raw input',
    body => body.facts[0].payload.data.rawLog = 'raw input',
    body => body.facts.push(fact(2, 'game_started', {}, { sessionId: 'game-2' })),
    (body, f) => stateChange(f, state => state.attemptId = 'other-attempt'),
    (body, f) => stateChange(f, state => state.displayCaptures['next-player-2'].sessionId = 'game-2'),
    (body, f) => f.db.prepare('UPDATE formal_companion_session_attempts SET attempt_id=? WHERE session_id=?')
      .run('other-attempt', 'new-game-2'),
    (body, f) => f.db.prepare('DELETE FROM account_match_history WHERE room_id=?').run('formal-room'),
    (body, f) => f.db.prepare('DELETE FROM account_match_history WHERE room_id=?').run('next-room'),
    (body, f) => f.db.prepare('INSERT INTO formal_companion_captures VALUES(?,?,?,?,?,?)')
      .run(body.captureId, 'account-2', 'formal-room', 'player-2', 1, 'game-2'),
  ];
  for (const mutate of variants) {
    const f = await bothArchivedWaitingFixture(t); mutate(f.marker, f);
    await assert.rejects(f.bridge.ingest(f.marker), { code: 'formal_capture_scope_forbidden' }, String(mutate));
    assert.equal(f.db.prepare('SELECT count(*) n FROM formal_companion_evidence_archive').get().n, 0);
    assert.equal(f.db.prepare('SELECT count(*) n FROM formal_companion_deliveries').get().n, 0);
  }
});

test('first authenticated player drives scoped monotonic matchmaking before a game session exists', async t => {
  let clock = Date.parse('2026-10-23T01:00:00Z');
  const f = fixture(t, { now: () => new Date(clock).toISOString() });
  const room = f.engine.rooms['formal-room'];
  const send = (stage, sequence, extra = {}) => f.bridge.handshake(account(2), { captureId: 'pregame-capture',
    matchmaking: { stage, sequence, attemptId: 'attempt-a', observedAt: new Date(clock).toISOString(), ...extra } });
  const stage = () => f.bridge.snapshot(room.id, viewer(1)).matchmaking?.stage;
  await send('matching', 1); assert.equal(stage(), 'matching');
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM formal_companion_sessions').get().n, 0);
  const revision = room.revision;
  await send('matching', 1); assert.equal(room.revision, revision, 'identical replay does not churn broadcasts');
  clock += 100; await send('connecting', 3); assert.equal(stage(), 'connecting');
  clock += 100; await send('matching', 2); assert.equal(stage(), 'connecting');
  await send('waiting_hero_selection', 4); assert.equal(stage(), 'waiting_hero_selection');
  await send('idle', 5); assert.equal(stage(), undefined);
  clock += 100; await send('matching', 6); assert.equal(stage(), undefined, 'idle is an attempt barrier');
  await send('matching', 7, { attemptId: 'attempt-b' }); assert.equal(stage(), 'matching');
  clock += 100; await send('connecting', 8, { attemptId: 'attempt-a' }); assert.equal(stage(), 'matching', 'retired attempt cannot revive');
  room.roundNumber++; await send('connecting', 9, { attemptId: 'attempt-b' }); assert.equal(stage(), undefined, 'same attempt cannot leak into a new round');
  clock += 100; await send('matching', 1, { attemptId: 'attempt-c' }); assert.equal(stage(), 'matching');
  room.phase = 'postgame'; assert.equal(stage(), undefined);
  assert.equal(f.applied.length, 0, 'display observations cannot apply game effects');
});

test('matchmaking TTL expires independently of presence and old timestamps cannot renew it', async t => {
  let clock = Date.parse('2026-10-23T01:00:00Z');
  const f = fixture(t, { now: () => new Date(clock).toISOString() });
  const room = f.engine.rooms['formal-room'], observedAt = new Date(clock).toISOString();
  const context = { captureId: 'pregame-capture', matchmaking: { stage: 'matching', attemptId: 'a', sequence: 1, observedAt } };
  await f.bridge.handshake(account(1), context);
  clock += 89000; await f.bridge.handshake(account(1), context);
  assert.equal(f.bridge.snapshot(room.id, viewer(2)).matchmaking.stage, 'matching');
  clock += 1001;
  assert.deepEqual(f.bridge.expireConnections(), [room.id]);
  assert.equal(f.bridge.snapshot(room.id, viewer(2)).matchmaking, null);
  f.bridge.acknowledgeConnectionExpiry(room.id); assert.deepEqual(f.bridge.expireConnections(), []);
  await f.bridge.handshake(account(1), { ...context, matchmaking: { ...context.matchmaking, sequence: 2 } });
  assert.equal(f.bridge.snapshot(room.id, viewer(2)).matchmaking, null);
  await assert.rejects(f.bridge.handshake(account(1), { ...context, matchmaking: { stage: 'forged' } }), { code: 'invalid_formal_matchmaking' });
  await f.bridge.handshake(account(1), { ...context, matchmaking: { ...context.matchmaking, observedAt: new Date(clock + 5001).toISOString(), sequence: 3, attemptId: 'future' } });
  assert.equal(f.bridge.snapshot(room.id, viewer(2)).matchmaking, null);
  await f.bridge.handshake(account(1), { ...context, matchmaking: { ...context.matchmaking, observedAt: new Date(clock + 2000).toISOString(), sequence: 4, attemptId: 'legal-skew' } });
  assert.equal(f.bridge.snapshot(room.id, viewer(2)).matchmaking.stage, 'matching', 'a legal clock skew displays on its first broadcast');
});

test('matchmaking cannot attach pre-seat logs, changed captures, changed games or moved memberships', async t => {
  let clock = Date.parse('2026-10-23T01:00:00Z');
  const f = fixture(t, { now: () => new Date(clock).toISOString() }), room = f.engine.rooms['formal-room'];
  room.players[0].joinedAt = new Date(clock).toISOString();
  const event = { stage: 'matching', attemptId: 'a', sequence: 1, observedAt: new Date(clock - 1).toISOString() };
  await f.bridge.handshake(account(1), { captureId: 'a', matchmaking: event });
  assert.equal(f.bridge.snapshot(room.id, viewer(2)).matchmaking, null);
  event.observedAt = new Date(clock).toISOString(); await f.bridge.handshake(account(1), { captureId: 'a', matchmaking: event });
  clock++; await f.bridge.handshake(account(1), { captureId: 'b', matchmaking: { ...event, sequence: 2, stage: 'connecting', observedAt: new Date(clock).toISOString() } });
  assert.equal(f.bridge.snapshot(room.id, viewer(2)).matchmaking, null);
  clock++; await f.bridge.handshake(account(1), { captureId: 'b', gameSessionId: 'g1', matchmaking: { ...event, attemptId: 'b', sequence: 3, observedAt: new Date(clock).toISOString() } });
  assert.equal(f.bridge.snapshot(room.id, viewer(2)).matchmaking.stage, 'matching');
  room.players[0].membership = 'left';
  assert.equal(f.bridge.snapshot(room.id, viewer(2)).matchmaking, null);
});

test('unseated game is permanently ineligible for later membership, while a fresh game binds', async t => {
  const { bridge, engine, db } = fixture(t), room = engine.rooms['formal-room'];
  const player = room.players.shift();
  const unseated = await hand(bridge);
  assert.equal(unseated.status, 'waiting_room'); assert.equal(unseated.discardGame, true);
  room.players.unshift(player);
  assert.equal((await hand(bridge)).reason, 'game_started_before_membership');
  assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_sessions').get().n, 0);
  assert.equal((await hand(bridge, 1, { gameSessionId: 'fresh-game' })).status, 'ready');
});

test('delayed parsing and current-game bootstrap cannot attach a pre-seat game to a new room', async t => {
  const { bridge, engine } = fixture(t), room = engine.rooms['formal-room'];
  room.createdAt = '2026-10-20T00:00:00Z'; room.players[0].joinedAt = '2026-10-20T00:10:00Z';
  const beforeSeat = await hand(bridge, 1, { gameStartedAt: '2026-10-20T00:09:59Z', joinedInProgress: true });
  assert.equal(beforeSeat.discardGame, true);
  const legitimate = await hand(bridge, 1, { gameSessionId: 'fresh-after-seat', gameStartedAt: '2026-10-20T00:11:00Z', joinedInProgress: true });
  assert.equal(legitimate.status, 'ready');
  room.phase = 'finished';
  assert.equal(bridge.validateBinding(account(1), { roomId: room.id, playerId: 'player-1', gameSessionId: 'fresh-after-seat' }), true);
  assert.equal(bridge.validateBinding(account(2), { roomId: room.id, playerId: 'player-1', gameSessionId: 'fresh-after-seat' }), false);
  assert.equal(bridge.validateBinding(account(1), { roomId: room.id, playerId: 'player-1', gameSessionId: 'unknown-game' }), false);
  assert.equal((await hand(bridge, 1, { gameSessionId: 'fresh-after-seat' })).reason, 'saved_game_closed');
});

function betaRoster(engine, humans = 1) {
  const room = engine.rooms['formal-room'];
  room.betaTest = { enabled: true, started: true };
  room.players.forEach((p, i) => {
    if (i >= humans) Object.assign(p, { testBot: true, name: `人机${i + 1 - humans}`, betaPlaceholderName: `人机${i + 1 - humans}` });
  });
  return room;
}

test('beta real collector complements placeholder identities without changing seats or granting bot membership', async t => {
  const { bridge, engine } = fixture(t);
  const room = betaRoster(engine), ids = room.players.map(p => p.id);
  await hand(bridge);
  // A short name is deliberately left pending, then a later full roster binds it.
  await bridge.ingest(delivery(evidence()));
  assert.equal(bridge.projections(room.id).length, 1);
  assert.equal(room.players.filter(p => p.testBot && p.betaIdentityRound).length, 0);
  const facts = evidence(1, { allNames: true }).map(f => ({ ...f,
    factId: f.factId.replace('fact-', 'late-'), payload: { ...f.payload, sequence: f.payload.sequence + 5 } }));
  await bridge.ingest(delivery(facts, 1, { deliveryId: 'full-roster' }));
  assert.deepEqual(room.players.map(p => p.id), ids);
  assert.deepEqual(room.players.map(p => p.name).sort(), Array.from({ length: 8 }, (_, i) => account(i + 1).name).sort());
  assert.equal(Object.keys(bridge.projections(room.id)[0].bindings).length, 8);
  assert.equal((await bridge.handshake(account(2))).status, 'waiting_room');
  const safe = bridge.snapshot(room.id, viewer(1));
  assert.equal(safe.connections.length, 1); assert.equal(safe.connections[0].connected, true);
});

test('beta identity union rejects incompatible rosters and publishes a blocking identity issue', async t => {
  const { bridge, engine, applied } = fixture(t);
  const room = betaRoster(engine, 2);
  await hand(bridge, 1); await hand(bridge, 2);
  await bridge.ingest(delivery(evidence(1, { allNames: true })));
  const before = room.players.map(p => p.name);
  const facts = evidence(2, { allNames: true });
  facts[3].payload.data.players[7].name = '另一对局选手#9999';
  await bridge.ingest(delivery(facts, 2));
  assert.deepEqual(room.players.map(p => p.name), before);
  assert.equal(bridge.projections(room.id).length, 0);
  assert.ok(applied.at(-1).state.issues.includes('beta_roster_conflict'));
});

test('beta perspectives with different game-local IDs keep the same stable seats and next games replace only bot labels', async t => {
  const { bridge, engine } = fixture(t), room = betaRoster(engine, 2);
  await hand(bridge, 1); await hand(bridge, 2);
  await bridge.ingest(delivery(evidence(1, { allNames: true })));
  const before = room.players.map(p => ({ id: p.id, name: p.name }));
  await bridge.ingest(delivery(evidence(2, { allNames: true, offset: 100 }), 2));
  assert.deepEqual(room.players.map(p => ({ id: p.id, name: p.name })), before);
  assert.equal(bridge.projections(room.id).length, 2);
  assert.equal(Object.keys(bridge.projections(room.id)[1].bindings).length, 8);
  room.roundNumber++;
  assert.equal((await bridge.ingest(delivery([], 1, { deliveryId: 'late-old-game', gameSessionId: 'game-1' }))).ignored, true);
  const sessionId = 'new-real-game';
  await bridge.handshake(account(1), { gameSessionId: sessionId, gameUuid: 'new-uuid' });
  const facts = evidence(1, { allNames: true, sessionId, gameUuid: 'new-uuid' });
  facts[3].payload.data.players.slice(2).forEach((p, i) => { p.name = `新对手${i + 1}#900${i}`; });
  await bridge.ingest(delivery(facts, 1, { deliveryId: 'new-round-roster', captureId: 'new-capture', runId: 'new-run', gameSessionId: sessionId }));
  assert.deepEqual(room.players.map(p => p.id), before.map(p => p.id));
  assert.ok(room.players.slice(2).every(p => p.name.startsWith('新对手') && p.betaIdentityRound === 2));
  assert.equal(bridge.projections(room.id).length, 1);
});

test('beta roster requires all real participants and rolls back identity binding with delivery persistence', async t => {
  const { bridge, engine, db } = fixture(t);
  betaRoster(engine, 2);
  await hand(bridge);
  const facts = evidence(1, { allNames: true });
  facts[3].payload.data.players[1].name = '不在本房的真人#9876';
  await bridge.ingest(delivery(facts));
  assert.ok(engine.rooms['formal-room'].players.slice(2).every(p => p.name.startsWith('人机')));
  assert.equal(bridge.projections('formal-room').length, 0);
  const h = fixture(t); betaRoster(h.engine); await hand(h.bridge);
  h.db.exec("CREATE TRIGGER reject_beta_delivery BEFORE INSERT ON formal_companion_deliveries BEGIN SELECT RAISE(ABORT,'fixture'); END");
  await assert.rejects(h.bridge.ingest(delivery(evidence(1, { allNames: true }))));
  assert.ok(h.engine.rooms['formal-room'].players.slice(1).every(p => p.name.startsWith('人机')));
  assert.equal(h.bridge.projections('formal-room').length, 0);
});

test('authenticated companion presence expires, stays separate from observed identity, and resets on restart', async t => {
  let clock = Date.parse('2026-10-21T01:00:00Z');
  const h = fixture(t, { now: () => new Date(clock).toISOString(), connectionTtlMs: 15000 });
  await hand(h.bridge);
  const revision = h.engine.rooms['formal-room'].revision;
  await hand(h.bridge); assert.equal(h.engine.rooms['formal-room'].revision, revision);
  await h.bridge.ingest(delivery(evidence(1, { allNames: true })));
  assert.equal(h.bridge.connections('formal-room').filter(p => p.connected).length, 1);
  clock += 15001;
  assert.deepEqual(h.bridge.expireConnections(), ['formal-room']);
  // An unsuccessful transaction can retry; the notification is consumed only
  // after the server commits its revision and publishes the current status.
  assert.deepEqual(h.bridge.expireConnections(), ['formal-room']);
  h.bridge.acknowledgeConnectionExpiry('formal-room');
  assert.deepEqual(h.bridge.expireConnections(), []);
  assert.ok(h.bridge.connections('formal-room').every(p => !p.connected));
  await hand(h.bridge); assert.equal(h.bridge.connections('formal-room')[0].verified, true);
  const fresh = createFormalCompanion({ engine: h.engine, db: h.db, transaction: async (_id, operation) => operation() });
  assert.ok(fresh.connections('formal-room').every(p => !p.connected));
});

test('handshake discovers the authenticated real seat and requires an unambiguous live membership', async t => {
  const { bridge, engine, db } = fixture(t);
  const result = await hand(bridge);
  assert.equal(result.status, 'ready'); assert.equal(result.playerId, 'player-1');
  assert.equal(result.roundNumber, 1); assert.equal(result.capturePlan.mode, 'formal');
  assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_sessions').get().n, 1);
  await assert.rejects(bridge.handshake({ id: 'fake', name: '选手1' }), { code: 'authenticated_website_account_required' });
  await assert.rejects(hand(bridge, 1, { simulation: {} }), { code: 'formal_simulation_forbidden' });
  engine.rooms.other = { ...structuredClone(engine.rooms['formal-room']), id: 'other' };
  assert.equal((await bridge.handshake(account(2))).status, 'ambiguous_room');
  engine.rooms.other.liveTest = {};
  assert.equal((await bridge.handshake(account(2))).status, 'ready');
  engine.rooms['formal-room'].players[2].managed = true;
  assert.equal((await bridge.handshake(account(3))).status, 'waiting_room');
});

test('the same formal round rejects an unrelated new game and accepts a proven restoration alias', async t => {
  const { bridge } = fixture(t);
  await hand(bridge);
  assert.equal((await hand(bridge, 1, { gameSessionId: 'unrelated' })).reason, 'another_game_in_round');
  assert.equal((await hand(bridge, 2, { gameUuid: 'different-game' })).reason, 'different_game_in_round');
  const restored = await hand(bridge, 1, { gameSessionId: 'restored', previousGameSessionId: 'game-1', restoredGameSnapshot: true });
  assert.equal(restored.status, 'ready'); assert.equal(restored.restorePreviousGameSessionId, 'game-1');
  await assert.rejects(hand(bridge, 1, { gameUuid: 'changed-game' }), { code: 'formal_game_uuid_conflict' });
});

test('a refused game handshake reports authenticated binding wait without retaining stale live capture or changing evidence', async t => {
  const h = fixture(t);
  await hand(h.bridge, 1, { captureId: 'original-capture', gameActive: true });
  const before = h.db.prepare('SELECT state FROM formal_companion_states').get().state;
  const result = await hand(h.bridge, 1, { gameSessionId: 'new-session', captureId: 'unbound-capture',
    gameActive: true, bindingDiscovery: true });
  assert.equal(result.reason, 'another_game_in_round');
  assert.deepEqual(h.bridge.connections('formal-room')[0], { playerId: 'player-1', connected: true,
    verified: true, bindingReason: 'another_game_in_round' });
  assert.equal(h.bridge.snapshot('formal-room', viewer(1)).selectionPreviews.connected, false);
  assert.equal(h.db.prepare('SELECT state FROM formal_companion_states').get().state, before);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM formal_companion_sessions').get().n, 1);
  const revision = h.engine.rooms['formal-room'].revision, broadcasts = h.broadcasts.length;
  await hand(h.bridge, 1, { gameSessionId: 'new-session', gameActive: true });
  assert.equal(h.engine.rooms['formal-room'].revision, revision);
  assert.equal(h.broadcasts.length, broadcasts, 'identical blocked heartbeat renews presence without revision churn');
  await hand(h.bridge, 1, { gameSessionId: 'new-session', previousGameSessionId: 'game-1',
    restoredGameSnapshot: true, captureId: 'original-capture', gameActive: true });
  assert.equal(h.bridge.connections('formal-room')[0].bindingReason, undefined);
});

test('another owners different UUID exposes only a bounded wait reason which expires and never pins the wrong game', async t => {
  let clock = Date.parse('2026-10-23T01:00:00Z');
  const h = fixture(t, { now: () => new Date(clock).toISOString(), connectionTtlMs: 1000 });
  await hand(h.bridge);
  await hand(h.bridge, 2, { gameUuid: 'another-uuid', gameActive: true });
  assert.equal(h.bridge.connections('formal-room')[1].bindingReason, 'different_game_in_round');
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM formal_companion_sessions').get().n, 1);
  clock += 1001;
  assert.equal(h.bridge.connections('formal-room')[1].bindingReason, undefined);
  assert.equal(h.bridge.connections('formal-room')[1].connected, false);
  h.engine.rooms['formal-room'].roundNumber++;
  await hand(h.bridge, 2, { gameUuid: 'another-uuid', gameActive: true });
  assert.equal(h.bridge.connections('formal-room')[1].bindingReason, undefined);
});

test('an explicit test attempt archives prior facts byte-for-byte and isolates captures, presence and late deliveries in the same round', async t => {
  const h = fixture(t), room = h.engine.rooms['formal-room'];
  await hand(h.bridge, 1, { captureId: 'capture-1', gameActive: true });
  await h.bridge.ingest(delivery(evidence(1, { allNames: true })));
  const prior = h.db.prepare('SELECT state FROM formal_companion_states').get().state;
  assert.ok(h.bridge.projections(room.id).length > 0);
  room.current.companionAttemptId = 'approved-test-restart';
  assert.equal(h.bridge.projections(room.id).length, 0);
  assert.equal(h.bridge.connections(room.id)[0].connected, false);
  let persisted = 0;
  const reconciled = h.bridge.reconcile(room.id, () => ({ persistExtra: () => persisted++ }));
  h.db.exec('BEGIN'); reconciled.persistExtra(); h.db.exec('COMMIT');
  assert.equal(persisted, 1);
  assert.equal(h.db.prepare('SELECT state FROM formal_companion_attempt_states').get().state, prior);
  assert.equal((await hand(h.bridge)).reason, 'saved_game_closed');
  const oldTail = await h.bridge.ingest(delivery([fact(6, 'round_changed', { turn: 6, round: 3, phase: 'combat' })], 1,
    { deliveryId: 'late-old-game' }));
  assert.equal(oldTail.ignored, true);
  assert.equal(h.bridge.projections(room.id).length, 0);
  const result = await hand(h.bridge, 1, { gameSessionId: 'current-game', gameUuid: 'current-uuid',
    captureId: 'current-capture', gameActive: true });
  assert.equal(result.status, 'ready');
  await h.bridge.ingest(delivery(evidence(1, { sessionId: 'current-game', gameUuid: 'current-uuid', allNames: true }), 1,
    { captureId: 'current-capture', runId: 'current-run', deliveryId: 'current-delivery' }));
  const sources = h.bridge.projections(room.id);
  assert.equal(sources.length, 1); assert.equal(sources[0].boundSessionId, 'current-game');
  assert.equal(h.db.prepare('SELECT state FROM formal_companion_attempt_states').get().state, prior);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM formal_companion_sessions').get().n, 2);
  assert.equal(room.roundNumber, 1);
});

test('approved alias handshakes retain their canonical capture restoration instruction after lost responses and later restarts', async t => {
  const { bridge } = fixture(t);
  await hand(bridge);
  for (const [gameSessionId, previousGameSessionId] of [['joined', 'game-1'], ['restarted', 'joined']]) {
    const context = { gameSessionId, previousGameSessionId, joinedInProgress: true };
    const first = await hand(bridge, 1, context);
    assert.equal(first.restorePreviousGameSessionId, 'game-1');
    // The room authority has committed, but the platform may have rolled back
    // before pinning the alias. Its retry must select the same old capture.
    assert.deepEqual(await hand(bridge, 1, context), first);
    assert.equal((await hand(bridge, 1, { gameSessionId })).restorePreviousGameSessionId, 'game-1');
  }
});

test('re-authenticated same-game recovery can find one exact canonical UUID without a local previous-session label', async t => {
  const { bridge } = fixture(t);
  await hand(bridge);
  for (const [session, context] of [
    ['missing-uuid', { gameUuid: undefined, joinedInProgress: true }],
    ['wrong-uuid', { gameUuid: 'different-uuid', joinedInProgress: true }],
    ['no-restore-proof', {}],
    ['wrong-previous', { previousGameSessionId: 'unrelated', restoredGameSnapshot: true }],
  ]) assert.equal((await hand(bridge, 1, { gameSessionId: session, ...context })).reason, 'another_game_in_round');
  for (const session of ['reauthenticated', 'restarted-again']) {
    const context = { gameSessionId: session, joinedInProgress: true };
    const result = await hand(bridge, 1, context);
    assert.equal(result.status, 'ready'); assert.equal(result.restorePreviousGameSessionId, 'game-1');
    assert.deepEqual(await hand(bridge, 1, context), result);
  }
});

test('native log connection proof restores only its original owner and game scope without inventing a UUID', async t => {
  const { bridge, db, engine } = fixture(t);
  const gameConnectionKey = 'a'.repeat(64), extra = { gameUuid: undefined, gameConnectionKey };
  await hand(bridge, 1, extra);
  const original = db.prepare('SELECT * FROM formal_companion_sessions').get();
  assert.equal(original.game_uuid, null);
  const context = { ...extra, gameSessionId: 'native-reconnect', restoredGameSnapshot: true };
  const restored = await hand(bridge, 1, context);
  assert.equal(restored.status, 'ready'); assert.equal(restored.restorePreviousGameSessionId, 'game-1');
  assert.deepEqual(await hand(bridge, 1, context), restored, 'a lost response does not mint another receiver');
  assert.equal(db.prepare('SELECT game_uuid FROM formal_companion_sessions WHERE session_id=?').get('native-reconnect').game_uuid, null);
  for (const [id, changed] of [
    ['new-real-game', { restoredGameSnapshot: false }],
    ['wrong-key', { gameConnectionKey: 'b'.repeat(64) }],
    ['missing-key', { gameConnectionKey: undefined }],
    ['wrong-previous', { previousGameSessionId: 'unrelated' }],
  ]) assert.equal((await hand(bridge, 1, { ...context, gameSessionId: id, ...changed })).reason, 'another_game_in_round', id);
  await hand(bridge, 2, { gameUuid: undefined });
  assert.equal((await hand(bridge, 2, { ...context, gameSessionId: 'other-owner' })).reason, 'another_game_in_round');
  engine.rooms['formal-room'].current.companionAttemptId = 'fresh-attempt';
  const fresh = await hand(bridge, 1, { ...context, gameSessionId: 'new-attempt' });
  assert.equal(fresh.status, 'ready'); assert.equal(fresh.restorePreviousGameSessionId, undefined);
  assert.equal(db.prepare('SELECT canonical_session_id FROM formal_companion_sessions WHERE session_id=?').get('new-attempt').canonical_session_id, 'new-attempt');
});

test('native connection identity cannot override an explicit conflicting UUID or change after pinning', async t => {
  const { bridge, db } = fixture(t);
  const key = 'c'.repeat(64);
  await hand(bridge, 1, { gameConnectionKey: key });
  assert.equal((await hand(bridge, 1, { gameSessionId: 'conflicting-uuid', gameConnectionKey: key,
    restoredGameSnapshot: true, gameUuid: 'different' })).reason, 'another_game_in_round');
  assert.equal((await hand(bridge, 1, { gameSessionId: 'conflicting-key', gameConnectionKey: 'd'.repeat(64),
    restoredGameSnapshot: true })).reason, 'another_game_in_round');
  await assert.rejects(hand(bridge, 1, { gameConnectionKey: 'e'.repeat(64) }), { code: 'formal_game_connection_conflict' });
  for (const value of ['', 'short', 'A'.repeat(64), [key], null])
    await assert.rejects(hand(bridge, 1, { gameConnectionKey: value }), { code: 'invalid_game_connection_key' });
  assert.equal(db.prepare('SELECT count(*) n FROM formal_companion_connection_keys').get().n, 1);
  const alias = await hand(bridge, 1, { gameSessionId: 'uuid-only-alias', joinedInProgress: true });
  assert.equal(alias.restorePreviousGameSessionId, 'game-1');
  await assert.rejects(hand(bridge, 1, { gameSessionId: 'uuid-only-alias', gameConnectionKey: 'e'.repeat(64) }),
    { code: 'formal_game_connection_conflict' }, 'a keyless UUID alias cannot replace the canonical game connection');
  assert.equal((await hand(bridge, 1, { gameSessionId: 'transitive-alias', gameUuid: undefined,
    gameConnectionKey: 'e'.repeat(64), restoredGameSnapshot: true })).reason, 'another_game_in_round');
  const matching = await hand(bridge, 1, { gameSessionId: 'uuid-only-alias', gameConnectionKey: key });
  assert.equal(matching.status, 'ready');
  assert.equal((await hand(bridge, 1, { gameSessionId: 'transitive-good', gameUuid: undefined,
    gameConnectionKey: key, restoredGameSnapshot: true })).restorePreviousGameSessionId, 'game-1');
});

test('native connection identity and its game pin persist atomically across failed writes and authority restarts', async t => {
  const f = fixture(t), gameConnectionKey = 'f'.repeat(64);
  f.db.exec("CREATE TRIGGER reject_connection_pin BEFORE INSERT ON formal_companion_connection_keys BEGIN SELECT RAISE(ABORT,'fixture pin failure'); END");
  await assert.rejects(hand(f.bridge, 1, { gameUuid: undefined, gameConnectionKey }));
  assert.equal(f.db.prepare('SELECT count(*) n FROM formal_companion_sessions').get().n, 0);
  f.db.exec('DROP TRIGGER reject_connection_pin');
  await hand(f.bridge, 1, { gameUuid: undefined, gameConnectionKey });
  const restarted = createFormalCompanion({ engine: f.engine, db: f.db,
    transaction: async (_id, operation, committed, options = {}) => {
      f.db.exec('BEGIN'); try { const result = operation(); options.persistExtra?.(result); f.db.exec('COMMIT'); committed?.(result); return result; }
      catch (error) { f.db.exec('ROLLBACK'); throw error; }
    } });
  const restored = await hand(restarted, 1, { gameSessionId: 'restart-alias', gameUuid: undefined,
    gameConnectionKey, joinedInProgress: true });
  assert.equal(restored.status, 'ready'); assert.equal(restored.restorePreviousGameSessionId, 'game-1');
});

test('queued handshakes from different native sessions cannot concurrently enrich aliases with conflicting keys', async t => {
  const f = fixture(t);
  await hand(f.bridge, 1);
  await hand(f.bridge, 1, { gameSessionId: 'keyless-alias', joinedInProgress: true });
  let queue = Promise.resolve();
  const bridge = createFormalCompanion({ engine: f.engine, db: f.db,
    transaction: (_id, operation, committed, { persistExtra } = {}) => {
      const current = queue.then(() => {
        f.db.exec('BEGIN'); try {
          const result = operation(); persistExtra?.(result); f.db.exec('COMMIT'); committed?.(result); return result;
        } catch (error) { f.db.exec('ROLLBACK'); throw error; }
      });
      queue = current.catch(() => {}); return current;
    } });
  const results = await Promise.allSettled([
    hand(bridge, 1, { gameConnectionKey: 'a'.repeat(64) }),
    hand(bridge, 1, { gameSessionId: 'keyless-alias', gameConnectionKey: 'b'.repeat(64) }),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'formal_game_connection_conflict');
  assert.equal(f.db.prepare('SELECT count(DISTINCT connection_key) n FROM formal_companion_connection_keys').get().n, 1);
});

test('a UUID proven by ingested facts recovers after a crash before the next heartbeat, including legacy null pins', async t => {
  const { bridge, db } = fixture(t);
  await hand(bridge, 1, { gameUuid: undefined });
  assert.equal(db.prepare('SELECT game_uuid FROM formal_companion_sessions').get().game_uuid, null);
  await bridge.ingest(delivery(evidence()));
  assert.equal(db.prepare('SELECT game_uuid FROM formal_companion_sessions').get().game_uuid, 'uuid-one');
  const first = await hand(bridge, 1, { gameSessionId: 'crash-reconnect', joinedInProgress: true });
  assert.equal(first.status, 'ready'); assert.equal(first.restorePreviousGameSessionId, 'game-1');
  // Older servers saved the same validated source UUID without updating pins.
  db.prepare('UPDATE formal_companion_sessions SET game_uuid=NULL').run();
  const legacy = await hand(bridge, 1, { gameSessionId: 'legacy-crash', previousGameSessionId: 'game-1', restoredGameSnapshot: true });
  assert.equal(legacy.status, 'ready'); assert.equal(legacy.restorePreviousGameSessionId, 'game-1');
  for (const [session, context] of [['other-uuid', { gameUuid: 'another-uuid', joinedInProgress: true }],
    ['no-proof', {}], ['foreign-source', { joinedInProgress: true }]]) {
    const owner = session === 'foreign-source' ? 2 : 1;
    if (owner === 2) await hand(bridge, owner, { gameUuid: undefined });
    assert.equal((await hand(bridge, owner, { gameSessionId: session, ...context })).reason, 'another_game_in_round');
  }
});

test('UUID pin enrichment and source facts commit atomically and can retry after a failed pin write', async t => {
  const { bridge, db } = fixture(t);
  await hand(bridge, 1, { gameUuid: undefined });
  db.exec("CREATE TRIGGER reject_uuid_pin BEFORE UPDATE ON formal_companion_sessions BEGIN SELECT RAISE(ABORT,'fixture pin write failure'); END");
  await assert.rejects(bridge.ingest(delivery(evidence())));
  assert.equal(db.prepare('SELECT game_uuid FROM formal_companion_sessions').get().game_uuid, null);
  assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_captures').get().n, 0);
  db.exec('DROP TRIGGER reject_uuid_pin');
  assert.equal((await bridge.ingest(delivery(evidence()))).applied, true);
  assert.equal((await hand(bridge, 1, { gameSessionId: 'retry-reconnect', joinedInProgress: true })).status, 'ready');
});

test('same-capture restart backfill keeps applied battle and elimination facts without duplicate effects or review', async t => {
  const { bridge, applied } = fixture(t);
  await hand(bridge);
  const original = [...evidence(1, { allNames: true }),
    fact(6, 'combat_result', { round: 2, localPlayerId: 1, opponentPlayerId: 2, outcome: 'win',
      damageApplied: 3, healthLost: 3, armorLost: 0, issues: [],
      source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } }),
    fact(7, 'player_changed', { playerId: 2, after: { health: 0 } }),
    fact(8, 'player_outcome', { playerId: 2, finalPlacement: 8, eliminated: true, placementStatus: 'final',
      evidence: ['stable_outcome_boundary:elimination_rank'] })];
  for (const [index, item] of original.entries()) Object.assign(item.payload, {
    sourceId: 'old-log-epoch', offset: String(index * 100), logTime: `12:00:00.${String(index).padStart(7, '0')}`,
  });
  await bridge.ingest(delivery(original));
  assert.deepEqual(applied.at(-1).effects.map(effect => effect.type).sort(), ['battle', 'elimination']);
  await hand(bridge, 1, { gameSessionId: 'joined', previousGameSessionId: 'game-1', joinedInProgress: true });
  const replay = structuredClone(original);
  replay.splice(1, 0, fact(0, 'coverage_gap', { reason: 'started_mid_game' }));
  for (const [index, item] of replay.entries()) {
    item.factId = `joined:${index}`;
    Object.assign(item.payload, { eventId: item.factId, sessionId: 'joined', sequence: 20 + index, sourceId: 'new-log-epoch' });
  }
  const players = structuredClone(original[3].payload.data.players); players[1].health = 0;
  replay.push(fact(30, 'round_changed', { round: 7, turn: 13, phase: 'recruit' }, { sessionId: 'joined', gameRound: 7, phase: 'recruit' }),
    fact(31, 'player_snapshot', { boundary: 'midgame_start', players }, { sessionId: 'joined', gameRound: 7, phase: 'recruit' }));
  await bridge.ingest(delivery(replay, 1, { deliveryId: 'restart-replay' }));
  const projection = bridge.projections('formal-room')[0];
  assert.equal(projection.gameRound, 7); assert.equal(projection.battles[2].status, 'proven');
  assert.equal(projection.participants[2].firstObservedDeathRound, 2);
  assert.equal(projection.participants[2].finalPlacement, 8);
  assert.deepEqual(applied.at(-1).effects, []);
  assert.equal(bridge.snapshot('formal-room', viewer(1)).reviewRequired, false);
  await bridge.ingest(delivery(replay, 1, { deliveryId: 'restart-replay-duplicate' }));
  assert.deepEqual(applied.at(-1).effects, []);
});

test('formal projection binds exact real names and never exports placeholder seats', async t => {
  const { bridge, applied } = fixture(t);
  await hand(bridge);
  await bridge.ingest(delivery(evidence()));
  const projection = bridge.projections('formal-room')[0];
  assert.deepEqual(projection.bindings, { 1: 'player-1' });
  assert.equal(projection.participants[2].roomPlayerId, null);
  assert.equal(JSON.stringify(projection.bindings).includes('formal-unbound'), false);
  assert.equal(applied[0].state.projections[0].identity.status, 'verified');
  const safe = bridge.snapshot('formal-room', viewer(1));
  assert.equal(safe.ownCapture, 'verified'); assert.equal(safe.missing.length, 7);
  assert.equal('_journal' in safe, false); assert.equal('sources' in safe, false);
  assert.equal(JSON.stringify(safe).includes('10000'), false);
  await assert.rejects(bridge.ingest(delivery(evidence(), 1, { deliveryId: 'wrong-account', accountId: 'account-2' })), { code: 'formal_capture_scope_forbidden' });
});

test('local game account mismatch produces no trusted evidence or automatic registration', async t => {
  const { bridge, applied } = fixture(t);
  await hand(bridge);
  const facts = evidence(); facts[2].payload.data.battleTag = account(2).name;
  await bridge.ingest(delivery(facts));
  assert.equal(bridge.projections('formal-room').length, 0);
  assert.equal(applied[0].effects.length, 0);
  assert.equal(bridge.snapshot('formal-room', viewer(1)).ownCapture, 'missing');
});

test('multiple collectors complement one game even when local game player IDs differ', async t => {
  const { bridge } = fixture(t);
  await hand(bridge, 1); await hand(bridge, 2);
  await bridge.ingest(delivery(evidence()));
  await bridge.ingest(delivery(evidence(2, { allNames: true, offset: 40 }), 2));
  const projections = bridge.projections('formal-room');
  assert.equal(projections.length, 2);
  assert.equal(projections[1].bindings[42], 'player-2');
  assert.equal(projections[1].bindings[41], 'player-1');
  assert.deepEqual(bridge.snapshot('formal-room', viewer(1)).missing, []);
  assert.equal(bridge.snapshot('formal-room', viewer(3)).ownCapture, 'missing');
});

test('collectors without a shared game UUID stay isolated until both identify the same game', async t => {
  const { bridge } = fixture(t);
  await hand(bridge, 1, { gameUuid: undefined }); await hand(bridge, 2, { gameUuid: undefined });
  await bridge.ingest(delivery(evidence(1, { gameUuid: null })));
  await bridge.ingest(delivery(evidence(2, { gameUuid: null }), 2));
  assert.equal(bridge.projections('formal-room').length, 1);
  await hand(bridge, 1); await hand(bridge, 2);
  await bridge.ingest(delivery([], 1, { deliveryId: 'enrich-1', gameSessionId: 'game-1' }));
  await bridge.ingest(delivery([], 2, { deliveryId: 'enrich-2', gameSessionId: 'game-2' }));
  assert.equal(bridge.projections('formal-room').length, 2);
});

const freshOwnEvidence = (owner, observedAt, options = {}) => evidence(owner, { gameUuid: null, ...options })
  .map(item => ({ ...item, payload: { ...item.payload, observedAt } }));
const activeOwnHand = (bridge, owner, extra = {}) => hand(bridge, owner, {
  gameUuid: undefined, gameActive: true, captureId: `capture-${owner}`, ...extra });
const statusRow = (bridge, owner) => bridge.snapshot('formal-room', viewer(1)).rosterStatus.players.find(row => row.playerId === `player-${owner}`);

test('live hero previews use authenticated selected captures for each owner without merging scoring identities', async t => {
  let clock = '2026-10-22T14:40:00Z';
  const { bridge, engine, applied } = fixture(t, { now: () => clock, connectionTtlMs: 10000 });
  const room = engine.rooms['formal-room']; room.phase = 'pregame';
  const choice = (owner, sequence, kind, extra = {}) => fact(sequence, kind, {
    playerId: owner, category: 'hero_selection', choiceId: 1, quality: 'server_confirmed',
    candidates: [{ cardId: 'BG20_HERO_201' }, { cardId: 'BG35_HERO_001' }],
    selected: kind === 'selection_picked' ? [{ cardId: 'BG35_HERO_001' }] : [], ...extra,
  }, { sessionId: `game-${owner}`, gameRound: 0, phase: 'hero_selection', observedAt: clock });
  for (const owner of [1, 2]) {
    await activeOwnHand(bridge, owner);
    const facts = freshOwnEvidence(owner, clock).map(item => ({ ...item,
      payload: { ...item.payload, gameRound: 0, phase: 'hero_selection' } }));
    facts[4].payload.data = { turn: 0, round: 0, phase: 'hero_selection' };
    facts.push(choice(owner, 6, 'selection_snapshot'));
    await bridge.ingest(delivery(facts, owner));
  }
  const own = bridge.snapshot(room.id, viewer(2));
  assert.equal(own.acceptedSources, 1, 'UUID-less sources still do not combine for scoring');
  assert.equal(own.selectionPreviews.connected, true);
  assert.deepEqual(own.selectionPreviews.players.map(row => row.playerId), ['player-2']);
  assert.equal(own.selectionPreviews.players[0].candidates.length, 2);
  assert.ok(own.selectionPreviews.players[0].candidates[0].powers[0].text);
  assert.equal(bridge.snapshot(room.id, viewer(3)).selectionPreviews.players.length, 0);
  assert.equal(bridge.snapshot(room.id, { isJudge: true }).selectionPreviews.players.length, 2);
  assert.equal(JSON.stringify(own.selectionPreviews).includes('_journal'), false);
  assert.throws(() => bridge.snapshot(room.id, { ...viewer(2), accountName: account(1).name }), /membership/);
  clock = '2026-10-22T14:40:09Z';
  await activeOwnHand(bridge, 2);
  await bridge.ingest(delivery([choice(2, 7, 'selection_picked')], 2, { deliveryId: 'selection-confirmed' }));
  assert.equal(bridge.snapshot(room.id, viewer(2)).selectionPreviews.players[0].status, 'selected');
  clock = '2026-10-22T14:40:11Z';
  assert.equal(bridge.snapshot(room.id, viewer(2)).selectionPreviews.players.length, 1, 'new choice is fresh activity');
  assert.equal(bridge.snapshot(room.id, viewer(1)).selectionPreviews.connected, false, 'expired collector clears browser presentation');
  await activeOwnHand(bridge, 2, { gameActive: false });
  assert.equal(bridge.snapshot(room.id, viewer(2)).selectionPreviews.connected, false);
  assert.equal(bridge.snapshot(room.id, viewer(2)).selectionPreviews.players.length, 0);
  await activeOwnHand(bridge, 2);
  assert.equal(bridge.snapshot(room.id, viewer(2)).selectionPreviews.players.length, 1);
  room.roundNumber = 2;
  assert.equal(bridge.snapshot(room.id, viewer(2)).selectionPreviews.players.length, 0, 'website game boundary drops old choices');
  assert.ok(applied.every(batch => batch.effects.length === 0));
});

test('a pregame parser restart marker cannot block the second live companion hero offers', async t => {
  const clock = '2026-10-23T14:24:00Z';
  const { bridge, engine, db, applied } = fixture(t, { now: () => clock });
  const room = engine.rooms['formal-room']; room.phase = 'pregame';
  const orphan = fact(1, 'coverage_gap', { reason: 'local_parser_state_lost_waiting_for_new_game' },
    { sessionId: 'unbound-parser-wait', gameRound: null, phase: 'unknown', observedAt: clock });
  const blockedHead = delivery([orphan], 2, { deliveryId: 'second-capture-first-observation' });
  await assert.rejects(bridge.ingest(blockedHead), { code: 'formal_capture_scope_forbidden' });
  for (const owner of [1, 2]) await hand(bridge, owner, {
    gameUuid: owner === 1 ? 'uuid-one' : undefined, gameActive: true, captureId: `capture-${owner}`,
  });
  assert.equal(bridge.connections(room.id).filter(row => row.connected).length, 2);
  assert.deepEqual(bridge.snapshot(room.id, { isJudge: true }).selectionPreviews.players, [],
    'two connected companions do not imply observed candidates');
  const receipt = await bridge.ingest(blockedHead);
  assert.equal(receipt.reason, 'formal_unbound_waiting_observation');
  assert.equal(receipt.applied, false); assert.equal(receipt.ignored, true);
  assert.deepEqual(await bridge.ingest(blockedHead), receipt, 'retry receives the same durable no-effect receipt');
  assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_captures').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_sessions WHERE session_id=?').get('unbound-parser-wait').n, 0);
  for (const owner of [1, 2]) {
    const initial = evidence(owner, { gameUuid: owner === 1 ? 'uuid-one' : null }).map(item => ({ ...item,
      payload: { ...item.payload, sequence: item.payload.sequence + (owner === 2 ? 1 : 0),
        gameRound: 0, phase: 'hero_selection', observedAt: clock } }));
    initial[4].payload.data = { turn: 0, round: 0, phase: 'hero_selection' };
    const candidates = owner === 1 ? ['BG20_HERO_201', 'BG35_HERO_001']
      : ['TB_BaconShop_HERO_49', 'BG20_HERO_100'];
    initial.push(fact(owner === 2 ? 7 : 6, 'selection_snapshot', { playerId: owner,
      category: 'hero_selection', choiceId: 1, candidates: candidates.map(cardId => ({ cardId })), selected: [] },
    { sessionId: `game-${owner}`, gameRound: 0, phase: 'hero_selection', observedAt: clock }));
    await bridge.ingest(delivery(initial, owner, { deliveryId: `current-game-${owner}` }));
    if (owner === 1) assert.deepEqual(bridge.snapshot(room.id, { isJudge: true }).selectionPreviews.players
      .map(row => row.playerId), ['player-1'], 'the second owner remains waiting until its actual offer arrives');
  }
  const preview = bridge.snapshot(room.id, { isJudge: true }).selectionPreviews;
  assert.deepEqual(preview.players.map(row => row.playerId), ['player-1', 'player-2']);
  assert.deepEqual(preview.players[1].candidates.map(card => card.cardId), ['TB_BaconShop_HERO_49', 'BG20_HERO_100']);
  for (const owner of [1, 2]) assert.deepEqual(bridge.snapshot(room.id, viewer(owner)).selectionPreviews.players
    .map(row => row.playerId), [`player-${owner}`]);
  assert.deepEqual(bridge.snapshot(room.id, viewer(3)).selectionPreviews.players, []);
  assert.equal(bridge.projections(room.id).length, 1, 'independent UUID-less capture cannot enter shared scoring');
  assert.ok(applied.every(batch => batch.effects.length === 0));
});

test('eight current companion captures recover independently in arrival order while one foreign session stays rejected', async t => {
  const clock = '2026-10-23T14:24:00Z';
  const { bridge, engine, db, applied } = fixture(t, { now: () => clock });
  const room = engine.rooms['formal-room']; room.phase = 'pregame';
  const arrival = [6, 2, 8, 1, 5, 3, 7, 4], delayed = 8;
  const read = () => bridge.snapshot(room.id, { isJudge: true });
  const marker = owner => delivery([fact(1, 'coverage_gap', {
    reason: 'local_parser_state_lost_waiting_for_new_game',
  }, { sessionId: `unbound-wait-${owner}`, gameRound: null, phase: 'unknown', observedAt: clock })], owner,
  { deliveryId: `waiting-head-${owner}` });
  const candidates = owner => idsForOwner(owner).map(cardId => ({ cardId }));
  const idsForOwner = owner => owner % 2 ? ['BG20_HERO_201', 'BG35_HERO_001']
    : ['TB_BaconShop_HERO_49', 'BG20_HERO_100', 'BG20_HERO_201', 'BG35_HERO_001'];
  const current = owner => {
    // Independent captures may assign different game-local IDs to the same
    // formal seats. Only each capture's verified local identity owns its offer.
    const offset = owner * 10;
    const facts = evidence(owner, { offset }).map(item => ({ ...item,
      payload: { ...item.payload, sequence: item.payload.sequence + 1,
        gameRound: 0, phase: 'hero_selection', observedAt: clock } }));
    facts[4].payload.data = { turn: 0, round: 0, phase: 'hero_selection' };
    facts.push(fact(7, 'selection_snapshot', { playerId: owner + offset, category: 'hero_selection',
      choiceId: 1, candidates: candidates(owner), selected: [] },
    { sessionId: `game-${owner}`, gameRound: 0, phase: 'hero_selection', observedAt: clock }));
    return delivery(facts, owner, { deliveryId: `current-offer-${owner}` });
  };
  for (const owner of arrival) await hand(bridge, owner, { gameActive: true, captureId: `capture-${owner}` });
  assert.equal(read().connections.filter(row => row.connected).length, 8);
  assert.deepEqual(read().selectionPreviews.players, [], 'presence never manufactures offers');
  const invalid = current(delayed); invalid.gameSessionId = 'unbound-foreign-game';
  await assert.rejects(bridge.ingest(invalid), { code: 'formal_capture_scope_forbidden' });
  for (const owner of arrival.filter(owner => owner !== delayed)) {
    assert.equal((await bridge.ingest(marker(owner))).ignored, true);
    await bridge.ingest(current(owner));
  }
  const healthy = room.players.filter(player => player.id !== `player-${delayed}`).map(player => player.id);
  assert.deepEqual(read().selectionPreviews.players.map(row => row.playerId), healthy);
  assert.equal(read().acceptedSources, 7);
  await assert.rejects(bridge.ingest(invalid), { code: 'formal_capture_scope_forbidden' });
  assert.deepEqual(read().selectionPreviews.players.map(row => row.playerId), healthy,
    'retrying one rejected capture cannot retract seven independent live offers');
  assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_deliveries WHERE id=?')
    .get(invalid.deliveryId).n, 0);
  assert.equal((await bridge.ingest(marker(delayed))).reason, 'formal_unbound_waiting_observation');
  await bridge.ingest(current(delayed));
  const all = read();
  assert.equal(all.acceptedSources, 8); assert.equal(all.reviewRequired, false);
  assert.deepEqual(all.selectionPreviews.players.map(row => row.playerId), room.players.map(player => player.id));
  for (const owner of arrival) {
    const own = bridge.snapshot(room.id, viewer(owner)).selectionPreviews.players;
    assert.deepEqual(own.map(row => row.playerId), [`player-${owner}`]);
    assert.deepEqual(own[0].candidates.map(card => card.cardId), idsForOwner(owner));
  }
  const saved = JSON.parse(db.prepare('SELECT state FROM formal_companion_states WHERE room_id=? AND round_number=?')
    .get(room.id, room.roundNumber).state);
  assert.equal(Object.keys(saved.sources).length, 8);
  assert.ok(Object.values(saved.sources).every(source => source.journal.every(item => item.kind !== 'coverage_gap')));
  assert.equal(db.prepare("SELECT count(*) AS n FROM formal_companion_sessions WHERE session_id LIKE 'unbound-%'").get().n, 0);
  assert.ok(applied.every(batch => batch.effects.length === 0));
});

test('discarding a waiting marker requires the exact current authenticated capture, attempt and game pin', async t => {
  const variants = [
    body => body.facts[0].payload.data.reason = 'started_mid_game',
    body => body.facts[0].kind = body.facts[0].payload.kind = 'session_interrupted',
    body => body.facts[0].payload.phase = 'hero_selection',
    body => body.facts[0].payload.gameRound = 0,
    body => body.facts[0].payload.historical = true,
    body => body.facts[0].payload.data.candidates = [],
    body => body.facts[0].payload.raw = 'untrusted log',
    body => body.facts[0].payload.sessionId = body.gameSessionId = 'game-1',
    body => body.captureId = 'another-capture',
    body => body.roundNumber = 2,
    (body, room) => room.current.companionAttemptId = 'next-attempt',
    (body, room, db) => db.prepare('DELETE FROM formal_companion_sessions WHERE session_id=?').run('game-2'),
    body => body.facts.push(fact(2, 'selection_snapshot', { playerId: 2, category: 'hero_selection' },
      { sessionId: 'unbound-parser-wait', gameRound: 0, phase: 'hero_selection' })),
  ];
  for (const mutate of variants) {
    const { bridge, engine, db } = fixture(t), room = engine.rooms['formal-room'];
    await activeOwnHand(bridge, 2); await hand(bridge, 1);
    const body = delivery([fact(1, 'coverage_gap', { reason: 'local_parser_state_lost_waiting_for_new_game' },
      { sessionId: 'unbound-parser-wait', gameRound: null, phase: 'unknown' })], 2);
    mutate(body, room, db);
    await assert.rejects(bridge.ingest(body), { code: 'formal_capture_scope_forbidden' }, String(mutate));
    assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_deliveries').get().n, 0);
  }
});

test('switching an authenticated device capture cannot revive the previous capture choices in the same session', async t => {
  const clock = '2026-10-22T14:40:00Z';
  const { bridge, engine } = fixture(t, { now: () => clock });
  const room = engine.rooms['formal-room']; room.phase = 'pregame';
  const initial = evidence().map(item => ({ ...item,
    payload: { ...item.payload, gameRound: 0, phase: 'hero_selection', observedAt: clock } }));
  initial[4].payload.data = { turn: 0, round: 0, phase: 'hero_selection' };
  await hand(bridge, 1, { gameActive: true, captureId: 'capture-1' });
  await bridge.ingest(delivery([...initial, fact(6, 'selection_snapshot', {
    playerId: 1, category: 'hero_selection', choiceId: 1, quality: 'disclosed_candidates',
    candidates: [{ cardId: 'BG20_HERO_201' }, { cardId: 'BG35_HERO_001' }], selected: [],
  }, { gameRound: 0, phase: 'hero_selection', observedAt: clock })]));
  assert.equal(bridge.snapshot(room.id, viewer(1)).selectionPreviews.players.length, 1);
  await hand(bridge, 1, { gameActive: true, captureId: 'replacement-capture' });
  await bridge.ingest(delivery(initial, 1, {
    captureId: 'replacement-capture', runId: 'replacement-run', deliveryId: 'replacement-capture-start',
  }));
  assert.equal(bridge.snapshot(room.id, viewer(1)).selectionPreviews.players.length, 0);
  assert.equal(bridge.snapshot(room.id, { isJudge: true }).selectionPreviews.players.length, 0);
});

test('all actual selection categories reach live judges with and without UUID and expire on connection/capture boundaries', async t => {
  const examples = [
    ['hero_selection', ['TB_BaconShop_HERO_75_SKIN_G', 'BG36_HERO_000', 'BG22_HERO_004', 'BG22_HERO_002_SKIN_E'], 0, 'hero_selection'],
    ['trinket', ['BG30_MagicItem_423', 'BG36_MagicItem_403', 'BG30_MagicItem_426', 'BG32_MagicItem_428'], 6, 'recruit'],
    ['dark_gift_discover', ['BG36_101', 'BG36_332', 'BG26_814'], 6, 'recruit'],
  ];
  for (const [category, ids, gameRound, phase] of examples) for (const gameUuid of [null, 'uuid-one']) {
    let clock = '2026-10-23T08:15:50Z';
    const { bridge, engine, applied } = fixture(t, { now: () => clock, connectionTtlMs: 10000 });
    const room = engine.rooms['formal-room']; room.phase = gameRound ? 'playing' : 'pregame';
    const handContext = { gameUuid: gameUuid ?? undefined, gameActive: true, captureId: 'capture-1' };
    await hand(bridge, 1, handContext);
    const initial = evidence(1, { gameUuid }).map(item => ({ ...item,
      payload: { ...item.payload, gameRound, phase, observedAt: clock } }));
    initial[4].payload.data = { round: gameRound, turn: gameRound * 2, phase };
    const choice = (sequence, kind, extra = {}) => fact(sequence, kind, { category, playerId: 1,
      choiceId: 1, candidates: ids.map(cardId => ({ cardId })), selected: [], ...extra },
      { gameRound, phase, observedAt: clock });
    await bridge.ingest(delivery([...initial, choice(6, 'selection_snapshot')]));
    assert.equal(room.current.formalCompanion, undefined, 'the real room has no duplicate capture UUID field');
    const read = () => bridge.snapshot(room.id, { isJudge: true }).selectionPreviews;
    assert.equal(read().connected, true, `${category}/${!!gameUuid}`);
    assert.equal(read().players[0].candidates.length, ids.length);
    assert.deepEqual(bridge.snapshot(room.id, viewer(2)).selectionPreviews.players, []);
    await bridge.ingest(delivery([choice(7, 'selection_picked', { candidates: [], selected: [{ cardId: ids[1] }] })], 1,
      { deliveryId: 'selection-picked' }));
    assert.equal(read().players[0].selected[0].cardId, ids[1]);
    clock = '2026-10-23T08:16:01Z';
    assert.equal(read().connected, false); assert.deepEqual(read().players, []);
    await hand(bridge, 1, { ...handContext, captureId: 'other-capture' });
    assert.deepEqual(read().players, [], 'a different authenticated capture cannot revive the previous one');
    assert.ok(applied.every(batch => batch.effects.length === 0));
  }
});

test('capture binding and activity heartbeat changes publish once while identical heartbeats only renew presence', async t => {
  let clock = '2026-10-22T14:40:00Z';
  const { bridge, engine, broadcasts } = fixture(t, { now: () => clock });
  await activeOwnHand(bridge, 1); await bridge.ingest(delivery(freshOwnEvidence(1, clock)));
  await activeOwnHand(bridge, 2, { captureId: undefined });
  await bridge.ingest(delivery(freshOwnEvidence(2, clock), 2));
  assert.equal(bridge.connections('formal-room').find(row => row.playerId === 'player-2').connected, true);
  assert.equal(statusRow(bridge, 2).health, undefined);
  let revision = engine.rooms['formal-room'].revision, count = broadcasts.length;
  await activeOwnHand(bridge, 2);
  assert.equal(statusRow(bridge, 2).health, 30, 'the first heartbeat with the assigned capture reveals already-ingested facts');
  assert.equal(engine.rooms['formal-room'].revision, ++revision); assert.equal(broadcasts.length, ++count);
  clock = '2026-10-22T14:40:01Z';
  await activeOwnHand(bridge, 2);
  assert.equal(engine.rooms['formal-room'].revision, revision); assert.equal(broadcasts.length, count);
  for (const [context, health] of [[{ gameActive: false }, undefined], [{ gameActive: true }, 30],
    [{ captureId: 'other-capture' }, undefined], [{ captureId: 'capture-2' }, 30],
    [{ gameSessionId: undefined, gameActive: false, captureId: undefined }, undefined]]) {
    await activeOwnHand(bridge, 2, context);
    assert.equal(statusRow(bridge, 2).health, health);
    assert.equal(engine.rooms['formal-room'].revision, ++revision); assert.equal(broadcasts.length, ++count);
    await activeOwnHand(bridge, 2, context);
    assert.equal(engine.rooms['formal-room'].revision, revision); assert.equal(broadcasts.length, count);
  }
});

test('eight authenticated active owners display their own fresh status without merging scoring sources or the round clock', async t => {
  const clock = '2026-10-22T14:40:00Z';
  const { bridge, applied } = fixture(t, { now: () => clock });
  for (let owner = 1; owner <= 8; owner++) {
    await activeOwnHand(bridge, owner);
    const facts = freshOwnEvidence(owner, clock);
    const own = facts[3].payload.data.players.find(player => player.playerId === owner);
    Object.assign(own, { health: 40 - owner, armor: owner, heroCardId: `HERO_${owner}`, tavernTier: 3 });
    if (owner > 1) facts.push(fact(6, 'player_outcome', { playerId: owner, finalPlacement: owner, eliminated: true },
      { sessionId: `game-${owner}`, gameRound: 12, observedAt: clock }));
    await bridge.ingest(delivery(facts, owner));
  }
  const snapshot = bridge.snapshot('formal-room', viewer(1));
  assert.equal(snapshot.acceptedSources, 1); assert.equal(bridge.projections('formal-room').length, 1);
  assert.equal(snapshot.rosterStatus.gameRound, 2, 'independent owners cannot advance the shared game clock');
  for (let owner = 1; owner <= 8; owner++) {
    assert.equal(statusRow(bridge, owner).health, 40 - owner);
    assert.equal(statusRow(bridge, owner).heroCardId, `HERO_${owner}`);
  }
  assert.ok(applied.every(batch => batch.state.projections.length === 1 && batch.effects.length === 0), 'display-only eliminations never register domain effects');
  assert.equal(snapshot.gameEnded, false); assert.equal(snapshot.missing.length, 7, 'scoring coverage remains unproven');
  assert.equal(JSON.stringify(snapshot).includes('_journal'), false);
  assert.deepEqual(bridge.snapshot('formal-room', { isJudge: true }).rosterStatus, snapshot.rosterStatus);
});

test('owner display requires active matching capture, current round, local identity and a fresh observation', async t => {
  let clock = '2026-10-22T14:40:00Z';
  const { bridge, engine } = fixture(t, { now: () => clock, connectionTtlMs: 10000 });
  await activeOwnHand(bridge, 1); await bridge.ingest(delivery(freshOwnEvidence(1, clock)));
  await activeOwnHand(bridge, 2); await bridge.ingest(delivery(freshOwnEvidence(2, clock, { allNames: true }), 2));
  assert.equal(statusRow(bridge, 2).health, 30);
  assert.equal(statusRow(bridge, 3).health, undefined, 'another full BattleTag in a UUID-less owner source is not a display witness');
  for (const context of [{ gameActive: false }, { gameActive: undefined }, { captureId: 'another-capture' }, { captureId: undefined }]) {
    await activeOwnHand(bridge, 2, context); assert.equal(statusRow(bridge, 2).health, undefined);
  }
  await activeOwnHand(bridge, 2); assert.equal(statusRow(bridge, 2).health, 30);
  clock = '2026-10-22T14:40:11Z';
  assert.equal(statusRow(bridge, 2).health, undefined, 'a disconnected owner expires');
  await activeOwnHand(bridge, 2);
  await bridge.ingest(delivery(freshOwnEvidence(2, '2026-10-22T14:40:00Z', { allNames: true }), 2, { deliveryId: 'fresh-http-old-facts' }));
  assert.equal(statusRow(bridge, 2).health, undefined, 'new delivery/heartbeat cannot freshen replayed facts');
  await bridge.ingest(delivery([fact(6, 'player_changed', { playerId: 2, after: { health: 21 } },
    { sessionId: 'game-2', observedAt: clock })], 2, { deliveryId: 'fresh-own-change' }));
  assert.equal(statusRow(bridge, 2).health, 21);
  engine.rooms['formal-room'].roundNumber++;
  assert.equal(statusRow(bridge, 2).health, undefined);
});

test('interruption, future or missing timestamps, spectator identity and conflicting own parser runs stay unknown', async t => {
  const clock = '2026-10-22T14:40:00Z';
  const { bridge } = fixture(t, { now: () => clock });
  await activeOwnHand(bridge, 1); await bridge.ingest(delivery(freshOwnEvidence(1, clock)));
  for (let owner = 2; owner <= 5; owner++) {
    await activeOwnHand(bridge, owner);
    const facts = freshOwnEvidence(owner, clock);
    if (owner === 2) facts.push(fact(6, 'session_interrupted', {}, { sessionId: `game-${owner}`, observedAt: clock }));
    if (owner === 3) facts[3].payload.observedAt = '2026-10-22T14:40:10Z';
    if (owner === 4) delete facts[3].payload.observedAt;
    if (owner === 5) facts[2].payload.data.isSpectating = true;
    await bridge.ingest(delivery(facts, owner));
    assert.equal(statusRow(bridge, owner).health, undefined, `owner ${owner}`);
  }
  await bridge.ingest(delivery(freshOwnEvidence(2, '2026-10-22T14:39:59Z'), 2,
    { runId: 'replayed-before-gap', deliveryId: 'other-run-before-gap' }));
  assert.equal(statusRow(bridge, 2).health, undefined, 'a second parser cannot revive the same capture before its interruption');
  await bridge.ingest(delivery([fact(7, 'player_changed', { playerId: 2, after: { health: 22 } },
    { sessionId: 'game-2', observedAt: '2026-10-22T14:40:00.001Z' })], 2, { deliveryId: 'resumed-owner' }));
  assert.equal(statusRow(bridge, 2).health, 22);
  const duplicate = freshOwnEvidence(2, '2026-10-22T14:40:00.001Z');
  duplicate[3].payload.data.players[1].health = 24;
  await bridge.ingest(delivery(duplicate, 2, { runId: 'replayed-run-2', deliveryId: 'other-parser-run' }));
  assert.equal(statusRow(bridge, 2).health, undefined, 'a tied observation conflict is not resolved by the later HTTP arrival');
  assert.equal(bridge.projections('formal-room').length, 1);
});

test('unchanged old loadout carries while fresh game activity proves this owner source is live', async t => {
  let clock = '2026-10-22T14:40:00Z';
  const { bridge } = fixture(t, { now: () => clock, connectionTtlMs: 10000 });
  await activeOwnHand(bridge, 1); await bridge.ingest(delivery(freshOwnEvidence(1, clock)));
  await activeOwnHand(bridge, 2);
  const initial = freshOwnEvidence(2, clock);
  Object.assign(initial[3].payload.data.players[1], { heroCardId: 'OLD_UNCHANGED_HERO', heroPowerDbId: 57567, lesserTrinketDbId: 112397 });
  await bridge.ingest(delivery(initial, 2));
  clock = '2026-10-22T14:45:00Z';
  await activeOwnHand(bridge, 2);
  await bridge.ingest(delivery([fact(6, 'round_changed', { round: 3, turn: 5, phase: 'recruit' },
    { sessionId: 'game-2', gameRound: 3, phase: 'recruit', observedAt: clock }),
  fact(7, 'player_changed', { playerId: 2, after: { health: 22 } },
    { sessionId: 'game-2', gameRound: 3, phase: 'recruit', observedAt: clock })], 2, { deliveryId: 'fresh-game-activity' }));
  assert.equal(statusRow(bridge, 2).health, 22); assert.equal(statusRow(bridge, 2).heroCardId, 'OLD_UNCHANGED_HERO');
  assert.equal(statusRow(bridge, 2).heroPowerDbId, 57567); assert.equal(statusRow(bridge, 2).lesserTrinketDbId, 112397);
  clock = '2026-10-22T14:45:11Z'; await activeOwnHand(bridge, 2);
  await bridge.ingest(delivery(initial, 2, { deliveryId: 'old-loadout-replay' }));
  assert.equal(statusRow(bridge, 2).health, undefined, 'heartbeat and old replay cannot refresh game activity');
});

const ownFinalOutcome = (sequence, owner, rank, observedAt) => fact(sequence, 'player_outcome', {
  playerId: owner, placement: rank, finalPlacement: rank, eliminated: rank > 1, placementStatus: 'final',
  evidence: ['stable_outcome_boundary:elimination_rank'],
}, { sessionId: `game-${owner}`, observedAt });

function settledDeathFixture() {
  let sequence = 5;
  const initial = evidence(1, { allNames: true });
  for (const [playerId, rank, gameRound] of [[7, 8, 8], [4, 6, 11], [6, 7, 11]]) initial.push(
    fact(++sequence, 'player_changed', { playerId, before: { playerId, heroEntityId: playerId + 100, health: 30 },
      after: { playerId, heroEntityId: playerId + 100, health: -5 } }, { gameRound }),
    fact(++sequence, 'player_outcome', { playerId, placement: rank, finalPlacement: rank, eliminated: true,
      placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] }, { gameRound }));
  const settlement = { id: 'settlement-12', observationRound: 12, players: [
    { playerId: 4, rank: 7, previousRank: 6, eliminationRound: 11 },
    { playerId: 6, rank: 6, previousRank: 7, eliminationRound: 11 }] };
  const tail = settlement.players.map(p => fact(++sequence, 'player_outcome', { playerId: p.playerId,
    placement: p.rank, finalPlacement: p.rank, eliminated: true, placementStatus: 'final', settlement,
    evidence: ['complete_eight_player_settled_eliminations', 'stable_outcome_boundary:recruit_settlement'] }, { gameRound: 12, phase: 'recruit' }));
  tail.push(fact(++sequence, 'player_snapshot', { boundary: 'elimination_settlement', quality: 'observed',
    players: [1, 2, 3, 7, 4, 6, 8, 5].map((placement, index) => ({ playerId: index + 1, placement,
      health: [4, 6, 7].includes(index + 1) ? -5 : 30, heroEntityId: index + 101 })) }, { gameRound: 12, phase: 'recruit' }));
  return { initial, tail };
}

test('complete same-round settled deaths correct an incremental source identically to one-shot replay without finalizing living players', async t => {
  const { initial, tail } = settledDeathFixture();
  const incremental = fixture(t); await hand(incremental.bridge); await incremental.bridge.ingest(delivery(initial));
  for (const event of tail.slice(0, -1)) {
    await incremental.bridge.ingest(delivery([event], 1, { deliveryId: event.factId }));
    assert.equal(incremental.applied.at(-1).effects.length, 0, 'partial settlement cannot revise a rank or request review');
  }
  await incremental.bridge.ingest(delivery([tail.at(-1)], 1, { deliveryId: 'settled-snapshot' }));
  const group = incremental.applied.at(-1).effects.find(e => e.type === 'settled_eliminations');
  assert.deepEqual(group.placements, [{ playerId: 'player-4', rank: 7, previousRank: 6, gameRound: 11 },
    { playerId: 'player-6', rank: 6, previousRank: 7, gameRound: 11 }]);
  assert.equal(incremental.bridge.snapshot('formal-room', viewer(1)).reviewRequired, false);
  assert.equal(incremental.bridge.snapshot('formal-room', viewer(1)).gameEnded, false);
  const oneShot = fixture(t); await hand(oneShot.bridge); await oneShot.bridge.ingest(delivery([...initial, ...tail]));
  const latest = bridge => Object.values(bridge.projections('formal-room')[0].participants).map(p => [p.gamePlayerId, p.finalPlacement]);
  assert.deepEqual(latest(incremental.bridge), latest(oneShot.bridge));
  assert.deepEqual(latest(oneShot.bridge).filter(([, rank]) => rank != null), [[4, 7], [6, 6], [7, 8]]);
  await incremental.bridge.ingest(delivery(tail, 1, { deliveryId: 'settled-retry' }));
  assert.deepEqual(incremental.applied.at(-1).effects, []);
});

test('incomplete, duplicate, foreign-session and different-death-round settlement groups cannot revise automatic ranks', async t => {
  for (const mode of ['incomplete', 'duplicate', 'foreign', 'death_round', 'gap']) {
    const { bridge, applied } = fixture(t), { initial, tail } = settledDeathFixture();
    await hand(bridge); await bridge.ingest(delivery(initial));
    if (mode === 'incomplete') tail.pop();
    if (mode === 'duplicate') tail.at(-1).payload.data.players[0].placement = 2;
    if (mode === 'foreign') tail[0].payload.sessionId = 'foreign-game';
    if (mode === 'death_round') tail[0].payload.data.settlement.players[0].eliminationRound = 10;
    if (mode === 'gap') initial.push(fact(100, 'coverage_gap', {}, { gameRound: 11 }));
    if (mode === 'foreign') { await assert.rejects(bridge.ingest(delivery(tail, 1, { deliveryId: mode }))); continue; }
    if (mode === 'gap') await bridge.ingest(delivery([initial.at(-1)], 1, { deliveryId: 'gap' }));
    await bridge.ingest(delivery(tail, 1, { deliveryId: `${mode}-tail` }));
    assert.equal(applied.at(-1).effects.some(e => e.type === 'settled_eliminations'), false, mode);
  }
});

test('own final health and rank survive inactive heartbeats, expiry and restart, but never a changed capture or formal round', async t => {
  let clock = '2026-10-22T14:40:00Z';
  const { bridge, engine, db, applied } = fixture(t, { now: () => clock, connectionTtlMs: 10000 });
  await activeOwnHand(bridge, 1); await bridge.ingest(delivery(freshOwnEvidence(1, clock)));
  await activeOwnHand(bridge, 2); await bridge.ingest(delivery(freshOwnEvidence(2, clock), 2));
  await bridge.ingest(delivery([
    fact(6, 'player_changed', { playerId: 2, after: { health: -2, armor: 0 } }, { sessionId: 'game-2', observedAt: clock }),
    ownFinalOutcome(7, 2, 4, clock),
    fact(8, 'game_ended', { players: [{ playerId: 2, health: -3, armor: 0 }] },
      { sessionId: 'game-2', phase: 'complete', observedAt: clock }),
  ], 2, { deliveryId: 'own-final' }));
  await activeOwnHand(bridge, 2, { gameActive: false });
  assert.equal(statusRow(bridge, 2).health, -3); assert.equal(statusRow(bridge, 2).gameRank, 4);
  clock = '2026-10-22T15:40:00Z'; bridge.acknowledgeConnectionExpiry('formal-room');
  const restored = createFormalCompanion({ engine, db, now: () => clock, transaction: async (_id, operation, committed, options = {}) => {
    const result = operation(); options.persistExtra?.(result); committed?.(result); return result;
  } });
  assert.equal(statusRow(restored, 2).health, -3); assert.equal(statusRow(restored, 2).gameRank, 4);
  assert.equal(statusRow(restored, 2).eliminated, true);
  assert.equal(restored.connections('formal-room').find(row => row.playerId === 'player-2').connected, false);
  await restored.handshake(account(2), { gameActive: false });
  assert.equal(statusRow(restored, 2).gameRank, 4, 'an idle discovery cannot erase the saved formal final');
  assert.ok(applied.every(batch => batch.state.projections.length === 1 && batch.effects.length === 0));
  await activeOwnHand(restored, 2, { gameActive: false, captureId: 'replacement-capture' });
  assert.equal(statusRow(restored, 2).health, undefined, 'another selected capture cannot borrow the previous capture final');
  await activeOwnHand(restored, 2, { gameActive: false });
  assert.equal(statusRow(restored, 2).gameRank, 4);
  engine.rooms['formal-room'].roundNumber++;
  assert.equal(statusRow(restored, 2).health, undefined); assert.equal(statusRow(restored, 2).gameRank, null);
});

test('reliable own outcome freezes the elimination round and survives a later disconnect without inventing a global ending', async t => {
  let clock = '2026-10-22T14:40:00Z';
  const { bridge } = fixture(t, { now: () => clock, connectionTtlMs: 10000 });
  await activeOwnHand(bridge, 1); await bridge.ingest(delivery(freshOwnEvidence(1, clock)));
  await activeOwnHand(bridge, 2); await bridge.ingest(delivery(freshOwnEvidence(2, clock), 2));
  await bridge.ingest(delivery([
    fact(6, 'player_changed', { playerId: 2, after: { health: -1, armor: 0 } }, { sessionId: 'game-2', observedAt: clock }),
    ownFinalOutcome(7, 2, 5, clock),
    fact(8, 'player_snapshot', { boundary: 'round_end', players: [{ playerId: 2, health: -2, armor: 0 }] },
      { sessionId: 'game-2', observedAt: '2026-10-22T14:40:00.050Z' }),
    fact(9, 'session_interrupted', {}, { sessionId: 'game-2', observedAt: '2026-10-22T14:40:00.100Z' }),
    fact(10, 'player_changed', { playerId: 2, after: { armor: 99 } },
      { sessionId: 'game-2', observedAt: '2026-10-22T14:40:00.150Z' }),
    fact(11, 'round_changed', { round: 3, turn: 5, phase: 'recruit' },
      { sessionId: 'game-2', gameRound: 3, phase: 'recruit', observedAt: '2026-10-22T14:40:00.200Z' }),
    fact(12, 'player_changed', { playerId: 2, after: { armor: 99 } },
      { sessionId: 'game-2', gameRound: 3, phase: 'recruit', observedAt: '2026-10-22T14:40:00.200Z' }),
  ], 2, { deliveryId: 'own-outcome-disconnect' }));
  const replay = freshOwnEvidence(2, clock);
  replay.push(fact(6, 'player_changed', { playerId: 2, after: { health: -1, armor: 0 } }, { sessionId: 'game-2', observedAt: clock }),
    ownFinalOutcome(7, 2, 5, clock),
    fact(8, 'player_snapshot', { boundary: 'round_end', players: [{ playerId: 2, health: -2, armor: 0 }] },
      { sessionId: 'game-2', observedAt: '2026-10-22T14:40:00.050Z' }),
    fact(9, 'player_changed', { playerId: 2, after: { armor: 88 } },
      { sessionId: 'game-2', observedAt: '2026-10-22T14:40:00.150Z' }));
  await bridge.ingest(delivery(replay, 2, { runId: 'terminal-replay-run', deliveryId: 'terminal-replay' }));
  await activeOwnHand(bridge, 2, { gameActive: false }); clock = '2026-10-22T16:40:00Z';
  assert.equal(statusRow(bridge, 2).health, -2, 'same-combat final snapshot before the gap remains visible');
  assert.equal(statusRow(bridge, 2).armor, 0, 'same-round changes after the first interruption cannot overwrite a frozen final in any parser run');
  assert.equal(statusRow(bridge, 2).gameRank, 5); assert.equal(statusRow(bridge, 2).eliminated, true);
  const snapshot = bridge.snapshot('formal-room', viewer(1));
  assert.equal(snapshot.gameEnded, false); assert.equal(snapshot.rosterStatus.gameRound, 2);
  assert.equal(snapshot.missing.length, 7); assert.equal(snapshot.acceptedSources, 1);
  const judgePreview = bridge.snapshot('formal-room', { isJudge: true }).selectionPreviews;
  assert.equal(judgePreview.connected, false, 'retained terminal status cannot masquerade as a live selection connection');
  assert.deepEqual(judgePreview.players, []);
});

test('local game end retains only observed final information while provisional, spectating and contradictory finals remain unavailable', async t => {
  let clock = '2026-10-22T14:40:00Z';
  const { bridge } = fixture(t, { now: () => clock, connectionTtlMs: 10000 });
  await activeOwnHand(bridge, 1); await bridge.ingest(delivery(freshOwnEvidence(1, clock)));
  for (const owner of [2, 3, 4, 5]) {
    await activeOwnHand(bridge, owner);
    const facts = freshOwnEvidence(owner, clock);
    if (owner === 2) facts.push(fact(6, 'game_ended', { players: [{ playerId: 2, health: 12, armor: 0 }] },
      { sessionId: 'game-2', phase: 'complete', observedAt: clock }));
    if (owner === 3) facts.push(fact(6, 'player_outcome', { playerId: 3, placement: 6, eliminated: true, placementStatus: 'observed_leaderboard' },
      { sessionId: 'game-3', observedAt: clock }));
    if (owner === 4) { facts[2].payload.data.isSpectating = true; facts.push(ownFinalOutcome(6, 4, 6, clock)); }
    if (owner === 5) facts.push(ownFinalOutcome(6, 5, 6, clock));
    await bridge.ingest(delivery(facts, owner));
    await activeOwnHand(bridge, owner, { gameActive: false });
  }
  const conflicting = freshOwnEvidence(5, clock); conflicting.push(ownFinalOutcome(6, 5, 7, clock));
  await bridge.ingest(delivery(conflicting, 5, { runId: 'conflicting-final-run', deliveryId: 'conflicting-final' }));
  clock = '2026-10-22T16:40:00Z';
  assert.equal(statusRow(bridge, 2).health, 12); assert.equal(statusRow(bridge, 2).eliminated, false, 'local end alone cannot invent an elimination');
  for (const owner of [3, 4, 5]) assert.equal(statusRow(bridge, owner).health, undefined, `owner ${owner}`);
  assert.equal(bridge.snapshot('formal-room', viewer(1)).gameEnded, false);
});

test('delivery retries, reordered JSON keys and repeated facts apply effects once', async t => {
  const { bridge, applied, db } = fixture(t);
  await hand(bridge);
  const body = delivery(evidence());
  const receipt = await bridge.ingest(body);
  const count = applied.length;
  assert.deepEqual(await bridge.ingest(Object.fromEntries(Object.entries(body).reverse())), receipt);
  assert.equal(applied.length, count);
  await assert.rejects(bridge.ingest({ ...body, facts: [] }), { code: 'formal_delivery_key_conflict' });
  await bridge.ingest({ ...body, deliveryId: 'same-facts-new-delivery' });
  assert.equal(applied.at(-1).effects.length, 0);
  assert.equal(bridge.projections('formal-room')[0]._journal.length, 5);
  assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_deliveries').get().n, 2);
});

test('changed fact IDs, sequence collisions, foreign sessions and raw logs are rejected atomically', async t => {
  const { bridge } = fixture(t);
  await hand(bridge); await bridge.ingest(delivery(evidence()));
  const mutate = structuredClone(evidence()[0]); mutate.payload.data.gameUuid = 'uuid-one'; mutate.status = 'changed';
  await assert.rejects(bridge.ingest(delivery([mutate], 1, { deliveryId: 'changed' })), { code: 'formal_fact_key_conflict' });
  const collision = structuredClone(evidence()[0]); collision.factId = 'different-fact';
  await assert.rejects(bridge.ingest(delivery([collision], 1, { deliveryId: 'collision' })), { code: 'formal_fact_key_conflict' });
  await assert.rejects(bridge.ingest(delivery([fact(8, 'round_changed', {}, { sessionId: 'foreign' })], 1,
    { deliveryId: 'foreign', gameSessionId: 'game-1' })), { code: 'foreign_formal_session' });
  await assert.rejects(bridge.ingest(delivery([fact(8, 'round_changed', { rawLog: 'sensitive log' })], 1,
    { deliveryId: 'raw' })), { code: 'invalid_formal_fact' });
  assert.equal(bridge.projections('formal-room')[0]._journal.length, 5);
});

test('positive semantic skill facts are retained for formal animal automation', async t => {
  const { bridge } = fixture(t);
  await hand(bridge);
  await bridge.ingest(delivery([...evidence(), fact(6, 'tavern_upgraded', { playerId: 1, from: 2, to: 3 })]));
  assert.equal(bridge.projections('formal-room')[0]._journal.at(-1).kind, 'tavern_upgraded');
});

test('local elimination, disconnect, spectator exit and local game end never imply the whole game ended', async t => {
  const { bridge, applied } = fixture(t);
  await hand(bridge);
  const facts = [...evidence(1, { allNames: true }),
    fact(6, 'player_changed', { playerId: 1, after: { health: 0 } }),
    fact(7, 'player_outcome', { playerId: 1, placement: 8, finalPlacement: 8, eliminated: true,
      placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] }),
    fact(8, 'game_ended', {}, { phase: 'complete' })];
  await bridge.ingest(delivery(facts));
  assert.equal(applied.at(-1).effects.some(effect => effect.type === 'elimination' && effect.playerId === 'player-1'), true);
  assert.equal(bridge.snapshot('formal-room', viewer(1)).gameEnded, false);
  await bridge.ingest(delivery([fact(9, 'session_interrupted', { reason: 'closed' }), fact(10, 'spectator_ended')], 1,
    { deliveryId: 'local-exit' }));
  assert.equal(bridge.snapshot('formal-room', viewer(1)).gameEnded, false);
});

function terminalFacts() {
  const prior = evidence(1, { allNames: true });
  let seq = 5;
  for (let id = 2; id <= 8; id++) prior.push(fact(++seq, 'player_changed', { playerId: id,
    after: { health: 0, placement: id } }, { gameRound: id + 1 }));
  const terminal = [];
  for (let id = 1; id <= 8; id++) terminal.push(fact(++seq, 'player_outcome', { playerId: id,
    placement: id, finalPlacement: id, eliminated: id !== 1, placementStatus: 'final',
    evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'] }, { gameRound: 10 }));
  terminal.push(fact(++seq, 'player_snapshot', { boundary: 'game_end', players: Array.from({ length: 8 }, (_, i) => ({
    playerId: i + 1, name: account(i + 1).name, health: i ? 0 : 10, placement: i + 1 })) }, { gameRound: 10 }),
  fact(++seq, 'game_ended', {}, { gameRound: 10, phase: 'complete' }));
  return { prior, terminal };
}

test('only an eight-player complete terminal proof registers the global ending', async t => {
  const { bridge, applied } = fixture(t);
  await hand(bridge);
  const { prior, terminal } = terminalFacts();
  await bridge.ingest(delivery([...prior, ...terminal.slice(0, -1)]));
  assert.equal(bridge.snapshot('formal-room', viewer(1)).gameEnded, false);
  await bridge.ingest(delivery([terminal.at(-1)], 1, { deliveryId: 'terminal-end' }));
  assert.equal(bridge.snapshot('formal-room', viewer(1)).gameEnded, true);
  const ranks = applied.at(-1).effects.find(effect => effect.type === 'terminal_rankings');
  assert.deepEqual(ranks.placements.map(item => item.playerId), Array.from({ length: 8 }, (_, i) => `player-${i + 1}`));
  await bridge.ingest(delivery(terminal, 1, { deliveryId: 'terminal-retry' }));
  assert.equal(applied.at(-1).effects.length, 0);
});

test('evidence contradictions from a second collector request review instead of overwriting the first record', async t => {
  const { bridge, applied } = fixture(t);
  await hand(bridge, 1); await hand(bridge, 2);
  const death = (sessionId, rank) => [fact(6, 'player_changed', { playerId: 3, after: { health: 0 } }, { sessionId }),
    fact(7, 'player_outcome', { playerId: 3, placement: rank, finalPlacement: rank, eliminated: true,
      placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] }, { sessionId })];
  await bridge.ingest(delivery([...evidence(1, { allNames: true }), ...death('game-1', 8)]));
  assert.equal(applied.at(-1).effects.find(effect => effect.type === 'elimination').rank, 8);
  await bridge.ingest(delivery([...evidence(2, { allNames: true }), ...death('game-2', 7)], 2));
  assert.equal(applied.at(-1).effects.some(effect => effect.type === 'review_required'), true);
  assert.equal(bridge.snapshot('formal-room', viewer(1)).reviewRequired, true);
});

test('review digests include every semantic alternative and ignore duplicate proof or unrelated journal changes', async t => {
  const capture = async (bridge, owner, rank) => {
    await hand(bridge, owner);
    const sessionId = `game-${owner}`;
    return bridge.ingest(delivery([...evidence(owner, { allNames: true }),
      fact(6, 'player_changed', { playerId: 3, after: { health: 0 } }, { sessionId }),
      fact(7, 'player_outcome', { playerId: 3, placement: rank, finalPlacement: rank, eliminated: true,
        placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] }, { sessionId })], owner));
  };
  const { bridge, applied, db } = fixture(t);
  await capture(bridge, 1, 8);
  await capture(bridge, 2, 7);
  const first = applied.at(-1).effects.find(effect => effect.type === 'review_required');
  assert.match(first.digest, /^[a-f0-9]{64}$/);
  const key = first.key;
  const currentReview = () => bridge.snapshot('formal-room', { isJudge: true }).review.find(item => item.key === key);
  assert.equal(currentReview().digest, first.digest);

  await capture(bridge, 3, 7);
  assert.deepEqual(applied.at(-1).effects, []);
  await bridge.ingest(delivery([fact(8, 'tavern_upgraded', { playerId: 1, from: 2, to: 3 })], 1,
    { deliveryId: 'unrelated-journal' }));
  assert.deepEqual(applied.at(-1).effects, []);
  assert.equal(currentReview().digest, first.digest);

  await capture(bridge, 4, 6);
  const next = applied.at(-1).effects.find(effect => effect.type === 'review_required');
  assert.equal(next.key, first.key);
  assert.notEqual(next.digest, first.digest);
  assert.equal(currentReview().digest, next.digest);
  assert.equal(JSON.parse(db.prepare('SELECT state FROM formal_companion_states').get().state).review[key].digest, next.digest);
  await capture(bridge, 5, 6);
  assert.deepEqual(applied.at(-1).effects, []);

  const reversed = fixture(t);
  await capture(reversed.bridge, 1, 7);
  await capture(reversed.bridge, 2, 6);
  await capture(reversed.bridge, 3, 8);
  assert.equal(reversed.applied.at(-1).effects.find(effect => effect.type === 'review_required').digest, next.digest);
});

test('transaction failures leave no receipt or parser state and the same delivery can retry', async t => {
  const { bridge, applied, db, setReject } = fixture(t);
  await hand(bridge); setReject(true);
  await assert.rejects(bridge.ingest(delivery(evidence())), /retryable persistence failure/);
  assert.equal(bridge.projections('formal-room').length, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_deliveries').get().n, 0);
  setReject(false); await bridge.ingest(delivery(evidence()));
  assert.equal(applied.length, 1); assert.equal(bridge.projections('formal-room').length, 1);
});

test('a pinned old game cannot discover or mutate the next website round', async t => {
  const { bridge, engine, applied } = fixture(t);
  await hand(bridge); await bridge.ingest(delivery(evidence()));
  engine.rooms['formal-room'].roundNumber = 2;
  const before = engine.rooms['formal-room'].revision, count = applied.length;
  assert.equal((await hand(bridge)).reason, 'saved_game_closed');
  const late = await bridge.ingest(delivery([fact(6, 'round_changed', { round: 3, phase: 'recruit', turn: 5 },
    { gameRound: 3, phase: 'recruit' })], 1, { deliveryId: 'delayed-old' }));
  assert.equal(late.ignored, true); assert.equal(applied.length, count);
  assert.equal(engine.rooms['formal-room'].revision, before);
  assert.equal(bridge.projections('formal-room').length, 0);
  assert.equal((await hand(bridge, 1, { gameSessionId: 'next-game', gameUuid: 'next-uuid' })).status, 'ready');
});

test('reconcile uses current declarations and existing private evidence without a new delivery', async t => {
  const { bridge, engine, db } = fixture(t);
  await hand(bridge); await bridge.ingest(delivery(evidence()));
  engine.rooms['formal-room'].current.skills.push({ id: 'fresh-declaration', roleId: 9, playerId: 'player-1' });
  const receiptCount = db.prepare('SELECT count(*) AS n FROM formal_companion_deliveries').get().n;
  let received;
  bridge.reconcile('formal-room', input => { received = input; return 'reconciled'; });
  assert.equal(received.state.projections.length, 1);
  assert.equal(received.state.projections[0]._journal.length, 5);
  assert.deepEqual(received.effects, []);
  assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_deliveries').get().n, receiptCount);
  assert.throws(() => bridge.reconcile('formal-room', async () => {}), /must be synchronous/);
});

test('a source budget failure rejects the full new batch and preserves all acknowledged evidence', async t => {
  const { bridge, db } = fixture(t, { maxFactsPerSource: 6 });
  await hand(bridge); await bridge.ingest(delivery(evidence()));
  await assert.rejects(bridge.ingest(delivery([fact(6, 'tavern_upgraded', { playerId: 1 }),
    fact(7, 'tavern_upgraded', { playerId: 1 })], 1, { deliveryId: 'over-budget' })), { code: 'formal_fact_budget_exceeded' });
  assert.equal(bridge.projections('formal-room')[0]._journal.length, 5);
  assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_deliveries').get().n, 1);
  await bridge.ingest(delivery([fact(6, 'tavern_upgraded', { playerId: 1 })], 1, { deliveryId: 'within-budget' }));
  assert.equal(bridge.projections('formal-room')[0]._journal.length, 6);
  await bridge.ingest(delivery(evidence(), 1, { deliveryId: 'duplicates-at-budget' }));
  assert.equal(bridge.projections('formal-room')[0]._journal.length, 6);
});

test('a fresh adapter recovers pins, semantic evidence and receipts from the same durable database', async t => {
  const { bridge, engine, db } = fixture(t);
  await hand(bridge); const receipt = await bridge.ingest(delivery(evidence()));
  const restored = createFormalCompanion({ engine, db, transaction: async (_id, operation, committed, options = {}) => {
    const result = operation(); options.persistExtra?.(result); committed?.(result); return result;
  } });
  assert.equal((await hand(restored)).status, 'ready');
  assert.equal(restored.projections('formal-room')[0]._journal.length, 5);
  assert.deepEqual(await restored.ingest(delivery(evidence())), receipt);
  assert.equal(restored.snapshot('formal-room', viewer(1)).ownCapture, 'verified');
});

test('domain persistence joins the parser and receipt transaction and rolls back on a failed commit', async t => {
  let domainDb, reject = true;
  const { bridge, db } = fixture(t, { applyEffects: () => ({ persistExtra() {
    domainDb.prepare('INSERT INTO domain_keys(id) VALUES(?)').run('domain-key');
    if (reject) throw new Error('domain commit failed');
  } }) });
  domainDb = db; db.exec('CREATE TABLE domain_keys(id TEXT PRIMARY KEY)');
  await hand(bridge);
  await assert.rejects(bridge.ingest(delivery(evidence())), /domain commit failed/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM domain_keys').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_deliveries').get().n, 0);
  assert.equal(bridge.projections('formal-room').length, 0);
  reject = false; await bridge.ingest(delivery(evidence()));
  assert.equal(db.prepare('SELECT count(*) AS n FROM domain_keys').get().n, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM formal_companion_deliveries').get().n, 1);
});

test('a complete terminal leaderboard corrects earlier same-round elimination ranks as a single group', async t => {
  const { bridge, applied } = fixture(t);
  await hand(bridge);
  const { prior, terminal } = terminalFacts();
  // Two players die in the same round; their initially stable ordering can be
  // superseded only by the later complete terminal leaderboard.
  prior.find(fact => fact.kind === 'player_changed' && fact.payload.data.playerId === 3).payload.gameRound = 3;
  let sequence = prior.at(-1).payload.sequence;
  prior.push(fact(++sequence, 'player_outcome', { playerId: 2, finalPlacement: 3, placement: 3,
    eliminated: true, placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] }, { gameRound: 3 }),
  fact(++sequence, 'player_outcome', { playerId: 3, finalPlacement: 2, placement: 2,
    eliminated: true, placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] }, { gameRound: 3 }));
  terminal.forEach(fact => { fact.payload.sequence += 2; fact.factId += '-terminal'; });
  await bridge.ingest(delivery(prior));
  assert.equal(applied.at(-1).effects.find(effect => effect.type === 'elimination' && effect.playerId === 'player-2').rank, 3);
  await bridge.ingest(delivery(terminal, 1, { deliveryId: 'corrected-terminal' }));
  assert.equal(applied.at(-1).effects.some(effect => effect.type === 'review_required'), false);
  assert.equal(applied.at(-1).effects.find(effect => effect.type === 'terminal_rankings').placements[1].playerId, 'player-2');
  assert.equal(bridge.snapshot('formal-room', viewer(1)).reviewRequired, false);
  assert.equal(bridge.snapshot('formal-room', viewer(1)).gameEnded, true);
});
