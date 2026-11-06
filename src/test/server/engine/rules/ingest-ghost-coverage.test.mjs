import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, at } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';

// R1.5: a ghost result is retained, but damage/kills close only at the next recruit
// boundary. It establishes an empty applicable set, never a fabricated zero event.
const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const result = () => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  outcome: 'win', ghost: true, healthLost: 3, armorLost: 0, damageApplied: 3,
  lethal: false, issues: [], source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' },
} });
const board = () => ({ seq: 8, kind: 'player_snapshot', gameRound: 5, phase: 'recruit', payload: {
  boundary: 'round_start', quality: 'observed_partial', players: Array.from({ length: 8 }, (_, index) => ({
    playerId: index + 1, leaderboardPlace: index === 3 ? 8 : index > 3 ? index : index + 1,
    health: index === 3 ? 0 : 30, armor: 0,
  })),
} });
const capture = (events = [result()], frames = [board()], extra = {}) => ({ next: false, actual: false, events, frames, ...extra });
const apply = (s, captures = [capture()]) => s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures }));
const key = (s, metric, seat = 0) => ({ playerId: s.id(seat), metric, fromRound: 4, throughRound: 4 });
const coverage = (s, metric, seat = 0) => createRoomFacts(s.room).coverage('kill.coverage', at(4), key(s, metric, seat));

for (const metric of ['damage', 'kills']) test(`R1.5 ghost ${metric}: same-source next recruitment closes only the real local player's range`, () => {
  const s = setup(); apply(s);
  const facts = createRoomFacts(s.room), proof = coverage(s, metric);
  assert.equal(proof.state, 'known');
  assert.equal(proof.value.noTrigger, true);
  assert.equal(proof.value.notApplicable, true);
  const refs = proof.refs.flatMap(row => row.evidenceRefs ?? []);
  assert.ok(refs.some(ref => ref.seq === 5));
  assert.ok(refs.some(ref => ref.seq === 8));
  assert.equal(facts.get('kill.coverage', key(s, metric)).state, 'known');
  assert.equal(coverage(s, metric, 3).state, 'unknown');
  assert.equal(facts.observe('damage', at(4)).items.length, 0);
  assert.equal(facts.observe('kill', at(4)).items.length, 0);
  for (const requestId of ['native-use', 'copy-use', 'symbiosis-use'])
    assert.deepEqual(facts.restrict(['kill.coverage'], { requestId })
      .get('kill.coverage', { ...key(s, metric), requestId }), facts.get('kill.coverage', key(s, metric)));
});

test('R1.5 ghost closure: absent, cross-source, late, interrupted or contradictory recruitment does not close a range', () => {
  const s = setup(), wrong = board(); wrong.payload.players[3].health = 30;
  const cases = [
    [capture([result()], [])], [capture([], [board()])],
    [capture([result()], []), capture([], [board()])],
    [capture([result()], [{ ...board(), gameRound: 6 }])], [capture([result()], [{ ...board(), seq: 4 }])],
    [capture([result()], [board()], { interrupted: true })],
    [capture([result()], [board()], { sourceContext: { intervalId: null } })],
    [capture([result(), { seq: 6, section: 'players', value: { playerId: 1, health: 30 },
      sourceContext: { intervalId: 'different-middle' } }])], [capture([result()], [wrong])],
    [capture(), capture([{ ...result(), value: { ...result().value, ghost: false } }], [])],
  ];
  for (const captures of cases) {
    apply(s, captures);
    for (const metric of ['damage', 'kills']) {
      assert.notEqual(coverage(s, metric).state, 'known', JSON.stringify(captures));
      assert.notEqual(createRoomFacts(s.room).get('kill.coverage', key(s, metric)).state, 'known');
    }
  }
});

