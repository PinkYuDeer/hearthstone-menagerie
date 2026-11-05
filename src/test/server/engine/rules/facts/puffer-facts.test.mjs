import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, FACT_DEFINITIONS, pufferfish, whole, from, at } from '#server/engine/rules/index.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';

let operation = 0;
const write = (g, kind, key, value) => {
  g.action(g.judge, 'record_rule_fact', { kind, key, value, operationId: `physical-puffer-source-${++operation}` });
  return g.room().current.ruleFacts.at(-1);
};
const game = () => { const g = publicCombatGame({ picks: { 0: 'deer' } }); g.start(); return g; };

test('R1.5 physical pool: no packaged puffer fact or pre-explosion placement registration survives', () => {
  assert.equal(FACT_DEFINITIONS.some(fact => fact.kind.startsWith('puffer.')), false);
  assert.deepEqual(pufferfish.uses, ['eliminationRound', 'board.recruitStart', 'placement.final', 'game.terminal']);
});

test('R1.5 death and attribution: two contradictory killers still establish one actual death round', () => {
  const g = game();
  g.combat(1, 0, 10); g.combat(2, 0, 10);
  const before = structuredClone(g.room()), facts = createRoomFacts(g.room());
  assert.equal(facts.get('eliminationRound', { playerId: g.ids[0] }).value, 10);
  assert.equal(facts.get('kill.cause', { victimId: g.ids[0] }).state, 'conflict');
  assert.deepEqual(g.room(), before);
});

test('R1.5 pending death: unapproved or conflicting observations never certify an actual death', () => {
  const g = publicCombatGame({ picks: { 0: 'wolf' } });
  const skillRequestId = g.declare(0, { targetIds: g.ids.slice(1, 4) }); g.start();
  g.action(g.actors[0], 'record_combat', { skillRequestId, killerId: g.ids[1], victimId: g.ids[0], gameRound: 10 });
  const pending = createRoomFacts(g.room()).get('eliminationRound', { playerId: g.ids[0] });
  assert.equal(pending.state, 'unknown'); assert.ok(pending.refs.some(ref => ref.identity.reportId));
  const copy = structuredClone(g.room()); copy.current.combatReports[0].status = 'conflict';
  assert.equal(createRoomFacts(copy).get('eliminationRound', { playerId: g.ids[0] }).state, 'conflict');
});

test('R1.5 noncombat death: manual elimination answers death without synthesizing a battle or killer', () => {
  const g = game(); write(g, 'eliminationRound', { playerId: g.ids[0] }, { gameRound: 10 });
  const facts = createRoomFacts(g.room());
  assert.equal(facts.get('eliminationRound', { playerId: g.ids[0] }).value, 10);
  assert.deepEqual(facts.observe('kill').items, []);
  assert.deepEqual(facts.observe('battle.result').items, []);
});

test('R1.5 physical correction: explicit death round supersedes old combat time while retaining attribution audit', () => {
  const g = game(); g.combat(1, 0, 10);
  const saved = structuredClone(g.room().current.combatEvents);
  write(g, 'eliminationRound', { playerId: g.ids[0] }, { gameRound: 12 });
  const facts = createRoomFacts(g.room());
  assert.equal(facts.get('eliminationRound', { playerId: g.ids[0] }).value, 12);
  assert.deepEqual(g.room().current.combatEvents, saved);
});

test('R1.5 legacy blast cache: derived casualties cannot become physical death or certify terminal', () => {
  // Persisted compatibility boundary: these old cache fields are deliberately stale.
  const g = game(), copy = structuredClone(g.room());
  copy.current.rankings = [...g.ids];
  copy.current.eliminationRounds = Object.fromEntries(g.ids.slice(1).map(id => [id, 10]));
  copy.current.pufferfishAutomaticEliminations = { ...copy.current.eliminationRounds };
  copy.current.pufferfishEndedRound = 10; copy.current.pufferfishEventId = 'missing-source';
  const facts = createRoomFacts(copy);
  assert.equal(facts.get('eliminationRound', { playerId: g.ids[1] }).state, 'unknown');
  assert.equal(facts.get('game.terminal').state, 'unknown');
});

test('R1.5 board contract: all eight unique players and places are required; old attempts cannot provide current board', () => {
  const g = game(), value = { players: g.ids.map((playerId, index) => ({ playerId, place: index + 1, health: index ? 20 : 0 })) };
  const duplicate = structuredClone(value); duplicate.players[7].playerId = g.ids[0];
  const before = structuredClone(g.room());
  assert.throws(() => write(g, 'board.recruitStart', { gameRound: 11 }, duplicate), error => error.status === 400);
  assert.deepEqual(g.room(), before);
  write(g, 'board.recruitStart', { gameRound: 11 }, value);
  const facts = createRoomFacts(g.room());
  assert.equal(facts.get('board.recruitStart', { gameRound: 11 }).state, 'known');
  assert.equal(facts.observe('board.recruitStart', at(12)).items.length, 0);
  const stale = structuredClone(g.room()); stale.current.ruleFacts[0].scope.attemptId = 'previous-attempt';
  assert.equal(createRoomFacts(stale).get('board.recruitStart', { gameRound: 11 }).state, 'unknown');
});

test('R1.5 delayed entry: known earlier death does not ask for an irrelevant next board', () => {
  const g = game(); write(g, 'eliminationRound', { playerId: g.ids[0] }, { gameRound: 8 });
  const activation = { instance: { subject: g.ids[0], owner: g.ids[0], animalKey: 'pufferfish',
    origin: 'native', instanceId: 'delayed-puffer' }, source: {}, window: from(9) };
  const facts = createRoomFacts(g.room());
  const result = pufferfish.placement.apply({ activations: [activation],
    placements: g.ids.map(playerId => ({ playerId, outcome: facts.get('placement.final', { playerId }) })),
    terminal: { state: 'unknown', value: null }, contextFor: () => ({ facts }),
    interactions: { targetProtection: () => assert.fail('outside-window death cannot query protections') } });
  assert.deepEqual(result.needs, []); assert.deepEqual(result.blasts, []);
  assert.equal(result.effects[0].label.key, 'outsideWindow'); assert.deepEqual(activation.window, from(9));
  assert.deepEqual(facts.observe('kill', whole()).items, []);
});
