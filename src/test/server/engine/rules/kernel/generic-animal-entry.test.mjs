import { animalRoomCommands } from '#server/engine/room/commands/animal-commands.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { evaluateConstraint } from '#server/engine/rules/constraints/define.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { fixture as sourceFixture, ids, order } from '#test/server/engine/rules/support/source-fixture.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

const rules = loadRuleSet();
const commandDefinitions = animalRoomCommands(rules).filter(command => command.type === 'confirm_viper_target');
const fixture = (key, source, options = {}) => sourceFixture(key, source, { ...options, ruleSet: rules, commandDefinitions });

// R1.5 on the rules layer (stage 08b task 5): declarations through the production
// validator and generic judge facts through the production fact ledger, scored by
// the production catalog. No scenarioFacts, custom fact readers or legacy evidence.
const derive = s => deriveScores(rules, s.productRoom());
const ledger = s => stored(s.input).facts.entries;
let operation = 0;
const record = (s, kind, key, value) => s.record(kind, key, value, { id: `generic-fact-${++operation}` });
const closed = (s, metric, playerId = 'A', noTrigger = false) => record(s, 'kill.coverage',
  { playerId, metric, fromRound: 1, throughRound: 20 }, { closed: true, complete: true, noTrigger });

test('R1.5 lion: generic living leaderboard alone selects the last survivor', () => {
  const s = fixture('lion');
  s.request('A', { gameRound: 10 }, { id: 'lion-use', stage: 'during' });
  const board = ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 }));
  record(s, 'board.recruitStart', { gameRound: 11 }, { players: board });
  const derived = derive(s);
  const own = row => row.source?.animalKey === 'lion' && row.source.subjectId === 'A';
  assert.deepEqual(derived.needs.filter(row => row.key.startsWith(encodeURIComponent('lion-use') + ':')), []);
  const effects = derived.effects.filter(row => own(row) && row.kind === 'constraint');
  assert.equal(effects.length, 1);
  assert.equal(effects[0].recipient, 'H');
  assert.equal(effects[0].round, 11);
  assert.ok(effects[0].refs.some(ref => ref.kind === 'board.recruitStart' && ref.source === 'human'));
  assert.equal(stored(s.input).receipts.declarationReceipts.some(row => row.lionTargetId != null), false);
  const row = ledger(s).at(-1), players = row.value.players.map(player => ({ ...player,
    place: player.place === 8 ? 7 : player.place === 7 ? 8 : player.place }));
  s.revise(row.id, row.key, { players });
  assert.equal(derive(s).effects.find(effect => own(effect) && effect.kind === 'constraint').recipient, 'G');
  s.withdraw(row.id);
  assert.equal(derive(s).effects.some(own), false);
});

const pre = new Set(['mouse', 'deer', 'skunk', 'viper', 'monkey', 'goshawk', 'wolf', 'spider',
  'mandarin-duck', 'peacock', 'owl', 'flamingo']);
const expectedScore = { elephant: 2, mouse: 2, deer: 2, weasel: 1, monkey: 8, wolf: 2,
  spider: 1, 'mandarin-duck': 1, peacock: 3, owl: 0.5, rooster: 4, flamingo: 1.5, dog: 1, koi: 6 };
const restriction = { cat: 'tavern.noUpgrade', rabbit: 'tavern.mustUpgrade', fox: 'board.maxMinions',
  pangolin: 'minion.noPlay', goshawk: 'darkGift.maxUses' };
const criticalFact = { wolf: 'kill', spider: 'kill', flamingo: 'kill', hedgehog: 'damage',
  dog: 'survival.killable', peacock: 'tribe.count', owl: 'battle.result', rooster: 'armor.terminal',
  pufferfish: 'board.recruitStart', goshawk: 'armor.initial', fox: 'opponent.actual' };
// These are authored ledger scenarios, not an exhaustive list of the animal registry.
// Newly added animals retain their own tests rather than entering a scenario with no authored facts.
const scenarioKeys = new Set(['lion', ...Object.keys(expectedScore), ...Object.keys(restriction),
  'panda', 'hedgehog', 'viper', 'skunk', 'bear', 'turtle', 'parrot', 'pufferfish']);
