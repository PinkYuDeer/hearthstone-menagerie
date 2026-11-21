import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { appendReportCase } from '#test/server/support/fact-fixtures.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { buildRoom, stored } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, FACT_DEFINITIONS, deriveScores, whole, until } from '#server/engine/rules/index.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { productionAnimalKeys } from '#server/engine/rules/bootstrap.mjs';
import rooster from '#server/engine/rules/animals/rooster.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';

const players = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const rules = createRuleSet([rooster], { facts: FACT_DEFINITIONS });
const inert = key => ({ key, emit: () => ({ effects: [], needs: [] }), present: { texts: {} },
  interactions: { targeting: 'notDirected', immunity: 'none', reflection: 'none',
    armor: 'none', copy: 'allowed', symbiosis: 'window' } });
const productRules = createRuleSet([rooster, parrot,
  ...productionAnimalKeys().filter(key => !['rooster', 'parrot'].includes(key)).map(inert)], { facts: FACT_DEFINITIONS });
const authored = () => scenario({ ruleSet: rules }).players(players).pick('A', 'rooster')
  .rankings(['B', 'A', ...players.slice(2)]).record('game.terminal', { kind: 'rules' }, { gameRound: 20 }, { id: 'terminal' });
// A lone kill or a historical annotation does not close the 1..first-candidate range.
const prefix = builder => builder.record('kill.coverage', { playerId: 'A', metric: 'kills', fromRound: 1, throughRound: 7 },
  { closed: true, complete: true, noTrigger: false }, { id: 'prefix' });
const kill = (builder, victimId, alivePlayerIds) => builder.record('kill', { victimId, gameRound: 7 },
  { killerId: 'A', lethal: true, ...(alivePlayerIds ? { alivePlayerIds } : {}) }, { id: `kill:${victimId}` });
// Historical accepted ingest rows are the reader's input, not an alternate manual write path.
function savedIngestKill(builder, victimId, alivePlayerIds, coverageThrough = undefined) {
  const room = builder.input;
  const scope = { roomId: room.id, roomRound: stored(room).game, attemptId: null, gameUuid: null };
  appendReportCase(room, 'combatEvents', { observation: { id: `kill:${victimId}`, killerId: 'A', victimId, gameRound: 7,
    lethal: true, ...(alivePlayerIds ? { alivePlayerIds } : {}), ingestEvidenceVersion: 2, authority: 'ingest_auto',
    ...(coverageThrough === undefined ? {} : { ingestKillCoverageThroughRound: coverageThrough }) } },
  { scope, observationRepository: builder.observationRepository });
  return builder;
}
const first = (builder, mode = 'get') => {
  const facts = createRoomFacts(resolvedObservationRoom(builder.persisted(), builder.observationRepository)).restrict(rooster.uses, { subjectId: 'A', grantWindow: whole() });
  return mode === 'observe' ? facts.observe('kill.first', whole(), { playerId: 'A' }).items[0]
    : facts.get('kill.first', { playerId: 'A' });
};
const setup = () => { const g = publicCombatGame({ picks: { 0: 'rooster' } }); g.start(); g.rankings(); return g; };
// A passive grant has no fabricated skills[] row; its projected instance root is
// the real request identity (table B: skills[].automatic deleted, projection kept).
const passive = g => Object.values(stored(g.room()).live.ruleProjection?.executionStates ?? {})
  .find(row => row.animalKey === 'rooster' && row.origin === 'native');
const bound = g => createRoomFacts(g.room()).restrict(rooster.uses,
  { requestId: passive(g).useId, subjectId: g.ids[0], grantWindow: whole() });
const scores = (result, slot) => result.effects.filter(row => row.kind === 'score' && row.key.includes(`:${slot}:`));

test('kill.first: conflicting first-round witnesses → retain both sources; known deaths reconcile the actual roster', () => {
  const disputed = kill(kill(authored(), 'H', ['A', 'B']), 'G', ['A', 'C']);
  for (const builder of [disputed, disputed.permuteFacts()]) {
    const result = first(builder); assert.equal(result.state, 'conflict');
    assert.equal(result.reason, 'rooster_first_kill_roster_conflict');
    assert.deepEqual(result.refs.filter(ref => ref.kind === 'kill').map(ref => ref.identity.factId).sort(), ['kill:G', 'kill:H']);
  }
  const reconciled = first(prefix(kill(kill(authored(), 'H', ['A', 'B', 'G']), 'G', ['A', 'B'])));
  assert.equal(reconciled.state, 'known'); assert.deepEqual(reconciled.value.alivePlayerIds, ['A', 'B']);
  assert.deepEqual(reconciled.refs.filter(ref => ref.kind === 'kill.first').map(ref => ref.identity.eventId), [JSON.stringify(['kill', 'G', 7])]);
  const mutual = kill(authored(), 'H', ['A', 'B', 'C'])
    .record('eliminationRound', { playerId: 'A' }, { gameRound: 7 })
    .record('eliminationRound', { playerId: 'B' }, { gameRound: 7 });
  assert.deepEqual(first(prefix(mutual)).value.alivePlayerIds, ['C']);
});

