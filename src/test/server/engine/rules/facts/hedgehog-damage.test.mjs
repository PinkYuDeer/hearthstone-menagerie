import test from 'node:test';
import assert from 'node:assert/strict';
import { stored } from '#test/server/support/room-builder.mjs';
import hedgehog from '#server/engine/rules/animals/hedgehog.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { until } from '#server/engine/rules/shared/windows.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';

// C1: approvals establish evidence and timing; animal math consumes these facts.
// A passive grant has no skills[] row; its real root is the instance projected by
// the executor (table B: skills[].automatic is deleted, projection is authoritative).
const use = (g, god = false) => Object.values(stored(g.room()).live.ruleProjection?.executionStates ?? {})
  .find(row => row.animalKey === 'hedgehog' && (god ? row.origin === 'symbiosis' : row.origin === 'native'));
const report = (g, entries, actor = g.judge, grant = use(g)) => {
  // Passive grants carry no skills[] row: name the real grant root by actor type
  // and owner instead of a fabricated skill request id.
  g.action(actor, 'report_skunk_damage', { playerId: grant.subjectId, actorType: grant.origin === 'symbiosis' ? 'god' : 'player',
    ownerId: grant.ownerId, entries });
  return stored(g.room()).facts.damageClaims.at(-1);
};
const read = (g, requestId = use(g).useId) => createRoomFacts(g.room()).restrict(['damage'],
  { requestId, subjectId: use(g).subjectId }).observe('damage', until(20), { playerId: use(g).subjectId });
const effects = g => deriveScores(createRuleSet([hedgehog, parrot], { facts: FACT_DEFINITIONS }), g.room()).effects
  .filter(row => row.kind === 'score' && row.source.animalKey === 'hedgehog');

test('damage physical identity: matching native/copy reports merge; different amounts conflict before scoring', () => {
  const g = publicCombatGame({ picks: { 0: 'hedgehog' }, godAnimal: 'parrot', godHost: 0 });
  g.declare(null, { mode: 'copy', targetId: g.ids[0] }, { god: true }); g.start(); g.bind(); g.rankings();
  const first = report(g, [{ killerId: g.ids[7], gameRound: 9, damage: 12 }]);
  const second = report(g, [{ killerId: g.ids[7], gameRound: 9, damage: 12 }], g.judge, use(g, true));
  const rows = read(g);
  assert.equal(rows.items.length, 1); assert.equal(rows.items[0].value.damage, 12);
  assert.deepEqual(new Set(rows.refs.map(ref => ref.identity.reportId)), new Set([first.id, second.id]));
  const different = structuredClone(g.room());
  stored(different).facts.damageClaims.find(row => row.id === second.id).entries[0].damage = 4;
  const input = { ...g, room: () => different };
  assert.equal(read(input).items[0].state, 'conflict'); assert.deepEqual(effects(input), []);
});

test('damage qualification: explicit no-trigger report → retain raw approval without fabricating damage or closure', () => {
  const g = publicCombatGame({ picks: { 0: 'hedgehog' } }); g.start(); g.rankings();
  g.action(g.judge, 'report_skunk_damage', { playerId: use(g).subjectId, noTrigger: true });
  const before = structuredClone(g.room());
  assert.deepEqual(read(g).items, []); assert.deepEqual(effects(g), []);
  const result = deriveScores(createRuleSet([hedgehog, parrot], { facts: FACT_DEFINITIONS }), g.room());
  assert.ok(result.needs.some(row => row.query.kind === 'damage' && row.query.op === 'coverage'));
  assert.deepEqual(g.room(), before);
  const saved = report(g, [{ gameRound: 1, outcome: 'win' }, { gameRound: 2, outcome: 'tie' }]);
  const immutable = structuredClone(g.room()), facts = read(g);
  assert.deepEqual(facts.items.map(row => row.value.outcome), ['win', 'tie']);
  assert.ok(facts.items.every(row => row.state === 'known' && row.value.killerId === null && row.value.damage === null));
  assert.ok(facts.items.every(row => row.refs.some(ref => ref.identity.reportId === saved.id)));
  assert.deepEqual(effects(g), []); assert.deepEqual(g.room(), immutable);
});

// Whether a viewer's page shows the entries of a damage report in any row.
const entriesShown = page => page.registrations.some(row => Array.isArray(row.values?.entries));

test('damage qualification: approval cannot fill a missing damage amount or physical round', () => {
  const g = publicCombatGame({ picks: { 0: 'hedgehog' } }); g.start(); g.rankings();
  const saved = report(g, [{ gameRound: 1, outcome: 'win' }, { gameRound: 2, outcome: 'tie' }, { killerId: g.ids[7] }], g.actors[0]);
  assert.equal(read(g).items[0].state, 'unknown');
  assert.equal(entriesShown(projectRoom(g.room(), { isJudge: true })), true);
  assert.equal(entriesShown(projectRoom(g.room(), { playerId: g.ids[2] })), false);
  g.action(g.judge, 'resolve_skunk_damage', { reportId: saved.id, approved: true });
  const before = structuredClone(g.room()), facts = read(g), fact = facts.items.find(row => row.state === 'unknown');
  assert.equal(facts.items.length, 3); assert.equal(facts.items.filter(row => row.state === 'known').length, 2);
  assert.equal(fact.reason, 'damage_timing_missing'); assert.equal(fact.value, null);
  assert.ok(fact.refs.some(ref => ref.identity.reportId === saved.id));
  assert.deepEqual(effects(g), []);
  assert.deepEqual(g.room(), before); assert.deepEqual(stored(g.room()).facts.combatEvents, []);
});

