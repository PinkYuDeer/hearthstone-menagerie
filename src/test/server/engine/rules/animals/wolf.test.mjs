import { stored, setStored, buildRoom } from '#test/server/support/room-builder.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import flamingo from '#server/engine/rules/animals/flamingo.mjs';
import { PLAYING_COMBAT_COMMANDS } from '#server/engine/room/commands/playing-combat.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import wolf from '#server/engine/rules/animals/wolf.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { sourceScoreFixture, ids } from '#test/server/engine/rules/support/source-fixture.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Declarations, judge facts and combat registrations all use production validation.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(wolf);
const declarationRules = scoringRuleSet(wolf, { opponents: [parrot, flamingo] });
const rulesFor = (opponents = []) => scoringRuleSet(wolf, { opponents, facts: ruleSet.facts });
const base = (matchRound = 2) => scenario({ id: 'wolf-score', matchRound, ruleSet: declarationRules,
  commandDefinitions: PLAYING_COMBAT_COMMANDS })
  .players(roster).rankings(roster);
const hunt = () => base().pick('A', 'wolf').request('A', { targetIds: ['B', 'C', 'D'] }, { id: 'hunt', stage: 'pre' });
function kill(builder, { id = 'kill:B', killerId = 'A', victimId = 'B', gameRound = 10 } = {}) {
  return builder.record('kill', { victimId, gameRound }, { killerId, lethal: true }, { id });
}
const physicalId = (victimId, gameRound) => JSON.stringify(['kill', victimId, gameRound]);
const terminal = (builder, value = 20) => builder.record('game.terminal', { kind: 'rules' }, { gameRound: value }, { id: 'terminal' });
const closure = (builder, { requestId = 'hunt', playerId = 'A', fromRound = 1, throughRound = 20, complete = true } = {}) =>
  builder.record('kill.coverage', { playerId, metric: 'kills', fromRound, throughRound },
    { closed: true, complete, noTrigger: false }, { id: `closure:${requestId}` });
const native = () => kill(terminal(hunt()));
const noKills = () => closure(terminal(hunt()));
const borrowed = (gameRound, matchRound = 1) => {
  const builder = kill(terminal(base(matchRound).god('wolf', { bind: 'C' })
    .request('god', { targetIds: ['B', 'D', 'E'] }, { id: 'god-hunt', stage: 'pre' })),
  { killerId: 'C', gameRound });
  return closure(builder, { requestId: 'god-hunt', playerId: 'C', fromRound: matchRound === 1 ? 9 : 1 });
};
const copied = () => kill(native().pick('D', 'parrot').request('D', { mode: 'copy', targetId: 'A' }, { id: 'wolf-copy', stage: 'pre' })
  .request('D', { mode: 'use', targetIds: ['B', 'C', 'E'] }, { id: 'copied-hunt', stage: 'pre' }),
{ id: 'kill:E', killerId: 'D', victimId: 'E', gameRound: 11 });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
function companionObservations(builder, observations) {
  const room = structuredClone(builder.productRoom()); let sequence = 0;
  setStored(room, 'players', stored(room).players.map((player, index) => ({ ...player, seat: index + 1, membership: 'active' })));
  const engine = new RoomEngine({ rooms: { [room.id]: room } }, {
    ruleSet: declarationRules, id: () => `wolf-companion-${++sequence}`, now: () => builder.at,
  });
  // Admit a real empty seal to bind the game, then submit raw measured values.
  engine.reconcileRules(room.id, createRuleSnapshot({ context: { roomId: room.id,
    roomRound: stored(room).game, revision: stored(room).revision, gameUuid: 'wolf-observed-game',
    players: stored(room).players }, sources: [] }));
  for (const observation of observations) engine.applyCompanionAction(room.id, observation);
  return engine.getPrivateRoom(room.id);
}
const sourceEvidenceId = effect => {
  const identity = effect.refs.find(ref => ref.kind === 'kill')?.identity;
  return identity?.eventId ?? identity?.factId;
};
const delta = (result, playerId, origin) => result.effects.filter(row => row.source.animalKey === 'wolf'
  && row.recipient === playerId && (!origin || row.source.origin === origin)).reduce((sum, row) => sum + row.delta, 0);
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'wolf', baseline: native,
  recipient: 'A', deltas: [wolf.params.killReward] });

