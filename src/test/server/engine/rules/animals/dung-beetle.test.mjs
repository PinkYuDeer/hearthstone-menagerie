import { stored, setStored } from '#test/server/support/room-builder.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import dungBeetle from '#server/engine/rules/animals/dung-beetle.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { ANIMAL_INPUT_COMMANDS } from '#server/engine/room/commands/animal-inputs.mjs';
import { projectRoom } from '#server/engine/room/projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const registration = dungBeetle.registrations.find(row => row.id === 'ballot');
function fixture({ source = 'native', tier = 3, yes = 3, matchRound = 2, death = null, ranks = ids,
  opponents = [], withVotes = true, godAnimal = null, reflection = false } = {}) {
  const rules = createRuleSet([dungBeetle, ...(source === 'copy' ? [parrot] : []), ...opponents], { facts: FACT_DEFINITIONS });
  const builder = scenario({ id: 'beetle-case', matchRound, ruleSet: rules }).players(ids)
    .rankings(ranks).record('game.terminal', { kind: 'rules' }, { gameRound: 20 });
  if (source === 'native') builder.pick('A', 'dung-beetle');
  else if (source === 'copy') builder.pick('B', 'dung-beetle').pick('A', 'parrot')
    .request('A', { mode: 'copy', targetId: 'B' }, { id: 'grant', stage: 'pre' });
  else builder.god('dung-beetle', { bind: 'A' });
  if (godAnimal) builder.god(godAnimal, { bind: 'A', fromRound: 1 });
  if (reflection) builder.pick('C', 'skunk').request('C', { targetId: 'A' }, { id: 'reflection', stage: 'pre' });
  builder.request(source === 'god' ? 'god' : 'A', { tavernTier: tier, ...(source === 'copy' ? { mode: 'use' } : {}) },
    { id: 'beetle-use', stage: 'post' });
  // A champion has no elimination; terminal time is its endpoint. Death cases use non-champion rankings.
  if (death !== null) builder.record('eliminationRound', { playerId: 'A' }, { gameRound: death });
  const origin = source === 'god' ? 'symbiosis' : source;
  const instanceId = instanceIdFor(origin, source === 'god' ? 'god' : 'A', 'dung-beetle');
  const room = structuredClone(builder.productRoom());
  setStored(room, 'phase', 'postgame');
  if (!stored(room).god) setStored(room, 'god', { id: 'God' });
  const scope = { roomId: room.id, roomRound: stored(room).game, attemptId: null, gameUuid: null };
  const f = { room, rules, instanceId, scope, builder };
  // The registration consumes the executor's projected rankings, never a hand-authored authority list.
  stored(room).live.rankings = projectRoom(room, deriveScores(rules, room))['current.rankings'];
  f.voters = [{ kind: 'god', id: stored(room).god.id }, ...ranks.slice(0, 4).map(id => ({ kind: 'player', id }))];
  if (withVotes) for (const [index, participant] of f.voters.entries()) recordVote(f, participant, index < yes);
  return f;
}
const ownEffects = value => value.effects.filter(effect => effect.kind === 'score' && effect.source.animalKey === 'dung-beetle');
const scores = value => ['vote', 'tier'].map(slot => ownEffects(value).find(effect => effect.key.includes(`:${slot}:`))?.delta);
function recordVote(f, participant, vote) {
  const command = ANIMAL_INPUT_COMMANDS.find(row => row.type === 'record_animal_input');
  const index = stored(f.room).facts.abilityInputs?.length ?? 0;
  const ctx = { options: { ruleSet: f.rules }, scope: f.scope, at: '2026-11-13T00:00:00.000Z',
    actor: { role: 'judge', id: 'judge', name: 'Judge' }, id: () => `vote-${index}` };
  const payload = { type: command.type, instanceId: f.instanceId, useId: 'beetle-use', registrationId: 'ballot',
    participant, payload: { vote } };
  command.validate(f.room, payload, ctx);
  const { patch } = command.write(f.room, payload, ctx);
  stored(f.room).facts.abilityInputs = patch['current.records.facts.abilityInputs'];
  return stored(f.room).facts.abilityInputs.at(-1);
}
function correctRankings(f, ranks) {
  // Corrections go through the real ledger and keep original records/history.
  for (const record of f.builder.activeFactRecords('placement.final')) {
    if (ranks.includes(record.key.playerId)) f.builder.revise(record.id, record.key,
      { rank: ranks.indexOf(record.key.playerId) + 1 });
    else f.builder.withdraw(record.id);
  }
  const recorded = f.builder.productRoom();
  stored(f.room).facts.entries = structuredClone(stored(recorded).facts.entries);
  stored(f.room).receipts.ruleFactOperations = structuredClone(stored(recorded).receipts.ruleFactOperations);
  stored(f.room).live.rankings = projectRoom(f.room, deriveScores(f.rules, f.room))['current.rankings'];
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
  for (const participant of f.voters.slice(0, 4)) recordVote(f, participant, true);
  // Detached corrupt-reader input: the production schema correctly refuses a non-boolean vote.
  assert.throws(() => recordVote(f, f.voters[4], null), { status: 400 });
  const damaged = structuredClone(f.room);
  stored(damaged).facts.abilityInputs.push({ ...stored(damaged).facts.abilityInputs[0], participant: f.voters[4],
    basis: { voterKind: f.voters[4].kind, voterId: f.voters[4].id }, payload: { vote: null } });
  result = deriveScores(f.rules, damaged);
  assert.equal(result.needs.filter(row => row.query.kind === 'ability.input').length, 1);
  correctRankings(f, ids.slice(0, 7));
  result = deriveScores(f.rules, f.room);
  assert.notEqual(result.settlement.state, 'ready');
  assert.equal(ownEffects(result).length, 0);
});

