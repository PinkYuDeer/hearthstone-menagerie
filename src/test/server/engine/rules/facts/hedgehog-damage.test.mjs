import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, until, hedgehog, createRuleSet, FACT_DEFINITIONS, deriveScores } from '#server/engine/rules/index.mjs';
import { projectRoom } from '#server/engine/visibility.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';

// C1: approvals establish evidence and timing; animal math consumes these facts.
const use = (g, god = false) => g.room().current.skills.find(row => row.kind !== 'copy'
  && (god ? row.actorType === 'god' : row.actorType !== 'god' && row.playerId === g.ids[0]));
const report = (g, entries, actor = g.judge, requestId = use(g).id) => {
  g.action(actor, 'report_skunk_damage', { skillRequestId: requestId, entries });
  return g.room().current.damageReports.at(-1);
};
const read = (g, requestId = use(g).id) => createRoomFacts(g.room()).restrict(['damage'],
  { requestId, subjectId: use(g).playerId }).observe('damage', until(20), { playerId: use(g).playerId });
const effects = g => deriveScores(createRuleSet({ animals: [hedgehog, parrot], facts: FACT_DEFINITIONS }), g.room()).effects
  .filter(row => row.kind === 'score' && row.source.animalKey === 'hedgehog');

test('damage qualification: explicit no-trigger report → retain raw approval without fabricating damage or closure', () => {
  const g = publicCombatGame({ picks: { 0: 'hedgehog' } }); g.start(); g.rankings();
  g.action(g.judge, 'report_skunk_damage', { skillRequestId: use(g).id, noTrigger: true });
  const before = structuredClone(g.room());
  assert.deepEqual(read(g).items, []); assert.deepEqual(effects(g), []);
  const result = deriveScores(createRuleSet({ animals: [hedgehog, parrot], facts: FACT_DEFINITIONS }), g.room());
  assert.ok(result.needs.some(row => row.query.kind === 'damage' && row.query.op === 'coverage'));
  assert.deepEqual(g.room(), before);
  const saved = report(g, [{ gameRound: 1, outcome: 'win' }, { gameRound: 2, outcome: 'tie' }]);
  const immutable = structuredClone(g.room()), facts = read(g);
  assert.deepEqual(facts.items.map(row => row.value.outcome), ['win', 'tie']);
  assert.ok(facts.items.every(row => row.state === 'known' && !Object.hasOwn(row.value, 'killerId') && !Object.hasOwn(row.value, 'damage')));
  assert.ok(facts.items.every(row => row.refs.some(ref => ref.identity.reportId === saved.id)));
  assert.deepEqual(effects(g), []); assert.deepEqual(g.room(), immutable);
});

test('damage qualification: pending blank report → private unresolved fact; judge approval attests threshold and exact request window', () => {
  const g = publicCombatGame({ picks: { 0: 'hedgehog' } }); g.start(); g.rankings();
  const saved = report(g, [{ gameRound: 1, outcome: 'win' }, { gameRound: 2, outcome: 'tie' }, { killerId: g.ids[7] }], g.actors[0]);
  assert.equal(read(g).items[0].state, 'unknown');
  const hidden = projectRoom(g.room(), { playerId: g.ids[2] }).current.damageReports.find(row => row.id === saved.id);
  assert.equal(Object.hasOwn(hidden, 'entries'), false);
  g.action(g.judge, 'resolve_skunk_damage', { reportId: saved.id, approved: true });
  const before = structuredClone(g.room()), facts = read(g), fact = facts.items.find(row => row.value.outcome === 'loss');
  assert.equal(facts.items.length, 3); assert.ok(facts.items.every(row => row.state === 'known'));
  assert.equal(fact.state, 'known'); assert.equal(fact.value.thresholdMet, true);
  assert.equal(fact.value.damage, null); assert.equal(fact.value.gameRound, null);
  assert.equal(fact.value.timing, 'request_window'); assert.equal(fact.value.killerId, g.ids[7]);
  assert.equal(effects(g)[0].round, null); assert.equal(effects(g)[0].timing, 'request_window');
  assert.deepEqual(g.room(), before); assert.deepEqual(g.room().current.combatEvents, []);
});