describeAnimal(wolf, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: wolf.params.killReward } } },
  dependencies: [{ kind: 'kill' }, { kind: 'game.terminal', baseline: noKills,
    baselineExpected: { state: 'ready', results: { A: { skillScore: 0 } } } }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: copied,
      expected: { state: 'ready', results: { A: { skillScore: wolf.params.killReward }, D: { skillScore: wolf.params.killReward } } } },
    god8: { status: 'enabled', baseline: () => borrowed(8), expected: result => {
      assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'C'), 0);
    } },
    god9: { status: 'enabled', baseline: () => borrowed(9), expected: result => assert.equal(delta(result, 'C'), wolf.params.killReward) },
    godLater: { status: 'enabled', baseline: () => borrowed(3, 2),
      expected: result => assert.equal(delta(result, 'C'), wolf.params.killReward) },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => base().pick('A', 'wolf').request('A', { targetIds: ['B', 'D', 'E'] }, { id: 'private-hunt', stage: 'pre' }),
    forbiddenPaths: ['registrations.*.values.payload.targetIds'] }],
  withdrawal: [{ opponents: [parrot], baseline: copied, recordId: 'wolf-copy',
    expected: { state: 'ready', results: { A: { skillScore: wolf.params.killReward }, D: { skillScore: 0 } } } },
  { recordId: 'hunt', expected: { state: 'ready', results: { A: { skillScore: 0 } } } },
  { recordId: 'kill:B', expected: result => {
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
    assert.ok(result.needs.some(row => row.query.kind === 'kill' && row.query.op === 'coverage'));
  } }],
});

test('wolf 狩猎: three distinct other targets and pregame declaration metadata → obsolete single-target and invalid sets reject', () => {
  assert.deepEqual(wolf.declare.stages, ['pre']); assert.equal(wolf.declare.charges, 1);
  assert.equal(wolf.declare.targets.count, wolf.params.targetCount);
  for (const payload of [{}, { targetId: 'B' }, { targetIds: [] }, { targetIds: ['B', 'C'] },
    { targetIds: ['B', 'C', 'D', 'E'] }, { targetIds: ['B', 'B', 'C'] },
    { targetIds: ['A', 'B', 'C'] }, { targetIds: ['B', 'C', 'outside'] }])
    assert.throws(() => base().pick('A', 'wolf').request('A', payload, { stage: 'pre' }), error => error.status === 400);
});

test('wolf 狩猎: physical kill is independent of declarations → stable event key and real manual FactRefs remain auditable', () => {
  const builder = native(), before = builder.persisted(), result = evaluate(builder), effect = result.effects[0];
  assert.equal(result.settlement.state, 'ready'); assert.equal(effect.source.useId, 'hunt');
  assert.equal(Object.hasOwn(result.settlement.trace[0], 'combatEventId'), false);
  assert.equal(sourceEvidenceId(effect), 'kill:B'); assert.equal(effect.round, 10);
  assert.equal(effect.key.includes(JSON.stringify(physicalId('B', 10))), true);
  assert.equal(effect.refs.some(ref => ref.identity.factId === 'kill:B' && ref.identity.version === 1 && ref.key.victimId === 'B'), true);
  assert.equal(result.settlement.trace[0].effectRound, effect.round);
  assert.deepEqual(builder.persisted(), before);
});

test('wolf production registrations: another accepted declaration registers one shared physical event', () => {
  const builder = terminal(hunt()).pick('B', 'wolf')
    .request('B', { targetIds: ['A', 'E', 'F'] }, { id: 'another-registration', stage: 'pre' })
    .command('record_combat', { skillRequestId: 'another-registration', killerId: 'A', victimId: 'B', gameRound: 10, lethal: true });
  const room = builder.productRoom(), eventId = stored(room).facts.combatEvents[0].id;
  const before = structuredClone(room), result = deriveScores(ruleSet, room);
  const effect = result.effects.find(row => row.source.useId === 'hunt');
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'A'), wolf.params.killReward);
  assert.equal(effect.source.useId, 'hunt'); assert.equal(sourceEvidenceId(effect), eventId);
  assert.equal(stored(room).facts.combatEvents.length, 1);
  assert.deepEqual(room, before);
});

test('wolf 狩猎: subject kills one target and another kills subject → each true event has its independent signed score', () => {
  const result = evaluate(kill(native(), { id: 'death:A', killerId: 'C', victimId: 'A', gameRound: 12 }));
  assert.equal(delta(result, 'A'), wolf.params.killReward + wolf.params.deathPenalty);
  assert.equal(result.effects.length, 2);
  assert.equal(result.effects.find(row => sourceEvidenceId(row) === 'death:A').delta, wolf.params.deathPenalty);
  assert.deepEqual(new Set(result.effects.map(row => row.round)), new Set([10, 12]));
});

