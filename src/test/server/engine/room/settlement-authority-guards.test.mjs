import { stored as storedView } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, declare, rank } from '#test/server/support/room.mjs';
import { animalKeys } from '#test/server/support/animals.mjs';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { productionRuleSet, deriveScores } from '#server/engine/rules/index.mjs';

// Stage02 review S02-SETTLEMENT-1; facts guards 3/4/15/17.
// Public fact corrections and all actions which can prepare or archive a game.
const record = (s, kind, key, value, suffix) => {
  s.act('record_rule_fact', { kind, key, value, operationId: `authority-guard-${suffix}` });
  return s.stored().facts.entries.find(fact => fact.kind === kind && JSON.stringify(fact.key) === JSON.stringify(key));
};
const withdraw = (s, fact, suffix) => s.act('withdraw_rule_fact', { factId: fact.id, version: fact.version,
  note: '公开回归撤回不可靠证据', operationId: `authority-guard-${suffix}` });
const revise = (s, fact, value, suffix) => s.act('revise_rule_fact', { factId: fact.id, version: fact.version,
  key: fact.key, value, note: '公开回归更正实际事实', operationId: `authority-guard-${suffix}` });
function blocked(s, actions) {
  for (const action of actions) {
    const before = s.engine.serialize();
    assert.throws(() => s.act(action), { status: 409 }, action);
    assert.deepEqual(s.engine.serialize(), before, `${action} must leave archive/totals/current unchanged`);
  }
}
const score = (s, seat) => s.stored().live.skillResults.find(row => row.playerId === s.id(seat));
// Scoring inputs (physicalRankings/locks/obligations) live in the private record;
// the public judge view intentionally exposes only projected fields.
const derived = s => deriveScores(productionRuleSet(), s.engine.getPrivateRoom(s.roomId));

test('G24/A22 missing declared tribe counts cannot prepare or archive; full facts restore exact scores', () => {
  const s = sourceScenario('peacock', 'native');
  const q = declare(s, { gameRounds: [10, 12, 14], tribes: ['野兽'] });
  s.start();
  s.act('record_skill_battle', { skillRequestId: q.id, opponentId: s.id(3), gameRound: 12, tribes: ['野兽'], selfCount: 2, opponentCount: 2 });
  rank(s); s.act('finish_game');
  assert.equal(derived(s).settlement.state, 'blocked');
  blocked(s, ['prepare_settlement', 'settle_match']);
  const count = record(s, 'tribe.count', { playerId: s.id(0), gameRound: 10, tribes: ['野兽'] },
    { opponentId: s.id(3), selfCount: 2, opponentCount: 2 }, 'peacock-count-ten');
  s.act('record_skill_battle', { skillRequestId: q.id, opponentId: s.id(3), gameRound: 14, tribes: ['野兽'], selfCount: 2, opponentCount: 2 });
  s.prepare(); assert.equal(score(s, 0).finalScore, 8);
  withdraw(s, count, 'withdraw-peacock-count');
  blocked(s, ['confirm_settlement', 'add_overtime', 'settle_match']);
  record(s, 'tribe.count', { playerId: s.id(0), gameRound: 10, tribes: ['野兽'] },
    { opponentId: s.id(3), selfCount: 2, opponentCount: 2 }, 'restored-peacock-count');
  const expected = structuredClone(s.stored().live.skillResults);
  s.act('add_overtime');
  assert.deepEqual(s.stored().games.at(-1).results, expected);
  assert.equal(s.stored().games.at(-1).results.find(row => row.playerId === s.id(0)).finalScore, 8);
});