const scenarioAnimals = rules.animals.filter(animal => scenarioKeys.has(animal.key));
assert.equal(scenarioAnimals.length, scenarioKeys.size, 'every authored scenario has a loaded definition');

function payload(key) {
  if (['mouse', 'deer', 'skunk', 'spider', 'mandarin-duck', 'flamingo', 'weasel'].includes(key)) return { targetId: 'D' };
  if (key === 'viper') return { gameRound: 10, targetRank: 2 };
  if (key === 'monkey') return { predictions: order.map((seat, index) => ({ playerId: ids[seat], rank: index + 1 })) };
  if (key === 'wolf') return { targetIds: ['D', 'E', 'F'] };
  if (key === 'peacock') return { gameRounds: [10, 12, 14], tribes: ['野兽'] };
  if (key === 'owl') return { gameRound: 10 };
  if (['cat', 'rabbit', 'fox'].includes(key)) return { gameRound: 3, effectiveRound: 4 };
  return {};
}

function physicalFacts(s, key) {
  const places = key === 'rooster' ? [0, 1, 2, 3, 4, 5, 6, 7] : order;
  for (const [index, seat] of places.entries()) {
    record(s, 'placement.final', { playerId: ids[seat] }, { rank: index + 1 });
    if (index) record(s, 'eliminationRound', { playerId: ids[seat] },
      { gameRound: key === 'pufferfish' && seat === 0 ? 12
        : ['wolf', 'spider'].includes(key) && seat === 3 || key === 'flamingo' && seat === 4 ? 12 : 20 });
  }
  record(s, 'game.terminal', { kind: 'rules' }, { gameRound: 20 });
  record(s, 'game.clock', {}, { gameRound: 20, phase: 'complete' });
  if (key === 'goshawk') record(s, 'armor.initial', {}, { initialArmorByPlayer:
    Object.fromEntries(ids.map(id => [id, id === 'D' ? 20 : 10])) });
  if (key === 'fox') for (const kind of ['opponent.next', 'opponent.actual'])
    record(s, kind, { playerId: 'A', gameRound: 4 }, { opponentId: 'D', corpse: false });
  if (['wolf', 'spider', 'flamingo'].includes(key)) {
    const killer = key === 'flamingo' ? 'D' : 'A', victim = key === 'flamingo' ? 'E' : 'D';
    record(s, 'kill', { victimId: victim, gameRound: 12 }, { killerId: killer, lethal: true,
      alivePlayerIds: ids.filter(id => id !== victim) });
    closed(s, 'kills', killer);
    if (key === 'spider') closed(s, 'kills', 'D');
  }
  if (key === 'hedgehog') record(s, 'damage', { playerId: 'A', gameRound: 12, occurrence: 1 },
    { killerId: 'D', damage: 10, outcome: 'loss' });
  if (key === 'peacock') for (const gameRound of [10, 12, 14]) record(s, 'tribe.count',
    { playerId: 'A', gameRound, tribes: ['野兽'] }, { opponentId: 'D', selfCount: 2, opponentCount: 2 });
  if (key === 'owl') record(s, 'battle.result', { playerId: 'A', gameRound: 12 },
    { opponentId: 'D', outcome: 'win', corpse: false, lethal: false });
  if (key === 'dog') {
    record(s, 'survival.killable', { playerId: 'A', gameRound: 12 },
      { opponentId: 'D', killable: true, survived: true, hasIceBlock: false });
    closed(s, 'survival');
  }
  if (key === 'rooster') {
    record(s, 'armor.terminal', { playerId: 'A', gameRound: 20 }, { armor: 1 });
    record(s, 'battle.courage', { playerId: 'A', gameRound: 12 },
      { opponentId: 'D', selfHealth: 10, opponentHealth: 20, damage: 10 });
    closed(s, 'courage'); closed(s, 'kills', 'A', true);
  }
  const board = [...order.filter(seat => seat !== 0), 0].map((seat, index) => ({ playerId: ids[seat],
    place: index + 1, health: seat === 0 ? 0 : 30 }));
  if (key === 'pufferfish') record(s, 'board.recruitStart', { gameRound: 13 }, { players: board });
  // Every shared placement used by the oracle must come from the generic ledger.
  for (const playerId of ids) {
    const placement = createRoomFacts(s.productRoom()).get('placement.final', { playerId });
    const id = ledger(s).find(row => row.kind === 'placement.final' && row.key.playerId === playerId).id;
    assert.equal(placement.source, 'human');
    assert.ok(placement.refs.some(ref => ref.identity.factId === id));
  }
}

