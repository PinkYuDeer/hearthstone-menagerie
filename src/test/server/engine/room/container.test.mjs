import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { runContainer } from '#server/engine/room/command.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { room } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

function setup() {
  let ids = 0, codes = 0, calls = 0;
  const engine = new RoomEngine({}, { id: () => `container-event-${++ids}`, joinCodeRandomInt: max => codes++ % max,
    derive: (set, input) => { calls++; return deriveScores(set, input); } });
  const judge = engine.createSession({ role: 'judge', name: 'ContainerJudge#1' });
  return { engine, judge, calls: () => calls };
}

test('lobby command lifecycle: zero through eight players keeps real derive calls and incomplete settlement blocked', () => {
  const f = setup(), created = f.engine.createRoom(f.judge.token, { title: 'Container lobby' });
  assert.equal(f.calls(), 1);
  for (let seat = 1; seat <= 8; seat++) {
    const session = f.engine.createSession({ role: 'player', name: `ContainerPlayer${seat}#1` });
    const before = f.calls();
    f.engine.action(created.id, session.token, { type: 'join', seat, revision: seat - 1 });
    assert.equal(f.calls() - before, 1);
    const raw = f.engine.getPrivateRoom(created.id);
    assert.equal(stored(raw).players.length, seat);
    assert.equal(stored(raw).live.ruleProjection.settlementState, 'blocked');
    if (seat < 8) {
      assert.equal(stored(raw).live.preparation.ready, false);
      assert.equal(stored(raw).live.postgamePreparation.ready, false);
    }
  }
});

test('incomplete lobby guard preserves malformed-identity, score-table and declaration rejection', () => {
  const input = room({ phase: 'lobby' });
  setStored(input, 'players', []); stored(input).draft.picks = {};
  assert.equal(deriveScores(productionRuleSet(), input).settlement.state, 'blocked');
  const badIdentity = structuredClone(input); setStored(badIdentity, 'players', [{ id: 'same' }, { id: 'same' }]);
  assert.throws(() => deriveScores(productionRuleSet(), badIdentity), /unique identities/);
  const badScores = structuredClone(input); setStored(badScores, 'baseScores', [1]);
  assert.throws(() => deriveScores(productionRuleSet(), badScores), /eight finite scores/);
  const prematureChoice = structuredClone(input); stored(prematureChoice).draft.picks = { A: 'cat' };
  assert.throws(() => deriveScores(productionRuleSet(), prematureChoice), /cannot contain animal choices/);
  const nonLobby = structuredClone(input); setStored(nonLobby, 'phase', 'playing');
  assert.throws(() => deriveScores(productionRuleSet(), nonLobby), /unique identities/);
});

test('container transaction render failure rolls back every room and session after all derivations', () => {
  const f = setup();
  const first = f.engine.createRoom(f.judge.token, { title: 'First atomic room' });
  const second = f.engine.createRoom(f.judge.token, { title: 'Second atomic room' });
  const before = f.engine.serialize(), previousCalls = f.calls();
  const error = new Error('container result failed');
  const operation = { write(state) {
    return { sessions: { [f.judge.token]: { ...state.sessions[f.judge.token], name: 'ChangedJudge#2' } },
      roomPatches: { [first.id]: { patch: { 'meta.title': 'Changed first' } }, [second.id]: { patch: { 'meta.title': 'Changed second' } } },
      result() { throw error; } };
  } };
  assert.throws(() => runContainer(f.engine, operation), thrown => thrown === error);
  assert.equal(f.calls() - previousCalls, 2);
  assert.deepEqual(f.engine.serialize(), before);
});

test('container definitions cannot smuggle root projections or archived edits through record patches', () => {
  const f = setup(), first = f.engine.createRoom(f.judge.token, { title: 'Protected room' });
  const before = f.engine.serialize();
  for (const path of ['totals', 'games', 'current.rankings']) {
    assert.throws(() => runContainer(f.engine, { write() {
      return { roomPatches: { [first.id]: { patch: { [path]: [] } } } };
    } }), /Not a registered record path/);
    assert.deepEqual(f.engine.serialize(), before);
  }
});

