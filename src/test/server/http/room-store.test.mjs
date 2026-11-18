import { stored as storedView } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { accountStats } from '#server/accounts/account-stats.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { temporaryRoot } from '#server/paths.mjs';
import { room as physicalRoom, sessions as physicalSessions } from '#test/server/engine/room/support/fixture.mjs';
import { loadState, openRoomStore, persistRoomTransition, persistFullState, createRoomTransactions } from '#server/http/room-store.mjs';

async function sqliteFixture(t, engine) {
  const root = join(temporaryRoot, 'tmp', 'beta-room-store');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  const dataFile = join(directory, 'rooms.json');
  await writeFile(dataFile, JSON.stringify(engine.checkpoint()));
  const sqliteFile = join(directory, 'rooms.sqlite');
  const store = openRoomStore(sqliteFile, await loadState(dataFile));
  const reader = new DatabaseSync(sqliteFile, { readOnly: true });
  let closed = false;
  const close = () => {
    if (closed) return;
    reader.close();
    store.db.close();
    closed = true;
  };
  t.after(async () => {
    close();
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  const row = id => reader.prepare('SELECT state FROM rooms WHERE id = ?').get(id)?.state;
  const session = token => reader.prepare('SELECT state FROM sessions WHERE token = ?').get(token)?.state;
  return { store, reader, sqliteFile, close, row, session, ...createRoomTransactions({ engine, store }) };
}

async function fixture(t, state = {}) {
  let ids = 0, codes = 0;
  const engine = new RoomEngine(state, {
    id: () => `store-event-${++ids}`, joinCodeRandomInt: max => codes++ % max,
    now: () => '2026-11-11T12:00:00.000Z',
  });
  const judge = engine.createSession({ role: 'judge', name: 'StoreJudge#1001' });
  const first = engine.createRoom(judge.token, { title: 'First stored room' });
  const second = engine.createRoom(judge.token, { title: 'Second stored room' });
  const player = engine.createSession({ role: 'player', name: 'StorePlayer#1002' });
  engine.action(first.id, player.token, { type: 'join', seat: 1, revision: first.revision });
  const act = (id, type, fields = {}, actor = judge) => engine.action(id, actor.token,
    { type, ...fields, revision: engine.roomRevision(id) });
  return { engine, judge, player, first, second, act, ...await sqliteFixture(t, engine) };
}

test('active room persistence shares one input-only boundary across import, incremental and full writes; restart restores every view', async t => {
  const input = physicalRoom({ cat: true });
  const f = await fixture(t, { rooms: { [input.id]: input }, sessions: physicalSessions() });
  const inputOnly = path => {
    const saved = JSON.parse(f.row(input.id));
    assert.deepEqual(Object.keys(saved.current), ['records'], path);
    assert.equal(Object.hasOwn(saved, 'totals'), false, path);
    assert.equal(Object.hasOwn(saved, 'winnerIds'), false, path);
    assert.deepEqual(storedView(saved).records, storedView(f.engine.storedRoom(input.id)).records, path);
    return saved;
  };
  inputOnly('initial import');
  await f.transaction(input.id, () => f.engine.action(input.id, 'judge',
    { type: 'rank', playerId: 'A', rank: 1, revision: f.engine.roomRevision(input.id) }));
  inputOnly('incremental commit');
  persistFullState(f.store, f.engine.checkpoint());
  const saved = inputOnly('full write');
  const views = engine => ({ private: engine.getPrivateRoom(input.id), judge: engine.getRoomPage(input.id, 'judge'),
    player: engine.getRoomPage(input.id, 'player-A'), public: engine.getRoomPage(input.id) });
  const before = views(f.engine), storedBefore = f.row(input.id);
  assert.equal(storedView(before.private).live.rankings[0], 'A');
  assert.ok(storedView(before.private).live.notices.length > 0);
  f.store.db.exec(`CREATE TRIGGER reject_projection_only_update BEFORE UPDATE ON rooms
    BEGIN SELECT RAISE(ABORT, 'restoring projections rewrote room inputs'); END`);
  f.close();
  const reopened = openRoomStore(f.sqliteFile, {});
  try {
    assert.deepEqual(reopened.state.rooms[input.id], saved);
    const rebuilt = new RoomEngine(reopened.state, { now: () => '2026-11-11T12:00:00.000Z' });
    assert.deepEqual(views(rebuilt), before);
    persistRoomTransition(reopened, null, reopened.state, rebuilt.checkpoint());
    assert.equal(reopened.db.prepare('SELECT state FROM rooms WHERE id = ?').get(input.id).state, storedBefore);
  } finally { reopened.db.close(); }
});

test('finished SQLite restart reconstructs all views from frozen results without derivation or rewriting rows', async t => {
  const at = '2026-11-11T12:00:00.000Z';
  let sequence = 0;
  const engine = new RoomEngine({}, { now: () => at, id: () => `finished-store-${++sequence}`,
    randomInt: max => max - 1, joinCodeRandomInt: max => max - 1,
    allowedAnimalKeys: ['mouse', 'deer', 'weasel', 'cat', 'rabbit', 'fox', 'peacock', 'viper',
      'owl', 'goshawk', 'spider', 'flamingo', 'monkey', 'elephant', 'turtle'] });
  const judge = engine.createSession({ role: 'judge', name: 'FinishedJudge#1001' });
  const { id } = engine.createRoom(judge.token, { title: 'Frozen stored room', plannedRounds: 1 });
  const view = () => storedView(engine.getPrivateRoom(id));
  const act = (type, fields = {}, actor = judge) => engine.action(id, actor.token,
    { type, revision: engine.roomRevision(id), ...fields });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ role: 'player', name: `FinishedPlayer${index + 1}#1001` }));
  for (const [index, player] of players.entries()) act('join', { seat: index + 1 }, player);
  act('draw'); act('advance'); act('choose_god_role', { animalKey: 'monkey' });
  act('start_game', { skipPregamePlayerIds: view().live.preparation.waitingIds });
  const playerIds = view().players.map(player => player.id);
  act('bind_god', { gameRound: 8, rankings: playerIds });
  for (const [index, playerId] of playerIds.entries()) act('rank', { rank: index + 1, playerId });
  for (const playerId of playerIds.slice(1)) act('set_elimination_round', { playerId, gameRound: 20 });
  act('record_rule_fact', { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 20 },
    operationId: 'finished-store-terminal' });
  act('finish_game');
  if (view().phase === 'postgame') act('prepare_settlement', { skipPostgamePlayerIds: view().live.postgamePreparation.waitingIds });
  act('adjust', { playerId: playerIds[0], value: 2, note: 'Frozen manual adjustment' });
  act('report_achievement', { playerId: playerIds[0], coinCap: 18 });
  assert.equal(view().phase, 'settlement');
  const expected = view().live;
  const f = await sqliteFixture(t, engine);
  await f.transaction(id, () => act('confirm_settlement', { operationId: 'finished-store-confirm' }));
  const views = server => ({ private: server.getPrivateRoom(id), judge: server.getRoomPage(id, judge.token),
    player: server.getRoomPage(id, players[0].token), observer: server.getRoomPage(id) });
  const before = views(engine), storedBefore = f.row(id), stored = JSON.parse(storedBefore);
  assert.equal(storedView(stored).phase, 'finished');
  assert.deepEqual(Object.keys(stored.current), ['records']);
  assert.equal(Object.hasOwn(stored, 'totals'), false);
  assert.equal(Object.hasOwn(stored, 'winnerIds'), false);
  assert.deepEqual(storedView(stored).records, storedView(before.private).records);
  const archive = JSON.stringify(storedView(engine.storedRoom(id)).games), games = storedView(stored).games;
  assert.equal(JSON.stringify(games), archive);
  assert.deepEqual(games[0].results, expected.skillResults);
  assert.deepEqual(games[0].godResult, expected.godResult);
  assert.deepEqual(games[0].skillTrace, expected.skillTrace);
  const stats = accountStats(engine, players[0].name);
  assert.equal(stats.summary.rounds, 1);
  assert.equal(stats.summary.totalScore, expected.skillResults.find(row => row.playerId === playerIds[0]).finalScore);
  f.store.db.exec(`CREATE TRIGGER reject_finished_rewrite BEFORE UPDATE ON rooms
    BEGIN SELECT RAISE(ABORT, 'finished restore rewrote a room'); END`);
  f.close();
  const reopened = openRoomStore(f.sqliteFile, {});
  try {
    let derives = 0;
    const rebuilt = new RoomEngine(reopened.state, { derive() { derives++; assert.fail('finished restore must not derive'); },
      id() { assert.fail('finished restore must not allocate a record ID'); } });
    assert.deepEqual(views(rebuilt), before);
    assert.equal(derives, 0);
    assert.deepEqual(accountStats(rebuilt, players[0].name), stats);
    assert.equal(JSON.stringify(storedView(rebuilt.storedRoom(id)).games), archive);
    persistRoomTransition(reopened, id, reopened.state, rebuilt.checkpoint());
    assert.equal(reopened.db.prepare('SELECT state FROM rooms WHERE id = ?').get(id).state, storedBefore);
  } finally { reopened.db.close(); }
});