test('kill.first: automatic prefix and roster proof → closure belongs only to Ren; ordinary kill stays usable', () => {
  const builder = savedIngestKill(authored(), 'H', ['A', 'B']);
  const missing = first(builder), candidate = first(builder, 'observe');
  assert.equal(missing.state, 'unknown'); assert.equal(candidate.state, 'known');
  assert.equal(candidate.candidate.ready, true); assert.deepEqual(candidate.candidate.window, until(7));
  assert.deepEqual(candidate.candidate.endpoint, { factKind: 'kill', key: { killerId: 'A' }, gameRound: 7 });
  const closed = prefix(builder);
  assert.deepEqual(first(closed).value.alivePlayerIds, ['A', 'B']);
  const absent = savedIngestKill(authored(), 'H', null, 7);
  assert.equal(first(absent).reason, 'rooster_first_kill_roster_missing');
  const facts = absent.build(rules).facts.restrict(rooster.uses, { subjectId: 'A', grantWindow: whole() });
  assert.equal(facts.get('kill', { id: 'kill:H' }).state, 'known');
  const embedded = savedIngestKill(savedIngestKill(authored(), 'H', ['A', 'B'], 7), 'G', null);
  assert.equal(first(embedded).state, 'unknown');
  assert.deepEqual(first(prefix(embedded)).value.alivePlayerIds, ['A', 'B']);
});

// Basis: without a kill the rooster can only have killed until it left; the postgame checklist stops at the earlier of game
// end and its own elimination, so the fact must ask for coverage over that same range (walkthrough 2026-11-18).
test('kill.first no trigger: the coverage window closes at the earlier of game end and its own elimination', () => {
  const cases = [
    { death: null, window: until(20) },
    { death: 6, window: until(6) },
  ];
  for (const { death, window } of cases) {
    const builder = authored();
    if (death !== null) builder.record('eliminationRound', { playerId: 'A' }, { gameRound: death }, { id: 'death:A' });
    const candidate = first(builder, 'observe');
    assert.equal(candidate.candidate.noTrigger, true);
    assert.deepEqual(candidate.candidate.window, window);
    assert.equal(candidate.candidate.ready, true);
  }
});

test('kill.first: manual round-end inference → one shared boundary; actual later death overrides placement inference', () => {
  const builder = prefix(kill(kill(authored(), 'H', null), 'F', null)
    .record('eliminationRound', { playerId: 'G' }, { gameRound: 9 }, { id: 'later:G' }));
  for (const input of [builder, builder.permuteFacts()]) {
    const result = first(input); assert.equal(result.state, 'known');
    assert.deepEqual(result.value.alivePlayerIds, ['A', 'B', 'C', 'D', 'E', 'G']);
    assert.ok(result.refs.some(ref => ref.identity.factId === 'later:G'));
  }
});

test('kill.first public correction: Ren scores resume for actual survivors while combat IDs survive correction and pending review', () => {
  const g = setup(), [a, b, c] = g.ids;
  g.action(g.judge, 'record_rule_fact', { kind: 'kill.coverage',
    key: { playerId: a, metric: 'kills', fromRound: 1, throughRound: 7 },
    value: { closed: true, complete: true, noTrigger: false }, operationId: 'first-kill-public-prefix' });
  const put = (index, alivePlayerIds) => g.action(g.judge, 'record_combat',
    { killerId: a, victimId: g.ids[index], gameRound: 7, lethal: true, alivePlayerIds });
  put(7, [a, b]); put(6, [a, c]);
  const ids = stored(g.room()).facts.combatEvents.map(row => row.id).sort();
  assert.equal(bound(g).get('kill.first', { playerId: a }).state, 'conflict');
  const conflicted = deriveScores(productRules, g.room());
  assert.deepEqual(scores(conflicted, 'ren'), []);
  assert.ok(conflicted.needs.some(row => row.state === 'conflict' && row.reason === 'rooster_first_kill_roster_conflict'));
  put(6, [a, b]); const before = structuredClone(g.room());
  assert.deepEqual(bound(g).get('kill.first', { playerId: a }).value.alivePlayerIds.toSorted(), [a, b].sort());
  const corrected = scores(deriveScores(productRules, g.room()), 'ren');
  assert.deepEqual(corrected.map(row => row.recipient).sort(), [a, b].sort());
  assert.ok(corrected.every(row => row.delta === rooster.params.renReward && row.source.origin === 'native'
    && row.source.subjectId === a));
  assert.deepEqual(g.room(), before); assert.deepEqual(stored(g.room()).facts.combatEvents.map(row => row.id).sort(), ids);
  g.action(g.actors[0], 'record_combat', { killerId: a,
    victimId: g.ids[5], gameRound: 6, lethal: true });
  const report = stored(g.room()).decisions.reportReviews.combatClaims.at(-1);
  const pending = bound(g).get('kill.first', { playerId: a }); assert.equal(pending.state, 'unknown');
  assert.ok(pending.refs.some(ref => ref.identity.reportId === report.id));
  assert.deepEqual(scores(deriveScores(productRules, g.room()), 'ren'), []);
  g.action(g.judge, 'resolve_combat_report', { reportId: report.id, approved: false });
  assert.equal(bound(g).get('kill.first', { playerId: a }).state, 'known');
  assert.deepEqual(scores(deriveScores(productRules, g.room()), 'ren').map(row => row.recipient).sort(), [a, b].sort());
});