test('frozen read interfaces expose no-copy room/session views without blocking later commands', () => {
  const f = setup(), created = f.engine.createRoom(f.judge.token, { title: 'Read view room' });
  const snapshot = f.engine.checkpoint();
  assert.deepEqual(f.engine.roomIds(), [created.id]);
  assert.equal(JSON.stringify(f.engine.roomState(created.id)), JSON.stringify(snapshot.rooms[created.id]));
  assert.equal(f.engine.roomState('missing'), null);
  const derives = f.calls();
  assert.equal(f.engine.roomRevision(created.id), created.revision);
  assert.throws(() => f.engine.roomRevision('missing'), { status: 404 });
  assert.equal(f.calls(), derives);
  assert.equal(f.engine.findSession('missing'), null);
  assert.ok(Object.isFrozen(f.engine.roomState(created.id)));
  assert.ok(Object.isFrozen(stored(f.engine.roomState(created.id)).live));
  assert.ok(Object.isFrozen(f.engine.roomStates()));
  assert.ok(Object.isFrozen(f.engine.roomStates()[created.id]));
  assert.ok(Object.isFrozen(f.engine.sessionStates()));
  assert.ok(Object.isFrozen(f.engine.findSession(f.judge.token)));
  assert.throws(() => { setStored(f.engine.roomState(created.id), 'title', 'mutated'); }, TypeError);
  assert.throws(() => { f.engine.findSession(f.judge.token).name = 'mutated'; }, TypeError);
  // Read views are frozen in place, but command writes still operate on their own copies.
  const player = f.engine.createSession({ role: 'player', name: 'ReaderPlayer#1' });
  f.engine.action(created.id, player.token, { type: 'join', seat: 1, revision: 0 });
  assert.equal(stored(f.engine.roomState(created.id)).players.length, 1);
  assert.deepEqual(f.engine.sessionStates()[player.token].role, 'player');
});

test('deleteSession container removes only the named session and is idempotent', () => {
  const f = setup(), created = f.engine.createRoom(f.judge.token, { title: 'Session delete room' });
  const player = f.engine.createSession({ role: 'player', name: 'DeletePlayer#1' });
  assert.deepEqual(f.engine.deleteSession(player.token), { deleted: true });
  assert.equal(f.engine.findSession(player.token), null);
  assert.equal(stored(f.engine.roomState(created.id)).players.length, 0);
  assert.deepEqual(f.engine.deleteSession(player.token), { deleted: false });
  assert.throws(() => f.engine.deleteSession(''), { message: /请提供要删除的会话/ });
});

test('engine rollback restores a failed room commit and invalidates its replay cache', () => {
  const f = setup(), created = f.engine.createRoom(f.judge.token, { title: 'Rollback room' });
  const before = f.engine.roomState(created.id), beforeJson = JSON.stringify(before);
  const player = f.engine.createSession({ role: 'player', name: 'RollbackPlayer#1' });
  const payload = { type: 'join', seat: 1, revision: 0, operationId: 'rollback-join-0001' };
  f.engine.action(created.id, player.token, payload);
  assert.equal(stored(f.engine.roomState(created.id)).players.length, 1);
  f.engine.rollbackRoom(created.id, before);
  assert.equal(JSON.stringify(f.engine.roomState(created.id)), beforeJson);
  // The failed operation's cached result is gone, so a retry applies again.
  f.engine.action(created.id, player.token, payload);
  assert.equal(stored(f.engine.roomState(created.id)).players.length, 1);
});

test('engine rollback can remove a room and restore session state', () => {
  const f = setup(), created = f.engine.createRoom(f.judge.token, { title: 'Rollback delete' });
  const player = f.engine.createSession({ role: 'player', name: 'RollbackSession#1' });
  const sessions = f.engine.sessionStates();
  f.engine.deleteSession(player.token);
  assert.equal(f.engine.findSession(player.token), null);
  f.engine.rollbackSessions(sessions);
  assert.equal(f.engine.findSession(player.token).role, 'player');
  f.engine.rollbackRoom(created.id, null);
  assert.deepEqual(f.engine.roomIds(), []);
  assert.equal(f.engine.roomState(created.id), null);
});

test('roomStates map freeze does not block the next command write', () => {
  const f = setup(), created = f.engine.createRoom(f.judge.token, { title: 'Frozen map write' });
  const player = f.engine.createSession({ role: 'player', name: 'FrozenMapPlayer#1' });
  f.engine.roomStates();
  f.engine.action(created.id, player.token, { type: 'join', seat: 1, revision: 0 });
  assert.equal(stored(f.engine.roomState(created.id)).players.length, 1);
});