test('SQLite operation receipts survive a failed save and replay after reopening without applying the command again', async t => {
  const f = await fixture(t), id = f.first.id;
  const payload = (title, operationId) => ({ type: 'rename_room', title, operationId, revision: f.engine.roomRevision(id) });
  const applied = payload('First committed rename', 'store-rename-applied-01');
  const title = () => storedView(f.engine.storedRoom(id)).title;
  const first = await f.transaction(id, () => f.engine.action(id, f.judge.token, applied));
  assert.equal(title(), applied.title);
  assert.equal(first.revision, applied.revision + 1);
  // Move the room on, so a replayed answer is visibly the current room and not the original response.
  await f.transaction(id, () => f.act(id, 'rename_room', { title: 'Current committed rename' }));
  const before = f.engine.roomState(id), storedBefore = f.row(id);
  const operations = room => storedView(room).receipts.commandOperations;
  const [receipt, ...extras] = operations(JSON.parse(storedBefore));
  assert.deepEqual(extras, []);
  assert.deepEqual(receipt, { id: applied.operationId, digest: receipt.digest });
  assert.match(receipt.digest, /^[a-f0-9]{64}$/);
  const failed = payload('Retried after rollback', 'store-rename-failed-01'), error = new Error('operation save failed');
  await assert.rejects(f.transaction(id, () => f.engine.action(id, f.judge.token, failed), () => assert.fail('failed save published'), {
    persistExtra() { throw error; },
  }), caught => caught === error);
  assert.deepEqual(f.engine.roomState(id), before, 'failed save must not leave its credentials or command effects in RAM');
  assert.equal(f.row(id), storedBefore, 'failed save must not replace the committed SQL receipt');
  const current = { id, revision: f.engine.roomRevision(id) };
  assert.notEqual(title(), applied.title);
  assert.notEqual(current.revision, first.revision);
  assert.deepEqual(await f.transaction(id, () => f.engine.action(id, f.judge.token, applied)), current);
  assert.equal(f.row(id), storedBefore);
  f.close();
  const reopened = openRoomStore(f.sqliteFile, {});
  try {
    let derives = 0;
    const engine = new RoomEngine(reopened.state, { now: () => '2026-11-11T12:00:00.000Z',
      derive(set, room) { derives++; return deriveScores(set, room); } });
    const { transaction } = createRoomTransactions({ engine, store: reopened });
    const row = () => reopened.db.prepare('SELECT state FROM rooms WHERE id = ?').get(id).state;
    const transact = action => transaction(id, () => engine.action(id, f.judge.token, action));
    const baseline = derives, revision = engine.roomRevision(id);
    assert.deepEqual(await transact(applied), { id, revision: engine.roomRevision(id) });
    await assert.rejects(transact({ ...applied, revision, title: 'Conflicting reuse' }), { status: 409 });
    assert.equal(derives, baseline);
    assert.equal(engine.roomRevision(id), revision);
    assert.equal(row(), storedBefore);
    const retried = await transact(failed);
    assert.equal(storedView(engine.storedRoom(id)).title, failed.title);
    assert.equal(retried.revision, revision + 1);
    assert.equal(derives, baseline + 1);
    assert.deepEqual(operations(JSON.parse(row())).map(entry => entry.id), [applied.operationId, failed.operationId]);
  } finally { reopened.db.close(); }
});