test('G04/G24 conflicting next-recruit board cannot prepare or archive; correction restores authoritative ranks', () => {
  const s = sourceScenario('pufferfish', 'native'); s.start();
  s.act('record_combat', { killerId: s.id(3), victimId: s.id(4), gameRound: 11, lethal: true });
  s.act('record_combat', { killerId: s.id(3), victimId: s.id(0), gameRound: 12, lethal: true });
  const board = dead => {
    const order = [1, 3, 2, 5, 6, 7, 0, 4];
    const physical = [...order.filter(seat => !dead.includes(seat)), ...order.filter(seat => dead.includes(seat))];
    return { players: physical.map((seat, index) => ({ playerId: s.id(seat), place: index + 1, health: dead.includes(seat) ? 0 : 30 })) };
  };
  const fact = record(s, 'board.recruitStart', { gameRound: 13 }, board([0]), 'bad-puffer-board');
  // Explicit elimination timings must agree with the two real combat deaths:
  // the puffer host dies on round 12, the earlier victim on round 11.
  rank(s, [1, 3, 2, 5, 6, 7, 0, 4], { 0: 12, 4: 11 });
  // The conflicting next-recruit board already blocks the playing→postgame
  // transition; nothing may be prepared or archived from it.
  assert.notEqual(derived(s).terminal.state, 'known');
  assert.equal(derived(s).settlement.state, 'blocked');
  blocked(s, ['finish_game', 'prepare_settlement', 'settle_match']);
  revise(s, fact, board([0, 4]), 'fixed-puffer-board');
  s.act('finish_game');
  s.prepare();
  const fixed = s.stored().facts.entries.find(row => row.id === fact.id);
  revise(s, fixed, board([0]), 'conflicting-again');
  assert.equal(s.stored().live.skillResults.length, 0);
  blocked(s, ['confirm_settlement', 'add_overtime', 'settle_match']);
  revise(s, s.stored().facts.entries.find(row => row.id === fact.id), board([0, 4]), 'restored-puffer-board');
  const expected = structuredClone(s.stored().live.skillResults);
  s.act('confirm_settlement');
  assert.deepEqual(s.stored().games.at(-1).results, expected);
  assert.equal(expected.find(row => row.playerId === s.id(4)).rank, 8);
});

test('G16/G24 terminal armor withdrawal removes Wu and blocks every archive path; renewed fact restores it', () => {
  const s = sourceScenario('rooster', 'native'); s.start();
  rank(s, [0, 1, 2, 3, 4, 5, 6, 7]);
  record(s, 'kill.coverage', { playerId: s.id(0), metric: 'kills', fromRound: 1, throughRound: 20 },
    { closed: true, complete: true, noTrigger: true }, 'rooster-kills');
  record(s, 'kill.coverage', { playerId: s.id(0), metric: 'courage', fromRound: 1, throughRound: 20 },
    { closed: true, complete: true, noTrigger: false }, 'rooster-courage');
  s.act('record_skill_battle', { playerId: s.id(0), metric: 'courage', opponentId: s.id(3), gameRound: 12,
    selfHealth: 40, opponentHealth: 30, damage: 5 });
  s.act('finish_game');
  const stored = () => storedView(s.engine.getPrivateRoom(s.roomId));
  const fact = record(s, 'armor.terminal', { playerId: s.id(0), gameRound: 20 }, { armor: 1 }, 'terminal-armor');
  // The legacy postgame registration is still required until the later gate group.
  s.act('record_skill_battle', { playerId: s.id(0), metric: 'armored_win', gameRound: 20, armor: 1 });
  // The combat attestation is signed against the final fact set, after all
  // settlement facts and the armor battle have been registered.
  for (const check of stored().live.ruleProjection?.postgameChecks ?? []) {
    if (check.animalKey !== 'rooster' || check.hasTrigger === undefined) continue;
    s.act('submit_postgame_combat_check', { skillRequestId: check.useId, noTrigger: !check.hasTrigger });
  }
  s.prepare(); assert.equal(score(s, 0).finalScore, 12);
  const report = s.stored().reports('battleClaims').find(row => row.metric === 'armored_win');
  s.act('remove_skill_battle', { reportId: report.id });
  assert.equal(score(s, 0).finalScore, 12, 'the independent generic terminal armor still proves Wu');
  withdraw(s, fact, 'withdraw-terminal-armor');
  assert.equal(score(s, 0).finalScore, 11);
  assert.ok(!score(s, 0).trace.some(row => (row.label?.text ?? row.label ?? '').includes('五德·武')));
  const missing = derived(s);
  assert.equal(missing.settlement.state, 'blocked');
  assert.ok(missing.needs.some(row => row.query.kind === 'armor.terminal'));
  blocked(s, ['confirm_settlement', 'add_overtime', 'settle_match']);
  record(s, 'armor.terminal', { playerId: s.id(0), gameRound: 20 }, { armor: 1 }, 'renew-terminal-armor');
  assert.equal(score(s, 0).finalScore, 12);
  s.act('record_skill_battle', { playerId: s.id(0), metric: 'armored_win', gameRound: 20, armor: 1 });
  // Renewed facts invalidate the earlier attestation fingerprint; sign again
  // against the restored fact set (an already-current receipt is a no-op).
  for (const check of stored().live.ruleProjection?.postgameChecks ?? []) {
    if (check.animalKey !== 'rooster' || check.hasTrigger === undefined) continue;
    try { s.act('submit_postgame_combat_check', { skillRequestId: check.useId, noTrigger: !check.hasTrigger }); }
    catch (error) { if (error.status !== 409) throw error; }
  }
  s.act('settle_match'); s.act('confirm_settlement');
  assert.equal(s.stored().games.at(-1).results.find(row => row.playerId === s.id(0)).finalScore, 12);
});