test('R1.5 ghost proof cannot hide real damage/kill observations or manual battle corrections', () => {
  for (const kind of ['damage', 'kill', 'battle.result']) {
    const s = setup(); apply(s);
    const data = kind === 'damage'
      ? { key: { playerId: s.id(0), gameRound: 4, occurrence: 1 }, value: { killerId: s.id(3), damage: 0, outcome: 'win' } }
      : kind === 'kill' ? { key: { victimId: s.id(1), gameRound: 4 }, value: { killerId: s.id(0), lethal: true } }
        : { key: { playerId: s.id(0), gameRound: 4 }, value: { opponentId: s.id(3), outcome: 'win', ghost: false, lethal: false } };
    s.act('record_rule_fact', { kind, ...data, operationId: `ghost-contradiction-${kind.replaceAll('.', '-')}` });
    for (const metric of ['damage', 'kills']) {
      assert.notEqual(coverage(s, metric).state, 'known', kind);
      assert.notEqual(createRoomFacts(s.room).get('kill.coverage', key(s, metric)).state, 'known', kind);
    }
  }
});

test('R1.5 ghost coverage: judge incomplete range overrides automatic closure; withdrawal restores it', () => {
  const s = setup(); apply(s);
  s.act('record_rule_fact', { kind: 'kill.coverage', key: key(s, 'kills'),
    value: { closed: false, complete: false, noTrigger: false }, operationId: 'ghost-incomplete-proof' });
  assert.equal(coverage(s, 'kills').state, 'unknown');
  const row = s.room.current.ruleFacts.at(-1);
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回不完整范围', operationId: 'ghost-withdraw-proof' });
  assert.equal(coverage(s, 'kills').state, 'known');
});

test('R1.5 ghost closure follows corrected next-recruit board and actual opponent; withdrawal restores proof', () => {
  const s = setup(); apply(s);
  const players = board().payload.players.map(row => ({ playerId: s.id(row.playerId - 1),
    place: row.leaderboardPlace, health: row.playerId === 4 ? 30 : row.health }));
  s.act('record_rule_fact', { kind: 'board.recruitStart', key: { gameRound: 5 },
    value: { players }, operationId: 'ghost-correct-board' });
  const row = s.room.current.ruleFacts.at(-1);
  for (const metric of ['damage', 'kills']) assert.equal(coverage(s, metric).state, 'conflict');
  s.act('revise_rule_fact', { factId: row.id, version: row.version, key: { gameRound: 6 },
    value: { players }, note: '更正榜单回合', operationId: 'ghost-move-board' });
  for (const metric of ['damage', 'kills']) {
    assert.equal(coverage(s, metric).state, 'unknown');
    assert.equal(coverage(s, metric).reason, 'manual_coordinates_corrected');
  }
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version + 1,
    note: '撤回榜单更正', operationId: 'ghost-withdraw-board' });
  for (const metric of ['damage', 'kills']) assert.equal(coverage(s, metric).state, 'known');
  s.act('record_rule_fact', { kind: 'opponent.actual', key: { playerId: s.id(0), gameRound: 4 },
    value: { opponentId: s.id(3), ghost: false }, operationId: 'ghost-correct-opponent' });
  for (const metric of ['damage', 'kills']) assert.equal(coverage(s, metric).state, 'conflict');
});

test('R1.5 ghost closure: correcting all facts to another ghost cannot borrow the old pairing proof', () => {
  const s = setup(); apply(s);
  const rows = [
    { kind: 'opponent.actual', key: { playerId: s.id(0), gameRound: 4 },
      value: { opponentId: s.id(2), ghost: true } },
    { kind: 'battle.result', key: { playerId: s.id(0), gameRound: 4 },
      value: { opponentId: s.id(2), ghost: true, outcome: 'win', lethal: false } },
    { kind: 'board.recruitStart', key: { gameRound: 5 }, value: {
      players: board().payload.players.map(row => ({ playerId: s.id(row.playerId - 1),
        place: row.leaderboardPlace, health: row.playerId === 3 ? 0 : row.health })) } },
  ];
  for (const [index, row] of rows.entries())
    s.act('record_rule_fact', { ...row, operationId: `ghost-other-pair-${index}` });
  for (const metric of ['damage', 'kills']) assert.notEqual(coverage(s, metric).state, 'known');
  for (const row of [...s.room.current.ruleFacts])
    s.act('withdraw_rule_fact', { factId: row.id, version: row.version,
      note: '撤回不同对位', operationId: `ghost-other-pair-withdraw-${row.id}` });
  for (const metric of ['damage', 'kills']) assert.equal(coverage(s, metric).state, 'known');
});