// These checks cover SQLite/queue orchestration, not the engine's own command rollback.
test('session-only commits create/delete sessions without rewriting rooms; failed extra restores sessions and the queue continues', async t => {
  const f = await fixture(t);
  const before = [f.row(f.first.id), f.row(f.second.id)];
  f.store.db.exec(`CREATE TRIGGER reject_room_update BEFORE UPDATE ON rooms
    BEGIN SELECT RAISE(ABORT, 'session-only touched a room'); END;
    CREATE TRIGGER reject_room_delete BEFORE DELETE ON rooms
    BEGIN SELECT RAISE(ABORT, 'session-only deleted a room'); END`);
  const created = await f.transaction(null,
    () => f.engine.createSession({ role: 'player', name: 'SessionOnly#2001' }), () => {}, { scope: 'sessions' });
  assert.equal(JSON.parse(f.session(created.token)).name, 'SessionOnly#2001');
  await f.transaction(null, () => f.engine.deleteSession(created.token), () => {}, { scope: 'sessions' });
  assert.equal(f.session(created.token), undefined);
  const error = new Error('session-only extra failed');
  let failedToken;
  await assert.rejects(f.transaction(null, () => {
    const result = f.engine.createSession({ role: 'player', name: 'SessionFailure#2002' });
    failedToken = result.token;
    return result;
  }, () => assert.fail('Failed transaction cannot publish'), {
    scope: 'sessions', persistExtra() { throw error; },
  }), thrown => thrown === error);
  assert.equal(f.engine.findSession(failedToken), null);
  assert.equal(f.session(failedToken), undefined);
  const next = await f.transaction(null,
    () => f.engine.createSession({ role: 'player', name: 'SessionNext#2003' }), () => {}, { scope: 'sessions' });
  assert.equal(JSON.parse(f.session(next.token)).name, 'SessionNext#2003');
  assert.deepEqual([f.row(f.first.id), f.row(f.second.id)], before);
});