function correction(s, key) {
  if (!criticalFact[key]) return;
  const semantics = () => derive(s).effects
    .filter(row => row.source.animalKey === key && row.source.subjectId === 'A')
    .map(row => ({ kind: row.kind, recipient: row.recipient ?? null, delta: row.delta ?? null,
      rule: row.rule ?? null, round: row.round ?? null }));
  const original = semantics(), row = ledger(s).find(fact => fact.kind === criticalFact[key] && fact.status === 'accepted');
  s.withdraw(row.id);
  assert.notDeepEqual(semantics(), original, `${key} must react to withdrawn physical evidence`);
  record(s, row.kind, row.key, row.value);
  assert.deepEqual(semantics(), original);
}

function compliance(s, key, effects) {
  if (!restriction[key]) return;
  const rule = restriction[key], rows = effects.filter(row => row.kind === 'constraint' && row.rule === rule);
  const expected = key === 'fox' || key === 'goshawk' ? ['D'] : ids.filter(id => key !== 'pangolin' || id !== 'A');
  assert.deepEqual([...new Set(rows.map(row => row.recipient))].sort(), [...expected].sort());
  assert.equal(rows.length, key === 'pangolin' ? 14 : expected.length);
  assert.deepEqual([...new Set(rows.map(row => row.round))].sort(), key === 'pangolin' ? [1, 2]
    : key === 'goshawk' ? [1] : [4]);
  const effect = rows.find(row => row.recipient === 'D'), gameRound = key === 'pangolin' ? 1
    : key === 'goshawk' ? 3 : 4;
  const query = { playerId: effect.recipient, gameRound }, definition = CONSTRAINT_DEFINITIONS.find(row => row.rule === rule);
  const verdict = () => evaluateConstraint(definition, createRoomFacts(s.productRoom()), query, effect).state;
  if (key === 'cat' || key === 'rabbit') {
    record(s, 'tavern.upgrade', query, { upgraded: key === 'cat', fromTier: 1,
      toTier: key === 'cat' ? 2 : 1, explicitEvent: key === 'cat' });
    if (key === 'rabbit') record(s, 'tavern.affordability', query,
      { canUpgrade: true, exceptionAccepted: false, shortfall: 0 });
    assert.equal(verdict(), 'violated');
    if (key === 'rabbit') {
      const row = ledger(s).at(-1);
      s.revise(row.id, row.key, { canUpgrade: false, exceptionAccepted: true, shortfall: 1 });
      assert.equal(verdict(), 'notApplicable');
    }
  } else if (key === 'goshawk') {
    for (const gameRound of [1, 2, 3]) record(s, 'darkGift.count', { ...query, gameRound }, { used: 1 });
    assert.equal(verdict(), 'violated');
  } else {
    record(s, 'board.minionCount', query, { count: key === 'fox' ? 7 : 0, cannotPlay: false });
    assert.equal(verdict(), key === 'fox' ? 'violated' : 'satisfied');
    const row = ledger(s).at(-1);
    s.revise(row.id, row.key, { count: key === 'fox' ? 6 : 1, cannotPlay: false });
    assert.equal(verdict(), key === 'fox' ? 'satisfied' : 'violated');
  }
}

