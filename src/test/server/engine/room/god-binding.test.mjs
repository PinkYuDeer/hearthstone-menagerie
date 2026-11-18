import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { room, sessions, at } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

// The first game's God host is derived from the physical round-eight recruit
// board, not copied from the old rosterStatus display cache. Manual judge
// binding always wins and stays locked; later games still bind by total score.
const scope = { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null };
const boardFor = (ids, dead = 3) => ids.map((playerId, index) => ({ playerId, place: index + 1,
  health: index < ids.length - dead ? 20 : 0 }));
function setup({ roundNumber = 1, manual = null, order = null, withUse = false } = {}) {
  const input = setStored(setStored(room(), 'game', roundNumber), 'god', { id: 'god', name: 'God' });
  stored(input).draft.godAnimalKey = 'cat';
  if (manual) stored(input).decisions.godBinding = manual;
  if (withUse) { stored(input).declarations.uses.push(submittedUse({ id: 'god-use', playerId: null, ownerId: 'god', actorType: 'god', animalKey: 'cat', kind: 'use', payload: { gameRound: 8, effectiveRound: 9 } }));
    stored(input).decisions.declarationReviews.push({ id: 'god-use', status: 'approved', reviewAuthority: 'human' }); }
  const ids = stored(input).players.map(player => player.id), players = order ? [...ids].sort((left, right) => order(left) - order(right)) : ids;
  if (roundNumber === 1) stored(input).facts.entries.push({ id: 'board-eight', kind: 'board.recruitStart', key: { gameRound: 8 },
    value: { players: boardFor(players) }, status: 'accepted', authority: 'human', version: 1, scope,
    createdAt: at, history: [] });
  let sequence = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, { now: () => at,
    id: () => `god-event-${++sequence}`, derive: (set, value) => deriveScores(set, value) });
  const act = (type, payload = {}) => engine.action('room', 'judge',
    { type, revision: engine.roomRevision('room'), ...payload });
  return { engine, ids, act, raw: () => engine.getPrivateRoom('room') };
}
const notifyGenerations = raw => Object.values(stored(raw).receipts.obligations ?? {})
  .filter(record => record.history.some(row => row.kind === 'defined' && row.definition?.useId === 'god-use'
    && row.definition?.kind === 'notify')).map(record => record.generation);

test('a complete round-eight board auto-binds the last place and the bound player receives the God notice', () => {
  const f = setup({ withUse: true }), raw = f.raw();
  assert.equal(stored(raw).binding.boundPlayerId, 'H');
  assert.equal(stored(raw).live.ruleProjection.god.bindingSource, 'companion-board');
  assert.equal(stored(raw).live.ruleProjection.god.boundAtGameRound, 8);
  assert.deepEqual(stored(raw).live.ruleProjection.god.alivePlayerIds, f.ids.slice(0, 5));
  assert.deepEqual(stored(raw).live.ruleProjection.god.pendingEvidence, []);
  // The page names the bound player to the judge only.
  assert.equal(f.engine.getRoomPage('room', 'judge').display.symbiosis.boundPlayerId, 'H');
  const publicView = f.engine.getRoomPage('room', 'player-H');
  assert.ok(stored(raw).live.notices.some(notice => notice.requestId === 'god-use' && notice.targetIds.includes('H')));
  assert.equal(JSON.stringify(publicView).includes('pendingEvidence'), false);
});

test('an incomplete board binds nobody and derives the pending first-game host evidence', () => {
  const f = setup({ order: () => 0 }), raw0 = f.raw();
  // Remove the only board record: the physical fact is then unknown, never a
  // silent fallback to the room's previous public projection.
  const saved = f.engine.serialize();
  stored(saved.rooms.room).facts.entries = []; f.engine.restore(saved);
  const raw = f.raw();
  assert.equal(stored(raw).binding.boundPlayerId ?? null, null);
  assert.equal(stored(raw).live.ruleProjection.god.bindingSource, null);
  const pending = stored(raw).live.ruleProjection.god.pendingEvidence;
  assert.equal(pending.length, 1);
  assert.equal(pending[0].label, '首局共生对象');
  assert.equal(pending[0].state, 'unknown');
  assert.equal(stored(raw0).live.ruleProjection.god.pendingEvidence.length, 0);
});

test('a recorded manual binding wins over the board and stays locked', () => {
  const f = setup({ manual: { playerId: 'B', gameRound: 8, alivePlayerIds: ['A', 'B', 'C'] } });
  assert.equal(stored(f.raw()).binding.boundPlayerId, 'B');
  assert.equal(stored(f.raw()).live.ruleProjection.god.bindingSource, null);
  assert.throws(() => f.act('bind_god', { gameRound: 8, playerId: 'A', alivePlayerIds: ['A'] }), { status: 409 });
});

test('a corrected round-eight board moves the automatic binding and re-opens notifications in a new generation', () => {
  const f = setup({ withUse: true });
  assert.equal(stored(f.raw()).binding.boundPlayerId, 'H');
  assert.deepEqual(notifyGenerations(f.raw()), [1, 1, 1, 1, 1, 1, 1, 1]);
  const fact = stored(f.raw()).facts.entries.find(row => row.kind === 'board.recruitStart');
  f.act('revise_rule_fact', { factId: fact.id, version: fact.version, key: fact.key,
    value: { players: boardFor([...f.ids].reverse()) }, note: '第8回合榜更正确认', operationId: 'operation_god_board_0002' });
  const raw = f.raw();
  assert.equal(stored(raw).binding.boundPlayerId, 'A');
  assert.deepEqual(notifyGenerations(raw), [2, 2, 2, 2, 2, 2, 2, 2]);
  assert.ok(Object.values(stored(raw).live.obligations).filter(row => row.useId === 'god-use' && row.kind === 'notify')
    .every(row => row.state === 'open'));
  assert.equal(f.engine.getRoomPage('room', 'judge').display.symbiosis.boundPlayerId, 'A');
});

test('a later game binds by total score and never by the first game board', () => {
  const f = setup({ roundNumber: 2 });
  const before = stored(f.raw()).binding.boundPlayerId;
  assert.equal(stored(f.raw()).live.ruleProjection.god.bindingSource, 'total-score');
  assert.equal(stored(f.raw()).live.ruleProjection.god.boundAtGameRound, 1);
  // A first-game round-eight board appears late in the archive; total score wins.
  const saved = f.engine.serialize();
  stored(saved.rooms.room).facts.entries.push({ id: 'late-board', kind: 'board.recruitStart', key: { gameRound: 8 },
    value: { players: [...f.ids].reverse().map((playerId, index) => ({ playerId, place: index + 1, health: 20 })) },
    status: 'accepted', authority: 'human', version: 1, scope: { ...scope, roomRound: 2 }, createdAt: at, history: [] });
  f.engine.restore(saved);
  assert.equal(stored(f.raw()).binding.boundPlayerId, before);
  assert.equal(stored(f.raw()).live.ruleProjection.god.bindingSource, 'total-score');
  assert.deepEqual(stored(f.raw()).live.ruleProjection.god.pendingEvidence, []);
});