test('trackSessions persists the renamed player session with its one room and leaves another room row unchanged', async t => {
  const f = await fixture(t);
  const otherBefore = f.row(f.second.id);
  await f.transaction(f.first.id,
    () => f.act(f.first.id, 'rename', { playerId: storedView(f.engine.storedRoom(f.first.id)).players[0].id, name: 'RenamedPlayer#2004' }),
    () => {}, { trackSessions: true });
  assert.equal(storedView(JSON.parse(f.row(f.first.id))).players[0].name, 'RenamedPlayer#2004');
  assert.equal(JSON.parse(f.session(f.player.token)).name, 'RenamedPlayer#2004');
  assert.equal(f.row(f.second.id), otherBefore);
  assert.equal(f.engine.findSession(f.player.token).name, 'RenamedPlayer#2004');

  const beforeFailure = f.engine.serialize();
  const storedBeforeFailure = [f.row(f.first.id), f.session(f.player.token)];
  f.store.db.exec(`CREATE TRIGGER reject_tracked_session BEFORE UPDATE ON sessions
    BEGIN SELECT RAISE(ABORT, 'tracked session save failed'); END`);
  const rename = () => f.act(f.first.id, 'rename', {
    playerId: storedView(f.engine.storedRoom(f.first.id)).players[0].id, name: 'RetriedPlayer#2005',
  });
  await assert.rejects(f.transaction(f.first.id, rename,
    () => assert.fail('Failed room/session commit cannot publish'), { trackSessions: true }),
  { message: /tracked session save failed/ });
  assert.deepEqual(f.engine.serialize(), beforeFailure, 'both the room and its session roll back in memory');
  assert.deepEqual([f.row(f.first.id), f.session(f.player.token)], storedBeforeFailure,
    'the session write failure also rolls back the preceding room write');
  assert.equal(f.row(f.second.id), otherBefore);
  f.store.db.exec('DROP TRIGGER reject_tracked_session');
  await f.transaction(f.first.id, rename, () => {}, { trackSessions: true });
  assert.equal(storedView(JSON.parse(f.row(f.first.id))).players[0].name, 'RetriedPlayer#2005');
  assert.equal(JSON.parse(f.session(f.player.token)).name, 'RetriedPlayer#2005');
  assert.equal(f.engine.findSession(f.player.token).name, 'RetriedPlayer#2005');
  assert.equal(f.row(f.second.id), otherBefore);
});

