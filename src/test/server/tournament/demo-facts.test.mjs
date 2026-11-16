import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { demoCoverageMetrics, demoBoardNeeded, demoClockRound, demoClockPlan, demoFactPlan,
  demoOpeningFactPlan, demoTerminalPlan } from '#server/tournament/demo-facts.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { loadAnimal } from '#server/engine/rules/animal-registry.mjs';
import { DemoEngine, DemoController } from '#server/tournament/demo.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
// Pure plan inputs describe an isolated simulated stream, not an executable rule result.
function room({ picks = {}, declarations = [], facts = [], phase = 'playing', factInputs = {}, current = {} } = {}) {
  return { id: 'demo-facts-module', meta: { phase, revision: 9, gameNumber: 2 }, players: ids.map((id, index) => ({ id, seat: index + 1 })),
    current: { records: { decisions: { ...createDecisionRecords(), declarationReviews: declarations.map(row => row.review) }, declarations: { ...createDeclarationRecords(), uses: declarations.map(row => row.declaration) }, draft: { ...createDraftRecords(), picks } , facts: { ...createFactRecords(), entries: facts, physicalPlacements: [], eliminationRounds: {}, ...factInputs }},       combatEvents: [], battleReports: [], combatReports: [], damageReports: [], god: {}, ...current } };
}
const request = (animalKey, payload = {}, extra = {}) => {
  const declaration = submittedUse({ id: `use-${animalKey}`, animalKey, playerId: 'A', kind: 'use', payload, ...extra });
  return { declaration, review: { id: declaration.id, status: 'approved', reviewAuthority: 'human' } };
};

function metadataMetrics(animalKey) {
  const facts = new Map(FACT_DEFINITIONS.map(fact => [fact.kind, fact]));
  const seen = new Set(), metrics = new Set();
  const visit = kind => {
    if (seen.has(kind)) return;
    seen.add(kind);
    const fact = facts.get(kind);
    if (fact?.coverage) metrics.add(fact.coverage);
    for (const input of fact?.inputKinds ?? []) visit(input);
  };
  loadAnimal(animalKey).uses.forEach(visit);
  return [...metrics].sort();
}

test('demo fact coverage: uses and inputKinds closure select metadata metrics; approved copies use the actual donor', () => {
  const input = room({ picks: { A: 'parrot', B: 'goshawk', C: 'turtle' }, declarations: [
    request('parrot', { targetId: 'B', copiedAnimalKey: 'goshawk' }, { id: 'copy', kind: 'copy' }),
  ] });
  assert.deepEqual(demoCoverageMetrics(input, 'A').sort(), metadataMetrics('goshawk'));
  assert.deepEqual(demoCoverageMetrics(input, 'C'), []);
  assert.equal(demoBoardNeeded(input), false);
  input.current.records.draft.picks.D = 'spider';
  assert.ok(demoCoverageMetrics(input, 'C').includes('kills'), 'derived kill.cause/kill inputs require real table-wide proof');
  input.current.records.draft.picks.D = 'pufferfish';
  assert.equal(demoBoardNeeded(input), true);
  input.current.records.decisions.declarationReviews[0].status = 'rejected';
  assert.deepEqual(demoCoverageMetrics(input, 'A'), []);
});

test('demo clock: animal intents select latest physical lesson boundary and existing clock is revised, never mutated', () => {
  const input = room({ picks: { A: 'rabbit', B: 'lion' }, declarations: [
    request('rabbit', { gameRound: 3, effectiveRound: 4 }),
    request('lion', { gameRound: 10, effectiveRound: 11 }, { playerId: 'B' }),
  ] });
  const before = structuredClone(input);
  assert.equal(demoClockRound(input), 11);
  const first = demoClockPlan(input, 'isolated-judge', { mode: 'judge' });
  assert.equal(first.token, 'isolated-judge');
  assert.equal(first.payload.type, 'record_rule_fact');
  assert.equal(first.payload.kind, 'game.clock');
  assert.deepEqual(first.payload.value, { gameRound: 11, phase: 'recruit' });
  assert.equal(first.payload.revision, input.meta.revision);
  assert.deepEqual(input, before);
  input.current.records.facts.entries.push({ id: 'clock', kind: 'game.clock', key: {}, value: { gameRound: 3, phase: 'recruit' },
    version: 2, status: 'accepted' });
  const revision = demoClockPlan(input, 'isolated-judge');
  assert.equal(revision.payload.type, 'revise_rule_fact');
  assert.equal(revision.payload.factId, 'clock');
  assert.equal(revision.payload.version, 2);
  input.current.records.facts.entries[0].value.gameRound = 11;
  assert.equal(demoClockPlan(input, 'isolated-judge'), null);
  assert.equal(demoClockPlan({ ...input, meta: { ...input.meta, phase: 'pregame' } }, 'isolated-judge'), null);
});

