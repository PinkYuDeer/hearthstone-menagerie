import test from 'node:test';
import assert from 'node:assert/strict';
import dungBeetle from '#server/engine/rules/animals/dung-beetle.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const registration = dungBeetle.registrations.find(row => row.id === 'ballot');
function fixture({ source = 'native', tier = 3, yes = 3, matchRound = 2, death = 20, ranks = ids,
  opponents = [], withVotes = true } = {}) {
  const rules = createRuleSet([dungBeetle, ...(source === 'copy' ? [parrot] : []), ...opponents], { facts: FACT_DEFINITIONS });
  const builder = scenario({ id: 'beetle-case', matchRound, ruleSet: rules }).players(ids).rankings(ranks)
    .record('game.terminal', { kind: 'rules' }, { gameRound: 20 });
  if (source === 'native') builder.pick('A', 'dung-beetle');
  else if (source === 'copy') builder.pick('B', 'dung-beetle').pick('A', 'parrot')
    .copy('A', 'B', { id: 'grant', status: 'approved' });
  else builder.god('dung-beetle', { bind: 'A' });
  builder.declare(source === 'god' ? 'god' : 'A', { tavernTier: tier }, { id: 'beetle-use', status: 'approved' });
  for (const [index, playerId] of ranks.entries()) builder.record('placement.final', { playerId }, { rank: index + 1 });
  if (death !== null) builder.record('eliminationRound', { playerId: 'A' }, { gameRound: death });
  const room = structuredClone(builder.productRoom());
  room.god ??= { id: 'God' };
  if (source === 'god') room.god.id = 'god';
  const origin = source === 'god' ? 'symbiosis' : source;
  const instanceId = instanceIdFor(origin, source === 'god' ? 'god' : 'A', 'dung-beetle');
  const scope = { roomId: room.id, roomRound: room.roundNumber, attemptId: null, gameUuid: null };
  const voters = [{ kind: 'god', id: room.god.id }, ...ranks.slice(0, 4).map(id => ({ kind: 'player', id }))];
  const vote = (participant, value, index, supersedesId = null) => ({ id: `vote-${index}`, instanceId, useId: 'beetle-use',
    animalKey: 'dung-beetle', registrationId: 'ballot', participant,
    scope, basis: { voterKind: participant.kind, voterId: participant.id }, payload: { vote: value },
    actor: { role: 'judge', id: 'judge', name: 'Judge' }, recordedAt: '2026-11-13T00:00:00.000Z', supersedesId });
  room.current.abilityInputs = withVotes ? voters.map((participant, index) => vote(participant, index < yes, index)) : [];
  return { room, rules, instanceId, scope, voters, vote, builder };
}
const ownEffects = value => value.effects.filter(effect => effect.kind === 'score' && effect.source.animalKey === 'dung-beetle');
const scores = value => ['vote', 'tier'].map(slot => ownEffects(value).find(effect => effect.key.includes(`:${slot}:`))?.delta);
function correctRankings(room, ranks) {
  room.current.physicalRankings = [...ranks];
  room.current.rankings = [...ranks];
  room.current.ruleFacts = room.current.ruleFacts.filter(row => row.kind !== 'placement.final' || ranks.includes(row.key.playerId));
  for (const row of room.current.ruleFacts.filter(row => row.kind === 'placement.final')) row.value = { rank: ranks.indexOf(row.key.playerId) + 1 };
}

test('dung-beetle native/copy/symbiosis: five named votes plus terminal tier emit two independent original score values', () => {
  for (const source of ['native', 'copy', 'god']) for (const [yes, tier, expected] of [
    [4, 3, [2, 1.5]], [2, 5, [0, 0.5]], [1, 6, [-1.5, 0]],
  ]) {
    const f = fixture({ source, yes, tier });
    const result = deriveScores(f.rules, f.room), effects = ownEffects(result).filter(effect => effect.source.useId === 'beetle-use');
    assert.equal(result.settlement.state, 'ready');
    assert.deepEqual(scores(result), expected);
    assert.ok(effects.every(effect => effect.recipient === 'A'));
    assert.ok(effects.every(effect => effect.source.origin === (source === 'god' ? 'symbiosis' : source)));
  }
});

test('dung-beetle missing votes and incomplete rankings remain needs, never a zero-vote penalty or a finished settlement', () => {
  const f = fixture({ withVotes: false });
  let result = deriveScores(f.rules, f.room);
  assert.notEqual(result.settlement.state, 'ready');
  assert.equal(ownEffects(result).length, 0);
  assert.equal(result.needs.filter(row => row.query.kind === 'ability.input').length, 5);
  f.room.current.abilityInputs = f.voters.map((participant, index) => f.vote(participant, true, index));
  f.room.current.abilityInputs[4].payload.vote = null;
  result = deriveScores(f.rules, f.room);
  assert.equal(result.needs.filter(row => row.query.kind === 'ability.input').length, 1);
  correctRankings(f.room, ids.slice(0, 7));
  result = deriveScores(f.rules, f.room);
  assert.notEqual(result.settlement.state, 'ready');
  assert.equal(ownEffects(result).length, 0);
});