test('persistExtra shares the room/session SQLite transaction; its failure restores global memory and its callback runs only after commit', async t => {
  const f = await fixture(t);
  f.store.db.exec('CREATE TABLE acceptance_extras (value TEXT NOT NULL)');
  const before = f.engine.checkpoint(), visibleBefore = f.engine.getRoomPage(f.first.id, f.judge.token);
  const rowsBefore = [f.row(f.first.id), f.row(f.second.id), f.session(f.judge.token)];
  const error = new Error('persistExtra original error');
  let published = 0;
  const rename = () => f.engine.updateSessionIdentity(f.judge.token, { name: 'RenamedJudge#3001' });
  const extra = fail => result => {
    assert.equal(result.session.name, 'RenamedJudge#3001');
    const written = JSON.parse(f.store.db.prepare('SELECT state FROM sessions WHERE token = ?').get(f.judge.token).state);
    assert.equal(written.name, 'RenamedJudge#3001');
    assert.equal(JSON.parse(f.session(f.judge.token)).name, 'StoreJudge#1001', 'the other connection sees no uncommitted session');
    f.store.db.prepare('INSERT INTO acceptance_extras(value) VALUES(?)').run('same transaction');
    if (fail) throw error;
  };
  await assert.rejects(f.transaction(null, rename, () => { published++; }, { persistExtra: extra(true) }), thrown => thrown === error);
  assert.deepEqual(f.engine.checkpoint(), before, 'global rollback restores the complete RAM projection');
  assert.deepEqual(f.engine.getRoomPage(f.first.id, f.judge.token), visibleBefore);
  assert.deepEqual([f.row(f.first.id), f.row(f.second.id), f.session(f.judge.token)], rowsBefore);
  assert.equal(f.reader.prepare('SELECT COUNT(*) AS count FROM acceptance_extras').get().count, 0);
  assert.equal(published, 0);
  const result = await f.transaction(null, rename, value => {
    published++;
    assert.equal(value.session.name, JSON.parse(f.session(f.judge.token)).name);
    assert.equal(f.reader.prepare('SELECT COUNT(*) AS count FROM acceptance_extras').get().count, 1);
  }, { persistExtra: extra(false) });
  assert.equal(result.session.name, 'RenamedJudge#3001');
  for (const id of [f.first.id, f.second.id]) assert.equal(storedView(JSON.parse(f.row(id))).creator.name, 'RenamedJudge#3001');
  assert.equal(published, 1);
});