for (const { key } of scenarioAnimals.filter(animal => animal.key !== 'lion'))
  test(`R1.5 ${key}: validated declaration and generic physical facts → catalog effect`, () => {
    const intercept = ['bear', 'turtle', 'skunk'].includes(key);
    const s = intercept ? fixture(key, 'native', { picks: [key, 'panda', 'deer', 'mouse', 'weasel', 'monkey', 'cat', 'rabbit'], god: 'peacock' })
      : fixture(key);
    let request = null, copy = null;
    if (key === 'parrot') {
      copy = 'parrot-copy'; s.request('A', { mode: 'copy', targetId: 'D' }, { id: copy, stage: 'pre' });
      request = 'parrot-use'; s.request('A', { mode: 'use', targetId: 'D' }, { id: request, stage: 'pre' });
    } else if (pre.has(key)) { request = `${key}-use`; s.request('A', payload(key), { id: request, stage: 'pre' }); }
    if (['cat', 'rabbit', 'fox'].includes(key)) { request = `${key}-use`; s.request('A', payload(key), { id: request, stage: 'during' }); }
    if (key === 'viper') s.command('confirm_viper_target', { requestId: request, payload: { targetId: 'D' } });
    if (['weasel', 'koi'].includes(key)) {
      request = `${key}-use`; s.request('A', payload(key), { id: request, stage: 'post' });
    }
    physicalFacts(s, key);
    const before = s.persisted(), derived = derive(s), subject = 'A';
    assert.deepEqual(s.persisted(), before);
    const own = derived.effects.filter(row => row.source?.animalKey === key && row.source.subjectId === subject);
    const sum = recipient => own.filter(row => row.kind === 'score' && row.recipient === recipient)
      .reduce((total, row) => total + row.delta, 0);
    if (Object.hasOwn(expectedScore, key)) assert.equal(sum(subject), expectedScore[key]);
    if (key === 'mouse') assert.equal(sum('D'), -2);
    if (key === 'deer') assert.equal(sum('D'), 0);
    if (['weasel', 'mandarin-duck'].includes(key)) assert.equal(sum('D'), -1);
    if (key === 'monkey') assert.equal(own.filter(row => row.kind === 'score' && row.delta === 1).length, 8);
    if (key === 'peacock') assert.equal(sum('D'), 3);
    if (key === 'owl') assert.equal(sum('D'), 0.5);
    if (key === 'koi') assert.deepEqual(stored(s.input).declarations.diceRolls.find(row => row.useId === request).dice, [6, 6]);
    if (restriction[key]) assert.ok(own.some(row => row.kind === 'constraint' && row.rule === restriction[key]));
    if (key === 'goshawk') {
      const factId = ledger(s).find(row => row.kind === 'armor.initial').id;
      assert.ok(own.every(row => row.refs.some(ref => ref.kind === 'armor.initial' && ref.identity.factId === factId)));
    }
    if (key === 'panda') { assert.equal(sum('D'), -1); assert.equal(sum('H'), 1); }
    if (key === 'hedgehog') assert.equal(sum('D'), -1);
    if (key === 'viper') assert.equal(sum('D'), -2);
    // Reflecting panda's positive point incurs the catalog's half-point cost.
    if (key === 'skunk') assert.equal(sum(subject), -0.5);
    if (key === 'bear') assert.ok(derived.effects.some(row => row.recipient === subject && row.immune));
    if (key === 'turtle') assert.ok(derived.effects.some(row => row.recipient === subject && row.turtleAdjusted
      && row.delta === 0.5));
    if (key === 'parrot') {
      assert.ok(derived.instances.some(row => row.animalKey === 'mouse' && row.origin === 'copy'
        && row.subject === subject && row.sourceUseId === copy));
      assert.equal(derived.effects.filter(row => row.source?.animalKey === 'mouse' && row.source.origin === 'copy'
        && row.recipient === subject).reduce((total, row) => total + row.delta, 0), 2);
    }
    if (key === 'pufferfish') {
      assert.equal(derived.blasts.length, 1);
      assert.equal(derived.placements.find(row => row.playerId === subject).outcome.value, 8);
      assert.deepEqual(derived.placements.toSorted((a, b) => a.outcome.value - b.outcome.value).map(row => row.playerId),
        [...order.filter(seat => seat !== 0), 0].map(seat => ids[seat]));
    }
    compliance(s, key, own);
    const roots = [request, ...derived.instances.filter(row => row.subject === subject && row.animalKey === key)
      .map(row => row.instanceId)].filter(Boolean).map(encodeURIComponent);
    assert.deepEqual(derived.needs.filter(row => roots.some(root => row.key.startsWith(root + ':'))), []);
    // Every observation came through the judge fact ledger; none from the kit's own fact adapter.
    assert.equal(Object.hasOwn(stored(s.input).live, 'scenarioFacts'), false);
    correction(s, key);
  });
