import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createIngestRuntime } from '#server/http/ingest-runtime.mjs';
import { createRoomTransactions, persistFullState } from '#server/http/room-store.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { lobby } from '#test/server/support/room.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

const at = '2026-11-11T12:00:00.000Z';
const service = { async get() { return null; } };

function fixture(t) {
  const scenario = lobby();
  scenario.act('draw');
  scenario.act('advance');
  scenario.act('choose_god_role', { animalKey: 'bear' });
  scenario.start();
  const engine = scenario.engine, roomId = scenario.roomId;
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT NOT NULL); CREATE TABLE sessions(token TEXT PRIMARY KEY,state TEXT NOT NULL)');
  persistFullState({ db }, engine.serialize());
  t.after(() => db.close());
  const unit = createRoomTransactions({ engine, store: { db } });
  const published = [];
  let catalogRevision = 1;
  const registry = { prepare: async () => {}, capture: () => build => ({ build, revision: catalogRevision, payloadSha256: 'x' }) };
  const options = { engine, transaction: unit.transaction, NO_MUTATION: unit.NO_MUTATION, isStopping: () => false,
    catalogRefreshMs: 0, admissionGapMs: 0, cardCatalogRegistry: registry, cardCatalogService: service, publish: room => published.push(room) };
  return { engine, roomId, db, options, published, bumpCatalog() { catalogRevision++; } };
}

/** The snapshot the capture module sealed: one source's first recruit board with a game build. */
function sealedSnapshot(f) {
  const room = stored(f.engine.storedRoom(f.roomId)), sourceId = 'runtime-source';
  const reducer = createSourceReducer({ captureId: sourceId, verify: true,
    sourceContext: { gameUuid: 'runtime-game', gameType: 'friendly', localRole: 'player',
      localPlayerId: 1, perspectiveOwner: 1, intervalId: 'runtime-interval' } });
  reducer.applyBatch([{ seq: 1, kind: 'player_snapshot', gameRound: 1, phase: 'recruit', visibility: 'public',
    observedAt: at, evidence: { eventId: 'runtime-board-event' },
    payload: { boundary: 'round_start', quality: 'observed_partial', players: room.players.map((_player, index) =>
      ({ playerId: index + 1, placement: index + 1, health: 30, armor: index })) } },
  { seq: 2, kind: 'game_build_observed', gameRound: 1, phase: 'recruit', visibility: 'public', observedAt: at,
    evidence: { eventId: 'runtime-build-event' }, payload: { build: '253932' } }]);
  return createRuleSnapshot({ context: { roomId: room.id, roomRound: room.game,
    gameUuid: 'runtime-game', revision: room.revision, attemptId: room.observations.attempt?.id ?? null,
    players: room.players.map((player, index) => ({ ...player, accountId: `runtime-account-${index}` })),
    bindings: { [sourceId]: Object.fromEntries(room.players.map((player, index) => [index + 1, player.id])) } },
  sources: [{ sourceId, accountId: 'runtime-account-0', summary: structuredClone(reducer.getSummary()) }] });
}

const board = f => createRoomFacts(f.engine.storedRoom(f.roomId)).get('board.recruitStart', { gameRound: 1 });
const admitted = f => { const { observations } = stored(f.engine.storedRoom(f.roomId));
  return { digest: observations.watermarks?.digest ?? null, admissions: observations.admissions.length }; };
const savedRevision = f => stored(JSON.parse(f.db.prepare('SELECT state FROM rooms WHERE id=?').get(f.roomId).state)).revision;

test('封印经房间事务进入并推送，重复通知不改房间；进程在采集已提交、网站未接纳时中断，重启后事实与不中断时相同', async t => {
  const direct = fixture(t), snapshot = sealedSnapshot(direct);
  const runtime = createIngestRuntime({ ...direct.options, ingest: { refresh() {}, latestSnapshot: () => snapshot } });
  runtime.schedule(direct.roomId);
  await runtime.settle();
  assert.deepEqual(admitted(direct), { digest: snapshot.digest, admissions: 1 });
  assert.equal(direct.published.length, 1);
  assert.equal(savedRevision(direct), stored(direct.engine.storedRoom(direct.roomId)).revision);
  const revision = savedRevision(direct);
  runtime.schedule(direct.roomId);
  await runtime.settle();
  assert.equal(savedRevision(direct), revision);
  assert.equal(direct.published.length, 1);

  const interrupted = fixture(t), again = sealedSnapshot(interrupted);
  assert.equal(again.digest, snapshot.digest);
  // The capture store holds the seal; the website never admitted it before the process died.
  assert.deepEqual(admitted(interrupted), { digest: null, admissions: 0 });
  const restarted = createIngestRuntime({ ...interrupted.options, ingest: { refresh() {}, latestSnapshot: () => again } });
  restarted.start();
  await restarted.settle();
  assert.deepEqual(admitted(interrupted), admitted(direct));
  assert.deepEqual(board(interrupted), board(direct));
});

test('卡表发布后重新评估依赖它的房间一次；卡表与封印都没变时不碰房间', async t => {
  const f = fixture(t), snapshot = sealedSnapshot(f);
  let transactions = 0;
  const runtime = createIngestRuntime({ ...f.options, ingest: { refresh() {}, latestSnapshot: () => snapshot },
    transaction: (...args) => { transactions++; return f.options.transaction(...args); } });
  runtime.schedule(f.roomId);
  await runtime.settle();
  assert.equal(transactions, 1);
  await runtime.refreshCatalogs();
  assert.equal(transactions, 1);
  f.bumpCatalog();
  await runtime.refreshCatalogs();
  assert.equal(transactions, 2);
  await runtime.refreshCatalogs();
  assert.equal(transactions, 2);
});

test('没有采集模块时不接纳任何证据', async t => {
  const f = fixture(t);
  const runtime = createIngestRuntime(f.options);
  runtime.start();
  await runtime.settle();
  assert.equal(runtime.loadRuleEvidence(f.roomId), null);
  assert.equal(f.published.length, 0);
});