test('overlapping lock sets wait for every predecessor while an independent key runs; rejection releases the original queue tail', async t => {
  const f = await fixture(t);
  const firstGate = Promise.withResolvers(), secondGate = Promise.withResolvers();
  const firstStarted = Promise.withResolvers(), secondStarted = Promise.withResolvers();
  const order = [], error = new Error('first lock failed');
  const first = f.queueMutation(async () => {
    order.push('a-start'); firstStarted.resolve();
    await firstGate.promise;
    order.push('a-fail'); throw error;
  }, ['a', 'a']);
  const rejected = assert.rejects(first, thrown => thrown === error);
  const second = f.queueMutation(async () => {
    order.push('b-start'); secondStarted.resolve();
    await secondGate.promise;
    order.push('b-end');
  }, 'b');
  const joined = f.queueMutation(() => {
    order.push('ab');
    return f.act(f.first.id, 'rename_room', { title: 'Joined lock operation' });
  }, ['a', 'b']);
  const following = f.queueMutation(() => { order.push('a-next'); }, 'a');
  await Promise.all([firstStarted.promise, secondStarted.promise]);
  const sharedTail = f.mutationQueues.get('b');
  assert.ok(sharedTail, 'the caller can await the same live pending map at shutdown');
  await f.queueMutation(() => { order.push('c'); }, 'c');
  assert.deepEqual(order, ['a-start', 'b-start', 'c']);
  firstGate.resolve();
  await rejected;
  assert.equal(f.mutationQueues.get('b'), sharedTail, 'older cleanup cannot remove a newer overlapping tail');
  assert.equal(order.includes('ab'), false);
  secondGate.resolve();
  await Promise.all([second, joined, following]);
  assert.deepEqual(order, ['a-start', 'b-start', 'c', 'a-fail', 'b-end', 'ab', 'a-next']);
  assert.equal(storedView(f.engine.storedRoom(f.first.id)).title, 'Joined lock operation');
  assert.equal(f.mutationQueues.size, 0);
});

test('the instance NO_MUTATION skips persistence and callbacks, and the function overload still persists a new room', async t => {
  const f = await fixture(t);
  const before = f.engine.serialize();
  let callbacks = 0;
  const result = await f.transaction(f.first.id, () => f.NO_MUTATION, () => { callbacks++; }, {
    persistExtra() { callbacks++; },
  });
  assert.equal(result, null);
  assert.equal(callbacks, 0);
  assert.deepEqual(f.engine.serialize(), before);
  let committed = null;
  const created = await f.transaction(
    () => f.engine.createRoom(f.judge.token, { title: 'Function overload room' }), value => { committed = value.id; });
  assert.equal(committed, created.id);
  assert.equal(storedView(JSON.parse(f.row(created.id))).title, 'Function overload room');
  // Full-state persistence is the existing startup path; it writes public-command-created state only.
  await f.transaction(null, () => f.engine.deleteSession(f.player.token), () => {}, { scope: 'sessions' });
  persistFullState(f.store, f.engine.serialize());
  assert.equal(f.session(f.player.token), undefined);
  assert.equal(storedView(JSON.parse(f.row(created.id))).id, created.id);
});

async function conflictFixture(t) {
  const f = await fixture(t), input = physicalRoom(), state = f.engine.serialize();
  f.engine.restore({ ...state, rooms: { ...state.rooms, [input.id]: input },
    sessions: { ...state.sessions, ...physicalSessions() } });
  persistFullState(f.store, f.engine.serialize());
  const action = (type, payload = {}) => f.engine.action(input.id, 'judge',
    { type, revision: f.engine.roomRevision(input.id), ...payload });
  const transact = (type, payload = {}, options = {}) => f.transaction(input.id, () => action(type, payload), () => {}, options);
  for (const [index, playerId] of ['A', 'B', 'C'].entries()) await transact('rank', { rank: index + 1, playerId });
  await transact('record_rule_fact', { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 30 },
    operationId: 'store-terminal-rule-fact' });
  await transact('set_elimination_round', { playerId: 'B', gameRound: 12 });
  return { ...f, action, transact, physicalId: input.id };
}

