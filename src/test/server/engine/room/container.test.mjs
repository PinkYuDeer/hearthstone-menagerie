import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { runContainer } from '#server/engine/room/command.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { room } from '#test/server/engine/room/support/fixture.mjs';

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
    assert.equal(raw.players.length, seat);
    assert.equal(raw.current.ruleProjection.settlementState, 'blocked');
    if (seat < 8) {
      assert.equal(raw.current.preparation.ready, false);
      assert.equal(raw.current.postgamePreparation.ready, false);
    }
  }
});

test('incomplete lobby guard preserves malformed-identity, score-table and declaration rejection', () => {
  const input = room({ phase: 'lobby' });
  input.players = []; input.current.picks = {};
  assert.equal(deriveScores(RULE_SET, input).settlement.state, 'blocked');
  const badIdentity = structuredClone(input); badIdentity.players = [{ id: 'same' }, { id: 'same' }];
  assert.throws(() => deriveScores(RULE_SET, badIdentity), /unique identities/);
  const badScores = structuredClone(input); badScores.baseScores = [1];
  assert.throws(() => deriveScores(RULE_SET, badScores), /eight finite scores/);
  const prematureChoice = structuredClone(input); prematureChoice.current.picks = { A: 'cat' };
  assert.throws(() => deriveScores(RULE_SET, prematureChoice), /cannot contain animal choices/);
  const nonLobby = structuredClone(input); nonLobby.phase = 'playing';
  assert.throws(() => deriveScores(RULE_SET, nonLobby), /unique identities/);
});

test('container transaction render failure rolls back every room and session after all derivations', () => {
  const f = setup();
  const first = f.engine.createRoom(f.judge.token, { title: 'First atomic room' });
  const second = f.engine.createRoom(f.judge.token, { title: 'Second atomic room' });
  const before = f.engine.serialize(), previousCalls = f.calls();
  const error = new Error('container result failed');
  const operation = { write(state) {
    return { sessions: { [f.judge.token]: { ...state.sessions[f.judge.token], name: 'ChangedJudge#2' } },
      roomPatches: { [first.id]: { patch: { title: 'Changed first' } }, [second.id]: { patch: { title: 'Changed second' } } },
      result() { throw error; } };
  } };
  assert.throws(() => runContainer(f.engine, operation), thrown => thrown === error);
  assert.equal(f.calls() - previousCalls, 2);
  assert.deepEqual(f.engine.serialize(), before);
});

test('container definitions cannot smuggle root projections or archived edits through record patches', () => {
  const f = setup(), first = f.engine.createRoom(f.judge.token, { title: 'Protected room' });
  const before = f.engine.serialize();
  for (const path of ['totals', 'rounds', 'current.rankings']) {
    assert.throws(() => runContainer(f.engine, { write() {
      return { roomPatches: { [first.id]: { patch: { [path]: [] } } } };
    } }), /Not a registered record path/);
    assert.deepEqual(f.engine.serialize(), before);
  }
});