test('wolf 狩猎: known native kill with unknown terminal → score without an unrelated terminal gate', () => {
  const result = evaluate(native().withoutFacts('game.terminal'));
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'A'), wolf.params.killReward);
  assert.deepEqual(result.needs, []); assert.equal(result.effects[0].round, 10);
});

test('wolf 狩猎: no observations or only unrelated/nonlethal rows → absent own closure cannot become a final zero', () => {
  for (const builder of [terminal(hunt()), kill(terminal(hunt()), { killerId: 'E', victimId: 'F' }),
    closure(terminal(hunt()), { requestId: 'someone-else', playerId: 'B' })]) {
    const result = evaluate(builder);
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
    assert.deepEqual(result.effects, []);
    const missing = result.needs.find(row => row.query.kind === 'kill' && row.query.op === 'coverage');
    assert.ok(missing); assert.deepEqual(missing.query.key, { playerId: 'A', metric: 'kills' });
    assert.equal(missing.query.window.until, 20);
  }
});

test('wolf 狩猎: complete own-window closure → auditable zero note; short or incomplete coverage still needs proof', () => {
  const result = evaluate(noKills());
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'A'), 0);
  assert.equal(result.effects[0].kind, 'note'); assert.equal(result.effects[0].refs.some(ref => ref.key.playerId === 'A'), true);
  for (const fields of [{ fromRound: 2 }, { throughRound: 19 }, { complete: false }]) {
    const incomplete = evaluate(closure(terminal(hunt()), fields));
    assert.equal(incomplete.settlement.state, 'blocked'); assert.deepEqual(incomplete.effects, []);
    assert.ok(incomplete.needs.some(row => row.query.op === 'coverage'));
  }
});

test('wolf production registrations: a nonlethal physical event does not become a kill or certify an empty window', () => {
  const builder = terminal(hunt()).command('record_combat', {
    killerId: 'A', victimId: 'B', gameRound: 10, lethal: false, damage: 5,
  });
  const room = builder.productRoom(), before = structuredClone(room), result = deriveScores(ruleSet, room);
  assert.equal(result.settlement.state, 'blocked'); assert.deepEqual(result.effects, []);
  assert.ok(result.needs.some(row => row.query.kind === 'kill' && row.query.op === 'coverage'));
  assert.deepEqual(room, before);
});

test('wolf production registrations: pending report → preserve unknown need and provenance', () => {
  const builder = terminal(hunt()).pick('C', 'flamingo')
    .request('C', { targetId: 'A' }, { id: 'pending-source', stage: 'pre' });
  const seeded = structuredClone(builder.productRoom());
  setStored(seeded, 'players', stored(seeded).players.map((player, index) => ({ ...player, seat: index + 1, active: true,
    sessionToken: `player-${player.id}` })));
  let sequence = 0;
  const engine = new RoomEngine({ rooms: { [seeded.id]: seeded }, sessions: {
    'player-C': { token: 'player-C', id: 'C', name: 'C', role: 'player' },
  } }, { ruleSet: declarationRules, id: () => `pending-report-${++sequence}`, now: () => builder.at });
  engine.action(seeded.id, 'player-C', { type: 'record_combat', skillRequestId: 'pending-source',
    killerId: 'A', victimId: 'B', gameRound: 10, lethal: true,
    revision: engine.roomRevision(seeded.id), operationId: 'pending-wolf-physical-kill-01' });
  const room = engine.storedRoom(seeded.id), report = stored(room).decisions.reportReviews.combatClaims[0];
  assert.equal(report.status, 'pending');
  const before = structuredClone(room), result = deriveScores(declarationRules, room);
  assert.equal(result.settlement.state, 'blocked');
  const missing = result.needs.find(row => row.query.kind === 'kill' && row.state === 'unknown');
  assert.ok(missing); assert.equal(missing.refs.some(ref => ref.identity.reportId === report.id), true);
  assert.deepEqual(room, before);
});

test('wolf production companion observations: conflicting physical kills → preserve need and provenance', () => {
  const room = companionObservations(terminal(hunt()), ['A', 'E'].map(killerId => ({
    type: 'record_combat', killerId, victimId: 'B', gameRound: 10, lethal: true,
  })));
  const before = structuredClone(room), result = deriveScores(ruleSet, room);
  assert.equal(result.settlement.state, 'blocked');
  const disputed = result.needs.find(row => row.query.kind === 'kill' && row.state === 'conflict');
  assert.ok(disputed); assert.equal(disputed.refs.length, 2);
  assert.equal(new Set(disputed.refs.map(ref => ref.identity.recordId)).size, 2);
  assert.deepEqual(room, before);
});