test('dung-beetle audit: latest changed vote wins; top-four swaps keep eligibility and a replacement loses only the former voter slot', () => {
  const f = fixture({ yes: 2 });
  const first = f.room.current.abilityInputs[4];
  f.room.current.abilityInputs.push(f.vote(first.participant, true, 'changed', first.id));
  let result = deriveScores(f.rules, f.room);
  assert.equal(scores(result)[0], 2);
  assert.equal(f.room.current.abilityInputs[4].payload.vote, false);
  correctRankings(f.room, ['D', 'B', 'C', 'A', 'E', 'F', 'G', 'H']);
  result = deriveScores(f.rules, f.room);
  assert.equal(scores(result)[0], 2);
  correctRankings(f.room, ['E', 'B', 'C', 'A', 'D', 'F', 'G', 'H']);
  result = deriveScores(f.rules, f.room);
  assert.equal(result.needs.filter(row => row.query.kind === 'ability.input').length, 1);
  f.room.current.abilityInputs.push(f.vote({ kind: 'player', id: 'E' }, true, 'replacement'));
  result = deriveScores(f.rules, f.room);
  assert.equal(result.settlement.state, 'ready');
  f.room.god.id = 'new-god';
  result = deriveScores(f.rules, f.room);
  assert.equal(result.needs.filter(row => row.query.kind === 'ability.input').length, 1);
});

test('dung-beetle authority: current finalists self-vote while judges can record God and any finalist, never an ineligible identity', () => {
  const f = fixture();
  const instance = { subject: 'A', grantWindow: { from: 1 } };
  const context = { room: f.room, instance, actor: { role: 'player', playerId: 'A' }, participant: { kind: 'player', id: 'A' } };
  assert.equal(registration.authorize({ vote: true }, context), true);
  assert.equal(registration.authorize({ vote: true }, { ...context, participant: { kind: 'player', id: 'B' } }), false);
  assert.equal(registration.authorize({ vote: true }, { ...context, participant: { kind: 'god', id: f.room.god.id } }), false);
  const judge = { ...context, actor: { role: 'judge' } };
  assert.equal(registration.authorize({ vote: false }, { ...judge, participant: { kind: 'god', id: f.room.god.id } }), true);
  assert.equal(registration.authorize({ vote: false }, { ...judge, participant: { kind: 'player', id: 'D' } }), true);
  assert.equal(registration.authorize({ vote: false }, { ...judge, participant: { kind: 'player', id: 'H' } }), false);
  assert.equal(registration.visibility, 'public');
  assert.deepEqual(registration.basis(context), { voterKind: 'player', voterId: 'A' });
});

test('dung-beetle delayed God: pre-entry death disables the entire ability without votes, but round-nine death still requires them', () => {
  const early = fixture({ source: 'god', matchRound: 1, death: 8, withVotes: false });
  correctRankings(early.room, []);
  const result = deriveScores(early.rules, early.room);
  assert.equal(ownEffects(result).length, 0);
  assert.equal(result.needs.filter(row => row.source?.animalKey === 'dung-beetle').length, 0);
  const boundary = fixture({ source: 'god', matchRound: 1, death: 9, withVotes: false });
  assert.equal(deriveScores(boundary.rules, boundary.room).needs.filter(row => row.query.kind === 'ability.input').length, 5);
  const missingDeath = fixture({ source: 'god', matchRound: 1, death: null, ranks: ['B', 'A', ...ids.slice(2)] });
  assert.ok(deriveScores(missingDeath.rules, missingDeath.room).needs.some(row => row.query.kind === 'eliminationRound'));
  const missingEndpoint = fixture({ death: null });
  missingEndpoint.room.current.ruleFacts = missingEndpoint.room.current.ruleFacts.filter(row => row.kind !== 'game.terminal');
  assert.ok(deriveScores(missingEndpoint.rules, missingEndpoint.room).needs.some(row => row.query.kind === 'game.terminal'));
});

test('dung-beetle declaration and interactions: terminal tier bounds are real schema input; armor and reflection process the two scores independently', () => {
  const declaration = tier => {
    const rules = createRuleSet([dungBeetle], { facts: FACT_DEFINITIONS });
    return scenario({ ruleSet: rules }).players(ids).pick('A', 'dung-beetle')
      .request('A', { tavernTier: tier }, { id: 'tier-use', stage: 'post' });
  };
  for (const tier of [0, 7, 2.5]) assert.throws(() => declaration(tier), { status: 400 });
  for (const tier of [1, 6]) assert.equal(declaration(tier).persisted().current.skills[0].payload.tavernTier, tier);
  const armored = fixture({ opponents: [turtle] });
  armored.room.god = { id: 'God' };
  armored.room.current.god = { borrowedAnimalKey: 'turtle', boundPlayerId: 'A', effectStartRound: 1 };
  assert.deepEqual(scores(deriveScores(armored.rules, armored.room)), [1, 0.75]);
  const reflected = fixture({ opponents: [skunk] });
  reflected.room.current.picks.C = 'skunk';
  reflected.room.current.skills.push({ id: 'reflection', animalKey: 'skunk', playerId: 'C', kind: 'use', status: 'approved',
    payload: { targetId: 'A' } });
  assert.deepEqual(scores(deriveScores(reflected.rules, reflected.room)), [-2, -1.5]);
});
