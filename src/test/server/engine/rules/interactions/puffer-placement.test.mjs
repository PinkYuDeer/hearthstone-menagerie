import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import pufferfish from '#server/engine/rules/animals/pufferfish.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { whole, from } from '#server/engine/rules/kernel/windows.mjs';

// Pure batch-slot boundary: authored generic physical facts, not a public approval workflow.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const known = value => ({ state: 'known', value, source: 'physical', refs: [] });
const missing = { state: 'unknown', value: null, source: 'physical', reason: 'missing' };
const activation = (subject = 'A', origin = 'native', animalKey = 'pufferfish', window = whole()) => ({
  instance: { instanceId: `${origin}:${subject}:${animalKey}`, animalKey, owner: origin === 'symbiosis' ? 'GOD' : subject,
    subject, origin, grantWindow: window, state: 'active' }, source: {}, use: null, window,
});
function layers(target, origins = ['native'], subjects = ['C', 'E', 'F']) {
  return origins.map((origin, index) => {
    const actor = subjects[index], own = actor === target;
    return { activation: activation(actor, origin, 'skunk'), origin, subjectId: actor, targetId: target,
      instanceId: `${origin}:${actor}:skunk`, useId: `${origin}:reflection`, refs: [], selfReflection: own,
      nonScoreReward: own ? 0 : ((origins.length - index - 1) % 2 ? -0.5 : 0.5) };
  });
}
function run({ deaths = { A: 10 }, boards = [{ round: 11, alive: ids.slice(1), order: [...ids.slice(1), 'A'] }],
  ranks = {}, terminal = missing, actualTerminal, reflections = {}, bears = [], activations = [activation()] } = {}) {
  const room = { id: 'puffer-batch', meta: { gameNumber: 2 }, players: ids.map(id => ({ id })), current: { records: { decisions: createDecisionRecords(),  facts: { ...createFactRecords(), entries: [] } }, } };
  const add = (kind, key, value) => room.current.records.facts.entries.push({ id: JSON.stringify([kind, key]), kind, key, value,
    status: 'accepted', version: 1, scope: { roomId: room.id, roomRound: 2, attemptId: null, gameUuid: null } });
  for (const [playerId, gameRound] of Object.entries(deaths)) add('eliminationRound', { playerId }, { gameRound });
  for (const board of boards) add('board.recruitStart', { gameRound: board.round }, {
    players: board.order.map((playerId, index) => ({ playerId, place: index + 1, health: board.alive.includes(playerId) ? 20 : 0 })),
  });
  for (const [playerId, rank] of Object.entries(ranks)) add('placement.final', { playerId }, { rank });
  if (actualTerminal != null) add('game.terminal', { kind: 'rules' }, { gameRound: actualTerminal });
  const facts = createRoomFacts(room), before = structuredClone(room);
  const value = pufferfish.placement.apply({ activations,
    placements: ids.map((playerId, index) => ({ playerId, outcome: known(index + 1) })), terminal,
    contextFor: () => ({ facts }), interactions: {
      targetProtection: id => known(bears.includes(id)),
      reflectionLayers: (id, round) => typeof reflections[id] === 'function' ? reflections[id](round) : known(reflections[id] ?? []),
    } });
  assert.deepEqual(room, before);
  return value;
}
const ranks = value => value.placements.toSorted((a, b) => a.outcome.value - b.outcome.value).map(row => row.playerId);
const death = (value, id) => value.eliminations.find(row => row.playerId === id).outcome;
const rewards = value => value.effects.filter(row => row.kind === 'score');

test('puffer batch: a death after an explicitly observed game end conflicts instead of extending the game', () => {
  const value = run({ actualTerminal: 9 });
  assert.deepEqual(value.blasts, []);
  assert.ok(value.needs.some(row => row.reason === 'puffer_death_after_game_end' && row.state === 'conflict'));
});

test('puffer batch: survivor terminal cannot extend an explicitly observed game end', () => {
  const value = run({ actualTerminal: 11, deaths: { A: 10, B: 12 }, ranks: { D: 1, B: 2 },
    bears: ['B', 'D'] });
  assert.equal(value.terminal.state, 'conflict');
  assert.ok(value.needs.some(row => row.reason === 'puffer_survivor_after_game_end'));
});

test('puffer batch: ordinary blast yields one ranking, all casualty timings and an eliminated winner', () => {
  const value = run();
  assert.deepEqual(ranks(value), ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'A']);
  assert.equal(value.terminal.value, 10); assert.equal(value.terminal.eliminatedWinnerId, 'B');
  for (const id of ids) assert.equal(death(value, id).value, 10);
  assert.deepEqual(rewards(value), []);
});

test('puffer batch: source reversal and recipient protection affect separate partitions', () => {
  const value = run({ reflections: { A: layers('A'), D: layers('D', ['copy'], ['E']) } });
  assert.deepEqual(ranks(value), ['D', 'H', 'G', 'F', 'E', 'C', 'B', 'A']);
  assert.deepEqual(rewards(value).map(row => [row.recipient, row.delta, row.reflectedPlayerId]),
    [['C', 0.5, 'A'], ['E', 0.5, 'D']]);
  assert.ok(rewards(value).every(row => row.tags.includes('derived') && row.nonScoreReflection));
  assert.equal(death(value, 'D').state, 'unknown');
});

for (const count of [1, 2, 3]) test(`puffer batch: ${count} fixed reflection layers preserve parity and signed rewards`, () => {
  const value = run({ reflections: { D: layers('D', ['native', 'copy', 'symbiosis'].slice(0, count)) } });
  assert.deepEqual(value.blasts[0].protectedPlayerIds, count % 2 ? ['D'] : []);
  assert.deepEqual(rewards(value).map(row => row.delta), count === 1 ? [0.5] : count === 2 ? [-0.5, 0.5] : [0.5, -0.5, 0.5]);
});