test('physical conflict logging follows committed facts, deduplicates unchanged values, and logs recurrence after correction', async t => {
  const f = await conflictFixture(t), logs = [];
  t.mock.method(console, 'error', (...args) => {
    const stored = storedView(JSON.parse(f.row(f.physicalId)));
    const committed = storedView(f.engine.storedRoom(f.physicalId));
    assert.equal(stored.revision, committed.revision, 'log sees the committed revision');
    assert.deepEqual(stored.facts, committed.facts, 'log sees the committed raw facts');
    logs.push([args[0], JSON.parse(args[1])]);
  });
  await f.transact('set_elimination_round', { playerId: 'C', gameRound: 20 });
  assert.equal(logs.length, 1);
  const [tag, entry] = logs[0];
  assert.equal(tag, '[room.physical_conflict]');
  assert.equal(entry.roomId, f.physicalId);
  assert.equal(entry.roomRound, 1);
  assert.equal(entry.code, 'elimination_order_disagrees');
  assert.deepEqual(entry.registrations.map(row => [row.kind, row.key.playerId, row.value, row.source]), [
    ['placement.final', 'B', 2, 'human'], ['eliminationRound', 'B', 12, 'human'],
    ['placement.final', 'C', 3, 'human'], ['eliminationRound', 'C', 20, 'human'],
  ]);
  await f.transact('record_rule_fact', { kind: 'eliminationRound', key: { playerId: 'C' }, value: { gameRound: 20 },
    operationId: 'store-manual-death-same-value' });
  assert.equal(logs.length, 1, 'source identity changes without a new contradiction do not repeat the error');
  const fact = storedView(f.engine.storedRoom(f.physicalId)).facts.entries.find(row => row.kind === 'eliminationRound');
  const revise = gameRound => f.transact('revise_rule_fact', { factId: fact.id,
    version: storedView(f.engine.storedRoom(f.physicalId)).facts.entries.find(row => row.id === fact.id).version,
    key: fact.key, value: { gameRound }, note: '核对实际淘汰回合', operationId: 'store-death-revision-' + gameRound });
  await revise(12);
  assert.equal(logs.length, 1);
  await revise(20);
  assert.equal(logs.length, 2);
  const source = logs[1][1].registrations.find(row => row.kind === 'eliminationRound' && row.key.playerId === 'C');
  assert.equal(source.source, 'human');
  assert.deepEqual(source.refs[0].identity, { factId: fact.id, version: 3 });
});

test('failed room persistence emits no physical conflict error; the successful retry emits it once', async t => {
  const f = await conflictFixture(t), logs = [];
  t.mock.method(console, 'error', (tag, entry) => logs.push([tag, JSON.parse(entry)]));
  const before = f.engine.roomState(f.physicalId), storedBefore = f.row(f.physicalId);
  const failure = new Error('conflict persistence failed');
  await assert.rejects(f.transact('set_elimination_round', { playerId: 'C', gameRound: 20 },
    { persistExtra() { throw failure; } }), error => error === failure);
  assert.equal(logs.length, 0);
  assert.deepEqual(f.engine.roomState(f.physicalId), before);
  assert.equal(f.row(f.physicalId), storedBefore);
  await f.transact('set_elimination_round', { playerId: 'C', gameRound: 20 });
  assert.equal(logs.length, 1);
  assert.equal(logs[0][1].registrations.length, 4);
});


test('physical conflict error retains the measured companion source alongside manual registration sources', async t => {
  const f = await conflictFixture(t), logs = [];
  t.mock.method(console, 'error', (tag, entry) => logs.push([tag, JSON.parse(entry)]));
  const current = storedView(f.engine.storedRoom(f.physicalId));
  await f.transaction(f.physicalId, () => f.engine.reconcileRules(f.physicalId, createRuleSnapshot({
    context: { roomId: current.id, roomRound: current.game, revision: current.revision,
      gameUuid: 'physical-conflict-measured-game', players: current.players }, sources: [],
  })));
  await f.transaction(f.physicalId, () => f.engine.applyCompanionAction(f.physicalId,
    { type: 'set_elimination_round', playerId: 'C', gameRound: 20 }));
  assert.equal(logs.length, 1);
  assert.equal(logs[0][1].gameUuid, 'physical-conflict-measured-game');
  const registrations = logs[0][1].registrations;
  assert.equal(registrations.find(row => row.kind === 'eliminationRound' && row.key.playerId === 'B').source, 'human');
  const measured = registrations.find(row => row.kind === 'eliminationRound' && row.key.playerId === 'C');
  assert.equal(measured.source, 'automatic');
  assert.ok(measured.refs.length + measured.evidenceRefs.length > 0);
});
