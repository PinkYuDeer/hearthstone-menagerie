import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import chameleon from '#server/engine/rules/animals/chameleon.mjs';
import deer from '#server/engine/rules/animals/deer.mjs';
import mouse from '#server/engine/rules/animals/mouse.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import dog from '#server/engine/rules/animals/dog.mjs';
import rooster from '#server/engine/rules/animals/rooster.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { ROOM_COMMANDS } from '#server/engine/room/commands/rooms.mjs';
import { DRAFT_COMMANDS } from '#server/engine/room/commands/draft.mjs';
import { PREGAME_COMMANDS } from '#server/engine/room/commands/pregame.mjs';
import { createAbilitySelectionCommands } from '#server/engine/room/commands/ability-selection.mjs';
import { drawSelectionOptions, resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import { projectPublicRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

const animals = [chameleon, deer, mouse, parrot, bear, dog, rooster, skunk];
const rules = createRuleSet(animals, { facts: FACT_DEFINITIONS, constraints: CONSTRAINT_DEFINITIONS });
const confirmed = (chosenAnimalKey, actorType = 'player') => ({ animalKey: 'chameleon', actorType,
  options: ['deer', 'dog', 'rooster', 'parrot'], chosenAnimalKey, status: 'confirmed', history: [] });
function fixture({ native = 'chameleon' } = {}) {
  let clock = Date.parse('2026-11-13T00:00:00.000Z'), sequence = 0, calls = 0, selecting = false, drawIndex = 0, pool;
  const randomInt = max => {
    calls++;
    if (!selecting) return max - 1;
    if (drawIndex % 3 === 0) pool = animals.filter(row => row !== chameleon).toSorted((a, b) => a.catalog.id - b.catalog.id).map(row => row.key);
    const index = pool.indexOf(['deer', 'parrot', 'dog'][drawIndex++ % 3]); pool.splice(index, 1); return index;
  };
  const options = { ruleSet: rules, derive: (_set, room) => deriveScores(rules, room),
    now: () => new Date(clock).toISOString(), randomInt, joinCodeRandomInt: max => max - 1,
    id: () => `chameleon-event-${++sequence}`, assignFirstRoundDraw(room) {
      room.players.forEach((player, index) => { room.current.records.draft.picks[player.id] = index === 0 ? native : index === 1 ? 'parrot' : 'mouse'; });
    }, commands: [...ROOM_COMMANDS, ...DRAFT_COMMANDS, ...PREGAME_COMMANDS, ...createAbilitySelectionCommands({ animals })] };
  const engine = new RoomEngine({}, options), judge = engine.createSession({ role: 'judge', name: 'FormJudge#1001' });
  const created = engine.createRoom(judge.token, { title: 'Actual chameleon', plannedRounds: 1 }), players = [];
  const raw = () => engine.storedRoom(created.id);
  const act = (type, payload = {}, actor = judge) => engine.action(created.id, actor.token, { type, revision: engine.roomRevision(created.id), ...payload });
  for (let seat = 1; seat <= 8; seat++) {
    const player = engine.createSession({ role: 'player', name: `FormPlayer${seat}#1001` }); players.push(player); act('join', { seat }, player);
  }
  act('draw'); clock += 10_000; act('advance'); selecting = true;
  const ownerId = raw().players.find(player => player.seat === 1).id;
  return { engine, judge, players, created, ownerId, act, raw, options, calls: () => calls };
}
const selectedScenario = (chosen = 'deer', matchRound = 2) => {
  const s = scenario({ ruleSet: rules, matchRound }).players().rankings(['B', 'C', 'D', 'E', 'F', 'G', 'A', 'H'])
    .pick('A', 'chameleon').record('game.terminal', { kind: 'rules' }, { gameRound: 12 }, { id: 'end' });
  s.input.current.records.draft.abilitySelections = { A: confirmed(chosen) }; return s;
};

test('chameleon catalog: unchanged original id34/1107, exact licensed original photo and private generic registrations', () => {
  assert.equal(chameleon.status, 'released'); assert.equal(chameleon.catalog.id, 34);
  assert.equal(chameleon.catalog.changedVersion, '1107');
  assert.deepEqual(chameleon.selection, { count: 3, excludeSelf: true, ignoreBans: true });
  assert.equal(chameleon.registrations.every(row => ['owner_private', 'judge'].includes(row.visibility)), true);
  assert.equal(chameleon.interactions.reflection, 'none'); assert.equal(chameleon.catalog.photo.license, 'CC BY-SA 4.0');
  assert.equal(createHash('sha256').update(readFileSync(new URL('../../../../../main/web/assets/animal-photos/chameleon.webp', import.meta.url))).digest('hex'),
    '4194189d25bd04596c92ed1099fc82dc4167df1c9e78d5347589ec6a7a013a7a');
});

test('chameleon pool: three distinct released forms exclude only self, ignoring BAN and already-selected animals', () => {
  const pool = [chameleon, deer, mouse, bear], room = { current: { records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: { ...createDraftRecords(),
    bans: { judge: ['deer', 'bear'] }, picks: { B: 'mouse' } } } } };
  assert.deepEqual(drawSelectionOptions(chameleon, pool, () => 0, room), ['deer', 'mouse', 'bear'].toSorted((a, b) =>
    pool.find(row => row.key === a).catalog.id - pool.find(row => row.key === b).catalog.id));
  assert.throws(() => drawSelectionOptions(chameleon, [chameleon, deer, mouse], () => 0, room), { status: 409 });
});

test('chameleon actual commands: lock once across refresh/reconnect, owner proposes, judge confirms, form is private until settlement', () => {
  const f = fixture(), before = f.calls();
  f.act('prepare_animal_choice', { ownerId: f.ownerId }, f.players[0]);
  assert.equal(f.calls() - before, 3);
  const record = f.raw().current.records.draft.abilitySelections[f.ownerId];
  assert.deepEqual(record.options, ['deer', 'parrot', 'dog']);
  const revision = f.raw().meta.revision, calls = f.calls();
  f.act('prepare_animal_choice', { ownerId: f.ownerId }, f.players[0]);
  assert.equal(f.raw().meta.revision, revision); assert.equal(f.calls(), calls);
  assert.throws(() => f.act('choose_animal_form', { ownerId: f.ownerId, animalKey: 'deer' }, f.players[1]), { status: 403 });
  assert.throws(() => f.act('choose_animal_form', { ownerId: f.ownerId, animalKey: '' }, f.players[0]), { status: 409 });
  f.act('choose_animal_form', { ownerId: f.ownerId, animalKey: 'deer' }, f.players[0]);
  assert.equal(resolveSelectedAbility(f.raw(), { playerId: f.ownerId }, { animals }), null);
  assert.throws(() => f.act('confirm_animal_form', { ownerId: f.ownerId }, f.players[0]), { status: 403 });
  f.act('confirm_animal_form', { ownerId: f.ownerId });
  assert.equal(f.raw().current.records.draft.picks[f.ownerId], 'chameleon');
  assert.equal(f.raw().current.records.draft.abilitySelections[f.ownerId].history.length, 2);
  assert.equal(resolveSelectedAbility(f.raw(), { playerId: f.ownerId }, { animals }), 'deer');
  assert.deepEqual(projectPublicRoom(f.raw(), { playerId: f.raw().players[1].id }, undefined, rules).current.abilitySelections, {});
  assert.ok(projectPublicRoom(f.raw(), { playerId: f.ownerId }, undefined, rules).current.abilitySelections[f.ownerId]);
  assert.ok(projectPublicRoom(f.raw(), { isJudge: true }, undefined, rules).current.abilitySelections[f.ownerId]);
  const restored = new RoomEngine(f.engine.serialize(), f.options).storedRoom(f.created.id);
  assert.deepEqual(restored.current.records.draft.abilitySelections[f.ownerId], f.raw().current.records.draft.abilitySelections[f.ownerId]);
  assert.ok(projectPublicRoom({ ...restored, meta: { ...restored.meta, phase: 'settlement' } }, undefined, undefined, rules).current.abilitySelections[f.ownerId]);
});

test('chameleon actual first-game God choice: available unbound, judge only, host cannot see it, confirmed form keeps round9 window', () => {
  const f = fixture({ native: 'deer' }); f.act('choose_god_role', { animalKey: 'chameleon' });
  const godId = f.raw().roster.god.id;
  assert.equal(f.raw().current.god.boundPlayerId ?? null, null);
  assert.throws(() => f.act('prepare_animal_choice', { ownerId: godId }, f.players[0]), { status: 403 });
  f.act('prepare_animal_choice', { ownerId: godId });
  f.act('confirm_animal_form', { ownerId: godId, animalKey: 'dog' });
  assert.equal(resolveSelectedAbility(f.raw(), { actorType: 'god', ownerId: godId }, { animals }), 'dog');
  assert.equal(f.raw().current.records.draft.godAnimalKey, 'chameleon');
  assert.deepEqual(projectPublicRoom(f.raw(), { playerId: f.ownerId }, undefined, rules).current.abilitySelections, {});
  assert.ok(projectPublicRoom(f.raw(), { isJudge: true }, undefined, rules).current.abilitySelections[godId]);
});

test('chameleon selected mouse inherits bear immunity and actual skunk reflection, never reflecting the selection itself', () => {
  const immune = selectedScenario('parrot');
  immune.input.current.records.draft.abilitySelections.A = { ...confirmed('mouse'), options: ['mouse', 'deer', 'dog'] };
  immune.pick('C', 'bear');
  assert.throws(() => immune.request('A', { targetId: 'C' }, { stage: 'pre' }), { status: 409 });
  const s = selectedScenario('deer'); s.input.current.records.draft.abilitySelections.A = { ...confirmed('mouse'), options: ['mouse', 'deer', 'dog'] };
  s.pick('D', 'skunk').request('D', { targetId: 'E' }, { id: 'reflect', stage: 'pre' })
    .request('A', { targetId: 'E' }, { id: 'swap', stage: 'pre' });
  const result = runPipeline(s.build(rules)), effect = result.effects.find(row => row.source.animalKey === 'mouse' && row.recipient === 'E');
  assert.equal(effect.reflected, true); assert.equal(effect.source.selectedAnimalKey, 'chameleon');
  assert.equal(result.effects.some(row => row.source.animalKey === 'chameleon'), false);
});

test('chameleon native selected declaration: actual deer schema/limits and score, immutable public identity and selected source', () => {
  const s = selectedScenario();
  assert.throws(() => s.request('A', {}, { stage: 'pre' }));
  s.request('A', { targetId: 'B' }, { id: 'link', stage: 'pre' });
  assert.throws(() => s.request('A', { targetId: 'C' }, { id: 'twice', stage: 'pre' }), { status: 409 });
  const result = runPipeline(s.build(rules)), scores = result.effects.filter(row => row.kind === 'score' && row.source.animalKey === 'deer');
  assert.deepEqual(scores.map(row => [row.recipient, row.delta]), [['A', 7]]);
  assert.equal(scores[0].source.selectedAnimalKey, 'chameleon'); assert.equal(scores[0].source.origin, 'native');
  assert.equal(s.input.current.records.draft.picks.A, 'chameleon'); assert.equal(declarationUses(s.input)[0].animalKey, 'chameleon');
  assert.equal(result.effects.some(row => row.source.animalKey === 'chameleon'), false);
});

test('chameleon actual parrot copies confirmed form directly, and neither donor nor selected provider may change after use', () => {
  const f = fixture(); f.act('prepare_animal_choice', { ownerId: f.ownerId }, f.players[0]);
  f.act('confirm_animal_form', { ownerId: f.ownerId, animalKey: 'deer' });
  f.act('request_skill', { kind: 'copy', payload: { targetId: f.ownerId } }, f.players[1]);
  const copy = declarationUses(f.raw()).find(row => row.kind === 'copy');
  assert.equal(copy.payload.copiedAnimalKey, 'deer');
  assert.throws(() => f.act('confirm_animal_form', { ownerId: f.ownerId, animalKey: 'dog' }), { status: 409 });
  const g = fixture(); g.act('prepare_animal_choice', { ownerId: g.ownerId }, g.players[0]);
  g.act('confirm_animal_form', { ownerId: g.ownerId, animalKey: 'parrot' });
  g.act('request_skill', { kind: 'copy', payload: { targetId: g.raw().players[2].id } }, g.players[0]);
  g.act('request_skill', { kind: 'use', payload: { targetId: g.raw().players[3].id } }, g.players[0]);
  const uses = declarationUses(g.raw()).filter(row => row.playerId === g.ownerId);
  assert.equal(uses[1].payload.copiedAnimalKey, 'mouse'); assert.equal(uses[1].sourceUseId, uses[0].id);
  assert.equal(uses.every(row => row.animalKey === 'chameleon'), true);
});

test('chameleon first-game God: may select before binding, confirmed passive form starts at round9 without native identity or extra score', () => {
  const s = selectedScenario('deer', 1).god('chameleon', { bind: 'C' });
  s.input.current.records.draft.abilitySelections.god = confirmed('dog', 'god');
  s.request('A', { targetId: 'B' }, { stage: 'pre' });
  for (const gameRound of [8, 9]) s.record('survival.killable', { playerId: 'C', gameRound },
    { opponentId: 'D', killable: true, survived: true, hasIceBlock: false }, { id: `surv:${gameRound}` });
  s.record('eliminationRound', { playerId: 'C' }, { gameRound: 12 }, { id: 'death:C' })
    .record('kill.coverage', { playerId: 'C', metric: 'survival', fromRound: 1, throughRound: 12 },
      { closed: true, complete: true, noTrigger: false }, { id: 'coverage:C' });
  const result = runPipeline(s.build(rules));
  const scores = result.effects.filter(row => row.source.animalKey === 'dog' && row.kind === 'score');
  assert.deepEqual(scores.map(row => row.round), [9]); assert.equal(scores[0].source.origin, 'symbiosis');
  assert.equal(scores[0].source.ownerId, 'god'); assert.equal(scores[0].source.selectedAnimalKey, 'chameleon');
  assert.equal(s.input.current.records.draft.godAnimalKey, 'chameleon');
});

test('chameleon rooster achievement: actual positive four virtues qualify only faux for native form and confirmed God form', () => {
  const trace = ['文', '武', '勇', '仁'].map(virtue => ({ animalKey: 'rooster', requestId: 'virtues', playerId: 'A', sourceId: 'A',
    actorType: 'player', label: `五德·${virtue}`, delta: 1 }));
  const round = { records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: { ...createDraftRecords(), picks: { A: 'chameleon' },
    abilitySelections: { A: confirmed('rooster') } } }, results: [{ playerId: 'A', rank: 1, trace }] };
  const ctx = { room: {}, round, players: new Map([['A', { name: 'Chameleon' }]]), helpers: {
    definition: key => animals.find(row => row.key === key), rawTrace: result => result.trace,
    traceEntryAllowed: () => true, positive: value => value > 0, nameOf: value => value,
  } };
  assert.deepEqual(rooster.achievements.perRound(ctx), [{ name: 'Chameleon', id: 'faux_five_virtues_rooster' }]);
  round.records.draft.godAnimalKey = 'chameleon';
  round.godResult = { boundPlayerId: 'A', playerId: 'G', borrowedAnimalKey: 'chameleon', judgeName: 'God' };
  round.records.draft.abilitySelections.G = confirmed('rooster', 'god'); trace.forEach(row => { row.actorType = 'god'; });
  assert.deepEqual(rooster.achievements.perRound(ctx), [{ name: 'God', id: 'faux_five_virtues_rooster' }]);
  round.records.draft.abilitySelections.G.status = 'pending'; assert.deepEqual(rooster.achievements.perRound(ctx), []);
  round.records.draft.abilitySelections.G.status = 'confirmed'; trace[0].delta = 0; assert.deepEqual(rooster.achievements.perRound(ctx), []);
  trace[0].delta = 1; round.results[0].rank = 8; assert.deepEqual(rooster.achievements.perRound(ctx), []);
  assert.equal(round.records.draft.picks.A, 'chameleon', 'the original identity remains available for generic eighth-place achievements');
});