function correctedPlacements(s) {
  if (s.stored().phase === 'settlement') s.act('back_to_results');
  const physical = structuredClone(s.stored().live.rankings);
  // The corrected champion had a recorded death as runner-up; clear it and record the actual runner-up's death.
  s.act('set_elimination_round', { playerId: s.id(3), gameRound: null });
  s.act('set_elimination_round', { playerId: s.id(1), gameRound: 20 });
  record(s, 'placement.final', { playerId: s.id(1) }, { rank: 2 }, `placement-second-${s.stored().game}`);
  record(s, 'placement.final', { playerId: s.id(3) }, { rank: 1 }, `placement-first-${s.stored().game}`);
  record(s, 'game.terminal', { kind: 'rules' }, { gameRound: 20 }, `terminal-corrected-${s.stored().game}`);
  const derivation = derived(s);
  assert.equal(derivation.settlement.state, 'ready');
  s.prepare();
  const expected = structuredClone(s.stored().live.skillResults), god = structuredClone(s.stored().live.godResult);
  assert.equal(expected.find(row => row.playerId === s.id(1)).finalScore, 7);
  assert.equal(expected.find(row => row.playerId === s.id(3)).finalScore, 9);
  const rankings = expected.toSorted((a, b) => a.rank - b.rank).map(row => row.playerId);
  assert.deepEqual(s.stored().live.rankings, rankings);
  assert.deepEqual(storedView(s.engine.getPrivateRoom(s.roomId)).facts.physicalPlacements, physical,
    'derived display cannot overwrite physical standings');
  const pendingReload = createTestEngine(s.engine.serialize()), pendingRoom = pendingReload.getPrivateRoom(s.roomId);
  assert.deepEqual(storedView(pendingReload.getPrivateRoom(s.roomId)).facts.physicalPlacements, physical);
  assert.deepEqual(storedView(pendingRoom).live.rankings, rankings);
  assert.deepEqual(pendingReload.results(pendingRoom), expected);
  const previous = structuredClone(s.stored().games);
  s.act('confirm_settlement');
  assert.deepEqual(s.stored().games.slice(0, -1), previous);
  return { physical, expected, god, rankings };
}
function frozenResults(s, snapshot) {
  const archive = s.stored().games.at(-1), totals = structuredClone(s.stored().totals);
  assert.deepEqual(archive.rankings, snapshot.rankings);
  assert.deepEqual(archive.results, snapshot.expected);
  assert.deepEqual(archive.godResult, snapshot.god);
  const stored = s.engine.getPrivateRoom(s.roomId);
  assert.deepEqual(storedView(stored).games.at(-1).records.facts.physicalPlacements, snapshot.physical);
  assert.deepEqual(s.engine.results(stored), snapshot.expected);
  assert.deepEqual(s.engine.godResult(stored), snapshot.god);
  const before = structuredClone(archive);
  const loaded = createTestEngine(s.engine.serialize()), room = storedView(loaded.getPrivateRoom(s.roomId));
  assert.deepEqual(room.games.at(-1), before);
  const restored = loaded.getPrivateRoom(s.roomId);
  assert.deepEqual(storedView(restored).games.at(-1).records.facts.physicalPlacements, snapshot.physical);
  assert.deepEqual(room.live.rankings, snapshot.rankings);
  assert.deepEqual(loaded.results(restored), snapshot.expected);
  assert.deepEqual(loaded.godResult(restored), snapshot.god);
  assert.deepEqual(room.totals, totals);
  assert.deepEqual(room.winnerIds, s.stored().winnerIds);
  const privateBefore = loaded.serialize();
  const reloadedAgain = createTestEngine();
  reloadedAgain.restore(privateBefore);
  assert.deepEqual(reloadedAgain.serialize(), privateBefore, 'a finished archive restore cannot mutate or recalculate it');
  for (const row of [...snapshot.expected, snapshot.god]) {
    const sum = room.games.reduce((value, round) => value + (row.kind === 'god' ? round.godResult.finalScore
      : round.results.find(item => item.playerId === row.playerId).finalScore), 0);
    assert.equal(room.totals[row.playerId], sum);
  }
}
test('G23/G24 corrected placements → next-round finish_match and reload preserve frozen ranks, scores and God', () => {
  const s = sourceScenario('deer', 'native'); s.start(); rank(s); s.act('finish_game');
  const snapshot = correctedPlacements(s);
  assert.equal(s.stored().game, 3);
  assert.equal(s.stored().phase, 'ban');
  s.act('finish_match');
  assert.equal(s.stored().phase, 'finished'); frozenResults(s, snapshot);
});
test('G23/G24 last planned round corrected placements → automatic finished and reload preserve frozen results', () => {
  const s = sourceScenario('deer', 'native'); s.start(); rank(s); s.act('finish_game');
  s.prepare(); s.act('confirm_settlement');
  const picks = ['deer', 'mouse', 'monkey', 'fox', 'cat', 'rabbit', 'spider', 'mandarin-duck'];
  const unused = animalKeys.filter(key => !picks.includes(key) && key !== 'bear');
  while (s.stored().phase === 'ban') {
    const playerId = s.stored().live.draftTurnId, seat = s.stored().players.find(row => row.id === playerId).seat - 1;
    const count = s.stored().live.banOrder.indexOf(playerId) + 1;
    s.act('stage_draft', { playerId, animalKey: picks[seat], roles: unused.splice(0, count), confirmed: true });
  }
  for (const [seat, key] of picks.entries()) {
    if (!s.stored().draft.picks[s.id(seat)]) s.act('pick', { playerId: s.id(seat), animalKey: key });
  }
  for (const [seat, key] of picks.entries()) if (!s.stored().live.lockedPickIds.includes(s.id(seat)))
    s.act('confirm_pick_animal', { draftRound: 3, expectedAnimalKey: key }, s.players[seat]);
  s.act('advance'); s.act('choose_god_role', { animalKey: 'bear' });
  s.start(); rank(s); s.act('finish_game');
  const snapshot = correctedPlacements(s);
  assert.equal(s.stored().phase, 'finished'); frozenResults(s, snapshot);
});