test('demo fact intent: actual opponent is chosen once, judge identity and revision are added only outside the animal', () => {
  const input = room({ picks: { A: 'fox' }, declarations: [request('fox', { gameRound: 3, effectiveRound: 4 })] });
  const before = structuredClone(input);
  const plan = demoFactPlan(input, 'isolated-judge', { choose: values => values.at(-1), mode: 'player' });
  assert.equal(plan.token, 'isolated-judge');
  assert.equal(plan.payload.revision, input.meta.revision);
  assert.equal(plan.payload.type, 'record_rule_fact');
  assert.equal(plan.payload.kind, 'opponent.actual');
  assert.deepEqual(plan.payload.key, { playerId: 'A', gameRound: 4 });
  assert.deepEqual(plan.payload.value, { opponentId: 'H', ghost: false });
  assert.deepEqual(input, before);
  input.current.records.facts.entries.push({ kind: plan.payload.kind, key: plan.payload.key, value: plan.payload.value, status: 'accepted' });
  assert.equal(demoFactPlan(input, 'isolated-judge', { choose: values => values[0] }), null);
});

test('demo physical closure: no real terminal observation means no fabricated zero; finite death range and pending reports remain authoritative', () => {
  const input = room({ picks: { A: 'wolf' }, factInputs: { physicalPlacements: [...ids] } });
  assert.equal(demoFactPlan(input, 'isolated-judge'), null);
  assert.equal(demoTerminalPlan(input, 'isolated-judge'), null);
  input.current.records.facts.eliminationRounds.B = 12;
  input.current.records.facts.combatEvents.push({ id: 'physical-kill', killerId: 'A', victimId: 'B', gameRound: 12, lethal: true });
  const plan = demoFactPlan(input, 'isolated-judge');
  assert.equal(plan.payload.kind, 'kill.coverage');
  assert.equal(plan.payload.key.throughRound, 12);
  assert.equal(plan.payload.value.noTrigger, false);
  input.current.records.facts.combatClaims.push({ id: 'pending-combat', playerId: 'A', gameRound: 12, targetId: 'B' });
  input.current.records.decisions.reportReviews.combatClaims.push({ id: 'pending-combat', status: 'pending' });
  assert.equal(demoFactPlan(input, 'isolated-judge'), null);
  input.current.records.decisions.reportReviews.combatClaims = []; input.current.records.facts.combatClaims = [];
  const terminal = demoTerminalPlan(input, 'isolated-judge');
  assert.equal(terminal.payload.kind, 'game.terminal');
  assert.equal(terminal.payload.value.gameRound, 12);
});

test('demo opening observation: only ordinary authenticated commands write the isolated DemoEngine fact ledger', () => {
  let clock = Date.UTC(2026, 10, 13);
  const engine = new DemoEngine({}, { demoAnimalRefreshNow: () => clock });
  const judge = engine.createSession({ name: 'IsolatedFacts#1', role: 'judge' });
  const created = engine.createRoom(judge.token, { title: 'isolated physical fact module' });
  const controller = new DemoController(engine, { random: () => 0.4 });
  for (let index = 0; index < 8; index++) controller.fillSeat(created.id, judge.token);
  controller.act(created.id, judge.token, { type: 'draw' });
  clock += 8000;
  for (let index = 0; index < 8; index++) {
    const plan = controller.drawReadyPlan(engine.getPrivateRoom(created.id));
    if (!plan) break;
    controller.applyPlan(created.id, judge.token, plan);
  }
  controller.act(created.id, judge.token, { type: 'advance' });
  const input = engine.getPrivateRoom(created.id), before = structuredClone(input);
  const plan = demoOpeningFactPlan(input, judge.token);
  assert.ok(plan);
  assert.deepEqual(engine.getPrivateRoom(created.id), before, 'planning never writes room state');
  assert.equal(engine.options.isolatedDemo, true);
  engine.action(created.id, plan.token, plan.payload);
  const written = engine.getPrivateRoom(created.id).current.records.facts.entries.find(fact => fact.kind === 'armor.initial');
  assert.equal(written.status, 'accepted');
  assert.equal(written.authority, 'human');
  assert.equal(Object.keys(written.value.initialArmorByPlayer).length, 8);
  assert.equal(demoOpeningFactPlan(engine.getPrivateRoom(created.id), judge.token), null);
});