test('damage qualification: current God grant → blank approval remains untimed and never invents round nine', () => {
  const g = publicCombatGame({ godAnimal: 'hedgehog' }); g.start(); g.bind(); g.rankings();
  const request = use(g, true);
  // 新架构记录原始观察：窗口前回合不再被命令拒绝，由规则窗口过滤；这里只测空白条目。
  const saved = report(g, [{ killerId: g.ids[7] }, { gameRound: 10, outcome: 'win' }, { gameRound: 11, outcome: 'tie' }], g.judge, request);
  const facts = createRoomFacts(g.room()).restrict(['damage'], { requestId: request.useId, subjectId: request.subjectId });
  const observed = facts.observe('damage', until(20), { playerId: request.subjectId });
  assert.equal(observed.items.length, 3); assert.equal(observed.items.filter(row => row.state === 'known').length, 2);
  const fact = observed.items.find(row => row.state === 'unknown');
  assert.equal(fact.reason, 'damage_timing_missing'); assert.equal(fact.value, null);
  assert.ok(fact.refs.some(ref => ref.identity.reportId === saved.id));
  assert.equal(entriesShown(projectRoom(g.room(), { isJudge: true })), true);
  assert.equal(entriesShown(projectRoom(g.room(), { playerId: g.ids[3] })), false);
  assert.deepEqual(effects(g), []);
});

test('damage qualification: native and God copy → physical facts and pending same-turn claims are shared', () => {
  const g = publicCombatGame({ picks: { 0: 'hedgehog' }, godAnimal: 'parrot', godHost: 0 });
  const grant = g.declare(null, { mode: 'copy', targetId: g.ids[0] }, { god: true }); g.start(); g.bind(); g.rankings();
  const native = use(g).useId, borrowed = use(g, true).useId;
  report(g, [{ killerId: g.ids[7], gameRound: 2, damage: 10 }]);
  const foreign = report(g, [{ killerId: g.ids[7], gameRound: 9, damage: 10 }], g.judge, use(g, true));
  const facts = createRoomFacts(g.room()).restrict(['damage'], { requestId: native, subjectId: g.ids[0] });
  assert.equal(facts.get('damage', { reportId: foreign.id }).state, 'known');
  const pending = report(g, [{ killerId: g.ids[7], gameRound: 9, damage: 10 }], g.actors[0]);
  assert.equal(read(g, native).items.filter(row => row.state === 'unknown').length, 1);
  assert.equal(read(g, borrowed).items.filter(row => row.state === 'unknown').length, 1);
  assert.deepEqual(effects(g), []);
  g.action(g.judge, 'resolve_skunk_damage', { reportId: pending.id, approved: true });
  assert.deepEqual(read(g, native).items.map(row => row.value.gameRound), [2, 9]);
  const approved = effects(g); assert.equal(approved.length, 2);
  const copied = approved.find(row => row.source.origin === 'symbiosis');
  assert.equal(copied.source.grantUseId, grant); assert.equal(copied.source.ownerId, stored(g.room()).god.id);
  assert.equal(copied.source.subjectId, g.ids[0]); assert.equal(copied.round, 9);
  assert.equal(copied.recipient, g.ids[7]); assert.equal(copied.delta, hedgehog.params.penalty);
  assert.deepEqual(new Set(copied.refs.map(ref => ref.identity.reportId).filter(Boolean)), new Set([foreign.id, pending.id]));
  const original = approved.find(row => row.source.origin === 'native');
  assert.equal(original.source.ownerId, g.ids[0]); assert.equal(original.source.subjectId, g.ids[0]);
  assert.equal(original.round, 2); assert.equal(original.recipient, g.ids[7]);
  assert.equal(original.delta, hedgehog.params.penalty);
});

test('damage qualification: physical damage plus approved timed and blank reports → independent facts preserve all source identities', () => {
  const g = publicCombatGame({ picks: { 0: 'hedgehog' } }); g.start(); g.rankings();
  g.action(g.judge, 'record_combat', { killerId: g.ids[7], victimId: g.ids[0], gameRound: 6, damage: 10, lethal: false });
  const event = stored(g.room()).facts.combatEvents.at(-1);
  const timed = report(g, [{ killerId: g.ids[7], gameRound: 4, damage: 10 }]);
  const blank = report(g, [{ killerId: g.ids[7] }]);
  const before = structuredClone(g.room()), facts = read(g);
  assert.equal(facts.items.length, 3); assert.equal(facts.items.filter(row => row.state === 'known').length, 2);
  assert.equal(facts.items.find(row => row.state === 'unknown').reason, 'damage_timing_missing');
  assert.ok(facts.refs.some(ref => ref.identity.eventId === event.id));
  assert.ok(facts.refs.some(ref => ref.identity.reportId === timed.id));
  assert.ok(facts.refs.some(ref => ref.identity.reportId === blank.id));
  assert.deepEqual(effects(g), []);
  assert.deepEqual(g.room(), before);
});