test('dung-beetle audit: latest changed vote wins; top-four swaps keep eligibility and a replacement loses only the former voter slot', () => {
  const f = fixture({ yes: 2 });
  const first = stored(f.room).facts.abilityInputs[4];
  const changed = recordVote(f, first.participant, true);
  assert.equal(changed.supersedesId, first.id);
  let result = deriveScores(f.rules, f.room);
  assert.equal(scores(result)[0], 2);
  assert.equal(stored(f.room).facts.abilityInputs[4].payload.vote, false);
  correctRankings(f, ['D', 'B', 'C', 'A', 'E', 'F', 'G', 'H']);
  result = deriveScores(f.rules, f.room);
  assert.equal(scores(result)[0], 2);
  correctRankings(f, ['E', 'B', 'C', 'A', 'D', 'F', 'G', 'H']);
  result = deriveScores(f.rules, f.room);
  assert.equal(result.needs.filter(row => row.query.kind === 'ability.input').length, 1);
  recordVote(f, { kind: 'player', id: 'E' }, true);
  result = deriveScores(f.rules, f.room);
  assert.equal(result.settlement.state, 'ready');
  // Detached identity-reader input: an unrelated God cannot inherit the previous participant's vote.
  const replaced = structuredClone(f.room);
  stored(replaced).god.id = 'new-god';
  result = deriveScores(f.rules, replaced);
  assert.equal(result.needs.filter(row => row.query.kind === 'ability.input').length, 1);
});

test('dung-beetle authority: current finalists self-vote while judges can record God and any finalist, never an ineligible identity', () => {
  const f = fixture();
  const instance = { instanceId: 'native:A:dung-beetle', subject: 'A', grantWindow: { from: 1 } };
  const mayVote = ctx => registration.participants(ctx).some(row => row.participant.id === ctx.participant.id
    && row.participant.kind === ctx.participant.kind) && registration.authorize(ctx);
  const context = { room: f.room, instance, actor: { role: 'player', playerId: 'A' }, participant: { kind: 'player', id: 'A' } };
  assert.equal(mayVote(context), true);
  assert.equal(mayVote({ ...context, participant: { kind: 'player', id: 'B' } }), false);
  assert.equal(mayVote({ ...context, participant: { kind: 'god', id: stored(f.room).god.id } }), false);
  const judge = { ...context, actor: { role: 'judge' } };
  assert.equal(mayVote({ ...judge, participant: { kind: 'god', id: stored(f.room).god.id } }), true);
  assert.equal(mayVote({ ...judge, participant: { kind: 'player', id: 'D' } }), true);
  assert.equal(mayVote({ ...judge, participant: { kind: 'player', id: 'H' } }), false);
  assert.equal(registration.visibility, 'public');
  assert.deepEqual(registration.basis(context), { voterKind: 'player', voterId: 'A' });
});

test('dung-beetle delayed God: pre-entry death disables the entire ability without votes, but round-nine death still requires them', () => {
  const early = fixture({ source: 'god', matchRound: 1, death: 8, ranks: ['B', 'A', ...ids.slice(2)], withVotes: false });
  correctRankings(early, []);
  const result = deriveScores(early.rules, early.room);
  assert.equal(ownEffects(result).length, 0);
  assert.equal(result.needs.filter(row => row.source?.animalKey === 'dung-beetle').length, 0);
  const boundary = fixture({ source: 'god', matchRound: 1, death: 9, ranks: ['B', 'A', ...ids.slice(2)], withVotes: false });
  assert.equal(deriveScores(boundary.rules, boundary.room).needs.filter(row => row.query.kind === 'ability.input').length, 5);
  const missingDeath = fixture({ source: 'god', matchRound: 1, death: null, ranks: ['B', 'A', ...ids.slice(2)] });
  assert.ok(deriveScores(missingDeath.rules, missingDeath.room).needs.some(row => row.query.kind === 'eliminationRound'));
  const missingEndpoint = fixture({ death: null });
  for (const row of missingEndpoint.builder.activeFactRecords('game.terminal')) missingEndpoint.builder.withdraw(row.id);
  stored(missingEndpoint.room).facts.entries = structuredClone(stored(missingEndpoint.builder.productRoom()).facts.entries);
  assert.ok(deriveScores(missingEndpoint.rules, missingEndpoint.room).needs.some(row => row.query.kind === 'game.terminal'));
});

test('dung-beetle declaration and interactions: tier bounds are schema input; bear, armor, reflection treat the two scores apart', () => {
  const declaration = tier => {
    const rules = createRuleSet([dungBeetle], { facts: FACT_DEFINITIONS });
    return scenario({ ruleSet: rules }).players(ids).pick('A', 'dung-beetle')
      .request('A', { tavernTier: tier }, { id: 'tier-use', stage: 'post' });
  };
  for (const tier of [0, 7, 2.5]) assert.throws(() => declaration(tier), { status: 400 });
  for (const tier of [1, 6]) assert.equal(declarationUses(declaration(tier).persisted())[0].payload.tavernTier, tier);
  // 用户确认 2026-11-14：实际主体受巨型保护时，投票分和等级分各自免疫。
  const immune = fixture({ opponents: [bear], godAnimal: 'bear' });
  assert.deepEqual(scores(deriveScores(immune.rules, immune.room)), [0, 0]);
  const armored = fixture({ opponents: [turtle], godAnimal: 'turtle' });
  assert.deepEqual(scores(deriveScores(armored.rules, armored.room)), [1, 0.75]);
  const reflected = fixture({ opponents: [skunk], reflection: true });
  assert.deepEqual(scores(deriveScores(reflected.rules, reflected.room)), [-2, -1.5]);
});