test('damage qualification: current God grant → blank approval remains untimed and never invents round nine', () => {
  const g = publicCombatGame({ godAnimal: 'hedgehog' }); g.start(); g.bind(); g.rankings();
  const request = use(g, true);
  assert.throws(() => report(g, [{ killerId: g.ids[7], gameRound: 8, damage: 10 }], g.judge, request.id), error => error.status === 409);
  const saved = report(g, [{ killerId: g.ids[7] }, { gameRound: 10, outcome: 'win' }, { gameRound: 11, outcome: 'tie' }], g.judge, request.id);
  const facts = createRoomFacts(g.room()).restrict(['damage'], { requestId: request.id, subjectId: request.playerId });
  const observed = facts.observe('damage', until(20), { playerId: request.playerId });
  assert.equal(observed.items.length, 3); assert.ok(observed.items.every(row => row.state === 'known'));
  const fact = observed.items.find(row => row.value.outcome === 'loss');
  assert.equal(fact.state, 'known'); assert.equal(fact.value.gameRound, null); assert.equal(fact.value.timing, 'request_window');
  assert.ok(fact.refs.some(ref => ref.identity.requestId === request.id));
  const hidden = projectRoom(g.room(), { playerId: g.ids[3] }).current.damageReports.find(row => row.id === saved.id);
  assert.equal(Object.hasOwn(hidden, 'entries'), false);
  assert.equal(effects(g).length, 1); assert.equal(effects(g)[0].source.origin, 'symbiosis');
  assert.equal(effects(g)[0].recipient, g.ids[7]); assert.equal(effects(g)[0].delta, hedgehog.params.penalty);
});

test('damage qualification: native and God copy → pending native evidence cannot block the other ability', () => {
  const g = publicCombatGame({ picks: { 0: 'hedgehog' }, godAnimal: 'parrot', godHost: 0 });
  const grant = g.declare(null, { mode: 'copy', targetId: g.ids[0] }, { god: true }); g.start(); g.bind(); g.rankings();
  const native = use(g).id, borrowed = use(g, true).id;
  report(g, [{ killerId: g.ids[7], gameRound: 2, damage: 10 }]);
  const foreign = report(g, [{ killerId: g.ids[7], gameRound: 9, damage: 10 }], g.judge, borrowed);
  const facts = createRoomFacts(g.room()).restrict(['damage'], { requestId: native, subjectId: g.ids[0] });
  assert.equal(facts.get('damage', { reportId: foreign.id }).state, 'unknown');
  const pending = report(g, [{ killerId: g.ids[7], gameRound: 9, damage: 10 }], g.actors[0]);
  assert.equal(read(g, native).items.filter(row => row.state === 'unknown').length, 1);
  assert.deepEqual(read(g, borrowed).items.map(row => row.value.gameRound), [9]);
  const waiting = effects(g); assert.equal(waiting.length, 1);
  assert.equal(waiting[0].source.origin, 'symbiosis'); assert.equal(waiting[0].source.grantUseId, grant);
  assert.equal(waiting[0].source.ownerId, g.room().god.id); assert.equal(waiting[0].source.subjectId, g.ids[0]);
  assert.equal(waiting[0].recipient, g.ids[7]); assert.equal(waiting[0].delta, hedgehog.params.penalty);
  assert.equal(waiting[0].round, 9); assert.ok(waiting[0].refs.every(ref => ref.identity.requestId === borrowed));
  g.action(g.judge, 'resolve_skunk_damage', { reportId: pending.id, approved: true });
  assert.deepEqual(read(g, native).items.map(row => row.value.gameRound), [2, 9]);
  const approved = effects(g); assert.equal(approved.length, 2);
  assert.deepEqual(approved.find(row => row.source.origin === 'symbiosis'), waiting[0]);
  const original = approved.find(row => row.source.origin === 'native');
  assert.equal(original.source.ownerId, g.ids[0]); assert.equal(original.source.subjectId, g.ids[0]);
  assert.equal(original.round, 2); assert.equal(original.recipient, g.ids[7]);
  assert.equal(original.delta, hedgehog.params.penalty); assert.ok(original.refs.every(ref => ref.identity.requestId === native));
});

test('damage qualification: physical damage plus approved timed and blank reports → independent facts preserve all source identities', () => {
  const g = publicCombatGame({ picks: { 0: 'hedgehog' } }); g.start(); g.rankings();
  g.action(g.judge, 'record_combat', { killerId: g.ids[7], victimId: g.ids[0], gameRound: 6, damage: 10, lethal: false });
  const event = g.room().current.combatEvents.at(-1);
  const timed = report(g, [{ killerId: g.ids[7], gameRound: 4, damage: 10 }]);
  const blank = report(g, [{ killerId: g.ids[7] }]);
  const before = structuredClone(g.room()), facts = read(g);
  assert.equal(facts.items.length, 3); assert.ok(facts.items.every(row => row.state === 'known'));
  assert.ok(facts.refs.some(ref => ref.identity.eventId === event.id));
  assert.ok(facts.refs.some(ref => ref.identity.reportId === timed.id));
  assert.ok(facts.refs.some(ref => ref.identity.reportId === blank.id));
  assert.equal(effects(g).length, 1); assert.equal(effects(g)[0].round, 4);
  assert.equal(effects(g)[0].refs.length, 3);
  assert.deepEqual(g.room(), before);
});