for (const state of ['unknown', 'conflict']) test(
  `wolf production fact command: fabricated ${state} kill or coverage rejects atomically`, () => {
  const builder = terminal(hunt()), before = builder.persisted();
  assert.throws(() => builder.record('kill', { victimId: 'B', gameRound: 10 }, { killerId: 'A', lethal: true, state }),
    error => error.status === 400);
  assert.throws(() => builder.record('kill.coverage', { playerId: 'A', metric: 'kills', fromRound: 1, throughRound: 20 },
    { closed: true, complete: true, noTrigger: false, state }), error => error.status === 400);
  assert.deepEqual(builder.persisted(), before);
});

test('wolf 狩猎: corrected terminal excludes later events → raw evidence survives and a closed earlier window can prove zero', () => {
  const builder = kill(closure(terminal(hunt(), 9), { throughRound: 9 }));
  const result = evaluate(builder);
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'A'), 0);
  assert.equal(result.effects.every(row => row.kind === 'note'), true);
  assert.equal(builder.activeFactRecords('kill').find(row => row.id === 'kill:B').key.gameRound, 10);
});

test('wolf production fact command: conflicting terminal and nonlethal kill values are not accepted physical facts', () => {
  const builder = hunt(), before = builder.persisted();
  assert.throws(() => builder.record('game.terminal', { kind: 'rules' }, { gameRound: null, state: 'conflict' }),
    error => error.status === 400);
  assert.throws(() => builder.record('kill', { victimId: 'B', gameRound: 10 }, { killerId: 'A', lethal: false }),
    error => error.status === 400);
  assert.deepEqual(builder.persisted(), before);
});

// 原公共来源表的三种来源：保留原标题、真实声明与该动物实际积分断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score wolf/${source}: validated declarations and facts → settlement`, () => {
    const rules = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('wolf', source, { ruleSet: rules });
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { ...{ targetIds: ['D', 'E', 'F'] }, ...(source === 'copy' ? { mode: 'use' } : {}) },
      { id: 'use:wolf', stage: 'pre' });
    // 公共原例中 D 在第 12 回合真实死亡；更正夹具基础时点后写同一物理击杀。
    s.revise('fact:eliminationRound:{"playerId":"D"}', { playerId: 'D' }, { gameRound: 12 });
    s.record('kill', { victimId: 'D', gameRound: 12 },
      { killerId: 'A', lethal: true, alivePlayerIds: ids.filter(id => id !== 'D') });
    s.record('kill.coverage', { playerId: 'A', metric: 'kills', fromRound: 1, throughRound: 20 },
      { closed: true, complete: true, noTrigger: false }, { id: 'coverage:A:kills' });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 7, `wolf/${source} final score`);
  });
}

// 成就最低层：已确认归档DTO的真击杀集合，不重算规则分数。
test('wolf归档成就：三名不同指定目标均在有效窗口真击杀才授予', () => {
  const declaration = submittedUse({ id: 'archive-wolf', playerId: 'A', animalKey: 'wolf', payload: { targetIds: ['B', 'C', 'D'] } });
  const events = ['B', 'C', 'D'].map((victimId, index) => ({ id: `archive-kill-${index}`, killerId: 'A',
    victimId, gameRound: 9 + index, lethal: true }));
  const context = { snapshot: buildRoom({ live: { confirmedAt: '2026-11-13T00:00:00.000Z' } }),
    results: new Map(roster.map(playerId => [playerId, { playerId }])), declaration,
    instance: { instanceId: 'native-wolf', subject: 'A', origin: 'native' }, review: { id: declaration.id, status: 'approved' },
    data: declaration.payload, state: { effectStartRound: 9 }, ownerName: 'ArchiveWolf',
    helpers: { combatEvents: events, readers: { finishedGameRoundFor: () => 11 } } };
  assert.deepEqual(wolf.achievements.forUse(context), [{ name: 'ArchiveWolf', id: 'jungle_king_wolf' }]);
  for (const combatEvents of [events.slice(0, 2), events.map((event, index) => index ? event : { ...event, lethal: false }),
    events.map((event, index) => index ? event : { ...event, gameRound: 8 })]) {
    assert.deepEqual(wolf.achievements.forUse({ ...context, helpers: { ...context.helpers, combatEvents } }), []);
  }
  assert.deepEqual(wolf.achievements.forUse({ ...context, data: { targetIds: ['B', 'B', 'D'] } }), []);
});
