import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { room, sessions, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';
import { setDeclarations, submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { publicRoomSample } from '#test/server/support/public-room-contract.mjs';

// Real command entry points over the standard record builder and published rule set.
function fixture(animalKey, { phase, payload, god = false }) {
  const input = room({ phase });
  setStored(input, 'game', 2);
  setStored(input, 'god', { id: 'GOD', name: 'Judge' });
  if (god) {
    stored(input).draft.godAnimalKey = animalKey;
    stored(input).decisions.godBinding = { playerId: 'A', gameRound: 1, at };
  } else stored(input).draft.picks.A = animalKey;
  if (payload) {
    const use = submittedUse({ id: 'ability-use', playerId: 'A', animalKey, payload,
      submittedPhase: phase === 'playing' ? 'pre' : 'post', ...(god && { actorType: 'god', ownerId: 'GOD' }) });
    setDeclarations(input, { uses: [use], reviews: [{ id: use.id, status: 'approved', reviewAuthority: 'human', approvedAt: at }] });
  }
  if (phase === 'postgame') {
    ids.forEach((playerId, i) => physicalFact(input, 'placement.final', { playerId }, { rank: i + 1 }, `place-${i}`));
    physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 19 });
  }
  let sequence = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, { now: () => at, id: () => `input-${++sequence}` });
  return {
    rows(token) { return engine.getRoomPage('room', token).registrations.filter(row => row.id.startsWith('input:')); },
    submit(token, { command }, payload) {
      assert.ok(command);
      engine.action('room', token, { type: command.type, ...command.payload, payload, revision: engine.roomRevision('room') });
    },
  };
}

test('named public ballots: read-only audience, only the voter or judge can submit; peer votes never reveal a hidden host', () => {
  let publicBallots;
  for (const god of [false, true]) {
    const f = fixture('dung-beetle', { phase: 'postgame', payload: { tavernTier: 3 }, god });
    const judge = f.rows('judge');
    assert.equal(judge.length, 5);
    assert.ok(judge.every(row => row.status === 'required' && row.blocking && row.command));
    for (const token of ['player-H', 'observer']) {
      const rows = f.rows(token);
      assert.equal(rows.length, god ? 0 : 5);
      assert.ok(rows.every(row => row.command === null && row.status === 'waiting'));
    }
    const electorate = f.rows('player-B');
    const mine = electorate.filter(row => row.command);
    assert.deepEqual(mine.map(row => row.subject.participant), [{ kind: 'player', id: 'B' }]);
    if (!god) publicBallots = electorate;
    else assert.deepEqual(electorate, publicBallots, 'a ballot cannot distinguish a hidden source from a native one');
    assert.equal(electorate.length, 5);
    assert.doesNotMatch(JSON.stringify(electorate), /ability-use|native:|symbiosis:|instanceId|animalKey|useId/);
    assert.equal(mine[0].command.payload.inputRef, 0, 'only this voter’s actionable items contribute to the reference');
    if (!god) publicRoomSample('ability-input-postgame-player-required', { registrations: mine });
    if (god) {
      const guessed = { ...judge.find(row => row.subject.participant?.id === 'B').command };
      assert.throws(() => f.submit('player-B', { command: guessed }, { vote: true }), { status: 409 });
      assert.throws(() => f.submit('player-H', mine[0], { vote: true }), { status: 403 });
    }
    f.submit('player-B', mine[0], { vote: true });
    const done = f.rows('player-B').find(row => row.id === mine[0].id);
    assert.equal(done.status, 'completed');
    assert.equal(done.blocking, null);
    assert.deepEqual(done.values, { payload: { vote: true } });
    assert.ok(done.command, 'the voter may correct the current ballot');
    if (!god) {
      const [completed] = f.rows(null).filter(row => row.status === 'completed');
      assert.equal(completed.command, null);
      assert.deepEqual(completed.values, done.values);
      const { kind, title, status, values, subject, command } = completed;
      publicRoomSample('ability-input-postgame-observer-completed', { registrations: [{ kind, title, status, values, subject, command }] });
    } else assert.deepEqual(f.rows(null), []);
  }
});

test('judge-only named inputs: a single decision can be corrected without completing both mutually exclusive outcomes', () => {
  const f = fixture('koala', { phase: 'playing', payload: { gameRound: 4 } });
  for (const token of ['player-A', 'player-B', null]) assert.deepEqual(f.rows(token), []);
  function alternatives() {
    const rows = f.rows('judge');
    assert.equal(rows.length, 2);
    return rows;
  }
  const initial = alternatives();
  assert.ok(initial.every(row => row.status === 'available' && row.blocking?.includes('二选一')));
  publicRoomSample('ability-input-playing-judge-alternative', { registrations: [initial[0]] });
  for (const id of ['released', 'cancelled']) {
    const chosen = alternatives().find(row => row.command.payload.registrationId === id);
    const answers = Object.fromEntries(Object.entries(chosen.form.properties.payload.properties).map(([key, field]) => [key, field.enum[0]]));
    assert.equal(answers.observedRound, 3);
    f.submit('judge', chosen, answers);
    assert.deepEqual(alternatives().filter(row => row.status === 'completed').map(row => row.id), [chosen.id]);
  }
  const other = fixture('rooster', { phase: 'playing' });
  assert.deepEqual(other.rows('player-A'), []);
  const [concession] = other.rows('judge');
  assert.equal(concession.status, 'available');
  other.submit('judge', concession, { conceded: false });
  const [done] = other.rows('judge');
  assert.equal(done.status, 'completed');
  assert.deepEqual(done.values, { payload: { conceded: false } });
});