test('puffer batch: self reflection saves a living player without income; a dead recipient never revives', () => {
  const self = run({ reflections: { D: layers('D', ['native'], ['D']) } });
  assert.deepEqual(self.blasts[0].protectedPlayerIds, ['D']); assert.deepEqual(rewards(self), []);
  const prior = run({ deaths: { A: 10, D: 9 }, reflections: { D: layers('D') },
    boards: [{ round: 11, alive: ['B', 'C', 'E', 'F', 'G', 'H'], order: ['B', 'C', 'E', 'F', 'G', 'H', 'A', 'D'] }] });
  assert.deepEqual(prior.blasts[0].protectedPlayerIds, []); assert.equal(ranks(prior).at(-1), 'D');
  assert.deepEqual(rewards(prior), []);
});

test('puffer batch: bear immunity suppresses reflection on both the subject and a living recipient', () => {
  const value = run({ bears: ['A', 'D'], reflections: { A: layers('A'), D: layers('D') } });
  assert.deepEqual(value.blasts[0].protectedPlayerIds, ['D']); assert.equal(value.blasts[0].reversed, false);
  assert.deepEqual(rewards(value), []);
});

test('puffer batch: multiple survivors need actual final ranks and a later second-place death', () => {
  const config = { bears: ['B'], reflections: { D: layers('D') } };
  assert.equal(run(config).terminal.state, 'unknown');
  const value = run({ ...config, ranks: { D: 1, B: 2 }, deaths: { A: 10, B: 12 } });
  assert.deepEqual(ranks(value).slice(0, 2), ['D', 'B']); assert.equal(value.terminal.value, 12);
  const early = run({ ...config, ranks: { D: 1, B: 2 }, deaths: { A: 10, B: 10 } });
  assert.equal(early.terminal.state, 'conflict');
});

test('puffer batch: next board contradicting a known earlier or later actual death cannot overwrite its timing', () => {
  const aliveAfterDeath = run({ deaths: { A: 10, D: 9 } });
  assert.equal(aliveAfterDeath.terminal.state, 'conflict');
  assert.ok(aliveAfterDeath.needs.some(row => row.reason === 'puffer_board_death_timing_conflict'));
  const deadBeforeDeath = run({ deaths: { A: 10, D: 12 }, activations: [activation(), activation('D', 'copy')],
    boards: [{ round: 11, alive: ['B', 'C', 'E', 'F', 'G', 'H'], order: ['B', 'C', 'E', 'F', 'G', 'H', 'D', 'A'] }] });
  assert.equal(deadBeforeDeath.terminal.state, 'conflict');
  assert.equal(death(deadBeforeDeath, 'D').value, 12); assert.deepEqual(deadBeforeDeath.blasts, []);
});

test('puffer batch: later blast changes only surviving prefix, using its own next board', () => {
  const activeUntilFirst = target => round => known(round === 8 ? layers(target) : []);
  const config = { deaths: { A: 8, D: 10 }, activations: [activation(), activation('D', 'copy')], bears: ['B'],
    reflections: { D: layers('D'), E: activeUntilFirst('E'), F: activeUntilFirst('F') },
    boards: [
      { round: 9, alive: ids.slice(1), order: [...ids.slice(1), 'A'] },
      { round: 11, alive: ['B', 'F', 'E'], order: ['B', 'F', 'E', 'D', 'C', 'G', 'H', 'A'] },
    ] };
  const value = run(config);
  assert.deepEqual(ranks(value), ['B', 'E', 'F', 'D', 'C', 'G', 'H', 'A']);
  assert.equal(value.blasts[1].reversed, true); assert.equal(value.terminal.value, 10);
  const absent = run({ ...config, boards: config.boards.slice(0, 1) });
  assert.ok(absent.needs.some(row => row.query.kind === 'board.recruitStart' && row.query.key.gameRound === 11));
  assert.deepEqual(rewards(absent), []);
});

test('puffer batch: same-subject native and symbiotic abilities merge one death and one reward', () => {
  const value = run({ activations: [activation('A', 'symbiosis'), activation()], reflections: { D: layers('D') } });
  assert.equal(value.blasts.length, 1); assert.equal(rewards(value).length, 1);
  const inactive = run({ deaths: { A: 8 }, boards: [], terminal: known(20),
    activations: [activation('A', 'symbiosis', 'pufferfish', from(9))] });
  assert.deepEqual(inactive.blasts, []); assert.deepEqual(inactive.needs, []); assert.equal(inactive.terminal.value, 20);
});

test('puffer batch: conflicting reflection layers block without partial rewards', () => {
  const value = run({ reflections: { D: () => ({ state: 'conflict', value: null, source: 'layers', reason: 'duplicate_origin', refs: [] }) } });
  assert.equal(value.needs[0].state, 'conflict'); assert.deepEqual(rewards(value), []); assert.deepEqual(value.blasts, []);
});

test('puffer batch: enumeration order does not change the explosion chain or mutate frozen output', () => {
  const config = { deaths: { A: 8, D: 10 }, bears: ['B'], reflections: { D: layers('D') },
    activations: [activation(), activation('D', 'copy')],
    boards: [{ round: 9, alive: ids.slice(1), order: [...ids.slice(1), 'A'] },
      { round: 11, alive: ['B'], order: ['B', 'D', 'C', 'E', 'F', 'G', 'H', 'A'] }] };
  const first = run(config), second = run({ ...config, activations: config.activations.toReversed(),
    deaths: { D: 10, A: 8 }, boards: config.boards.toReversed() });
  assert.deepEqual(second, first); assert.throws(() => first.blasts.push({}), TypeError);
});