test('bound courage public scoring: actual prior death prevents a reward; mutual same-round death still rewards once', () => {
  for (const [deathRound, eligible] of [[6, false], [7, true]]) {
    const g = setup(); g.action(g.judge, 'record_skill_battle', { playerId: g.ids[0],
      metric: 'courage', gameRound: 7, opponentId: g.ids[1], selfHealth: 10, opponentHealth: 20, damage: 10 });
    g.action(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: deathRound });
    if (eligible) g.action(g.judge, 'set_elimination_round', { playerId: g.ids[0], gameRound: deathRound });
    const result = bound(g).list('battle.courage', until(20), { playerId: g.ids[0] });
    assert.equal(result.items.length, 1); assert.equal(result.items[0].state, 'known');
    assert.equal(Object.hasOwn(result.items[0].value, 'eligibility'), false);
    const yong = scores(deriveScores(productRules, g.room()), 'yong');
    assert.equal(yong.length, eligible ? rooster.params.courageLimit : 0);
    if (eligible) assert.equal(yong[0].delta, rooster.params.courageReward);
  }
});

test('bound courage public scoring: native report stays isolated from its parrot copy; approval reselects once while later review still blocks', () => {
  const g = publicCombatGame({ picks: { 0: 'rooster', 3: 'parrot' } });
  const copyId = g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start(); g.rankings();
  const record = (actor, gameRound) => {
    g.action(actor, 'record_skill_battle', { playerId: g.ids[0], metric: 'courage', gameRound,
      opponentId: g.ids[1], selfHealth: 10, opponentHealth: 20, damage: 10 });
    return stored(g.room()).facts.battleClaims.at(-1).id;
  };
  const known = record(g.judge, 10), pending = [8, 9].map(round => record(g.actors[0], round));
  const read = () => deriveScores(productRules, g.room());
  const checkReward = (result, reportId) => {
    const yong = scores(result, 'yong'); assert.equal(yong.length, rooster.params.courageLimit);
    assert.equal(yong[0].recipient, g.ids[0]); assert.equal(yong[0].delta, rooster.params.courageReward);
    assert.equal(yong[0].source.origin, 'native'); assert.equal(yong[0].source.subjectId, g.ids[0]);
    assert.ok(yong[0].refs.some(ref => ref.identity.reportId === reportId));
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
  };
  const result = read(); checkReward(result, known);
  assert.ok(result.effects.some(row => row.source.animalKey === 'rooster' && row.source.origin === 'copy'
    && row.source.subjectId === g.ids[3] && row.source.grantUseId === copyId));
  assert.equal(result.settlement.trace.find(row => row.delta === 1).battleReportId, known);
  assert.deepEqual(result.needs.filter(row => row.query.kind === 'battle.courage'
    && row.query.op === 'list' && row.query.key.playerId === g.ids[0]).flatMap(row =>
    row.refs.map(ref => ref.identity.reportId)).sort(), pending.sort());
  g.action(g.judge, 'resolve_skill_battle', { reportId: pending[0], approved: true });
  const approved = read(); checkReward(approved, pending[0]);
  assert.ok(approved.needs.some(row => row.query.kind === 'battle.courage'
    && row.refs.some(ref => ref.identity.reportId === pending[1])));
});

test('round armor: recorded round remains readable independently of endpoint and request identity', () => {
  const room = buildRoom({ id: 'armor-boundary', game: 2, players,
    decisions: { reportReviews: { ...createDecisionRecords().reportReviews, battleClaims: [{ id: 'armor', status: 'approved' }] } }, facts: { eliminationRounds: { B: 20 }, battleClaims: [
      { id: 'armor', skillRequestId: 'own', playerId: 'A', metric: 'armored_win', gameRound: 18, armor: 1 }] },
    live: { rankings: players } });
  const read = () => createRoomFacts(room).restrict(rooster.uses, { subjectId: 'A', requestId: 'own' })
    .get('armor.terminal', { playerId: 'A' });
  assert.equal(read().state, 'known');
  assert.equal(read().value.gameRound, 18);
  stored(room).facts.eliminationRounds.B = 18;
  const restored = read(); assert.equal(restored.state, 'known'); assert.equal(restored.value.gameRound, 18);
  assert.ok(restored.refs.some(ref => ref.identity.reportId === 'armor'));
  const foreign = createRoomFacts(room).restrict(rooster.uses, { subjectId: 'A', requestId: 'other' });
  assert.equal(foreign.get('armor.terminal', { playerId: 'A' }).state, 'known');
  assert.equal(foreign.get('armor.terminal', { playerId: 'A', requestId: 'own' }).state, 'known');
});
