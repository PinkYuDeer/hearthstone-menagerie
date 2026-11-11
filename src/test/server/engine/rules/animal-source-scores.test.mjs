import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMAL_KEYS, loadRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { INGEST_COMMANDS } from '#server/engine/room/commands/ingest.mjs';
import { fixture as sourceFixture, ids, order } from '#test/server/engine/rules/support/source-fixture.mjs';

const rules = loadRuleSet();
const commandDefinitions = INGEST_COMMANDS.filter(command => command.type === 'confirm_viper_target');
const fixture = (key, source) => sourceFixture(key, source, { ruleSet: rules, commandDefinitions });

// Rules layer (stage 08b task 5): each animal from each source — native, copied by
// a parrot, borrowed by God — scored from the same fixture as the room cases in
// support/animal-cases.mjs (the room fixture is support/source-fixture.mjs). Inputs only enter through production validation:
// declarations through validateDeclaration, facts through the judge fact ledger,
// execution records through the pure production command. No room or engine.
const pre = new Set(['mouse', 'deer', 'skunk', 'viper', 'monkey', 'goshawk', 'wolf', 'spider', 'mandarin-duck', 'peacock', 'owl', 'flamingo']);
const during = new Set(['lion', 'cat', 'rabbit', 'fox']);
const post = new Set(['koi', 'weasel']);
const sources = ['native', 'copy', 'god'];

const input = key => {
  switch (key) {
    case 'mouse': case 'deer': case 'skunk': case 'spider': case 'mandarin-duck': case 'flamingo': case 'weasel': return { targetId: 'D' };
    case 'viper': return { gameRound: 10, targetRank: 2 };
    case 'monkey': return { predictions: order.map((seat, index) => ({ playerId: ids[seat], rank: index + 1 })) };
    case 'wolf': return { targetIds: ['D', 'E', 'F'] };
    case 'peacock': return { gameRounds: [10, 12, 14], tribes: ['野兽'] };
    case 'owl': case 'lion': return { gameRound: 10 };
    case 'cat': case 'rabbit': case 'fox': return { effectiveRound: 4, gameRound: 3 };
    default: return {};
  }
};
const stageOf = key => pre.has(key) ? 'pre' : during.has(key) ? 'during' : post.has(key) ? 'post' : null;
const coverage = (s, playerId, metric, noTrigger = true) => s.record('kill.coverage', { playerId, metric, fromRound: 1, throughRound: 20 },
  { closed: true, complete: true, noTrigger }, { id: `coverage:${playerId}:${metric}` });

/** Declarations, physical facts and execution records of the room case, then one derivation. */
export function scoreCase(key, source) {
  const s = fixture(key, source), actor = source === 'god' ? 'god' : 'A';
  const use = (payload, options) => s.request(actor, { ...payload, ...(source === 'copy' ? { mode: 'use' } : {}) },
    { id: `use:${key}`, stage: stageOf(key), ...options });
  if (source === 'copy') s.request('A', { mode: 'copy', targetId: 'B' }, { id: 'grant', stage: 'pre' });
  if (key === 'parrot') {
    s.request(actor, { mode: 'copy', targetId: 'D' }, { id: 'parrot-grant', stage: 'pre' });
    s.request(actor, { mode: 'use', targetId: 'D' }, { id: 'use:parrot', stage: 'pre' });
  } else if (stageOf(key)) use(input(key));
  if (key === 'koi') s.dice('use:koi', [6, 6]);
  if (key === 'viper') s.command('confirm_viper_target', { requestId: 'use:viper', payload: { targetId: 'D' } });
  const deaths = ['wolf', 'spider'].includes(key) ? { 3: 12 } : key === 'flamingo' ? { 4: 12 } : key === 'pufferfish' ? { 0: 12 } : {};
  const ranking = key === 'pufferfish' ? [...order.filter(seat => seat !== 0), 0] : order;
  for (const [index, seat] of ranking.entries()) {
    s.record('placement.final', { playerId: ids[seat] }, { rank: index + 1 });
    if (index) s.record('eliminationRound', { playerId: ids[seat] }, { gameRound: deaths[seat] ?? 20 });
  }
  if (key === 'lion') s.record('board.recruitStart', { gameRound: 11 }, { players: order.map((seat, index) => ({ playerId: ids[seat], place: index + 1, health: 30 })) });
  if (key === 'goshawk') {
    s.record('armor.initial', {}, { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, id === 'A' ? 0 : 10])) });
    s.record('game.terminal', { kind: 'rules' }, { gameRound: 20 });
  }
  if (key === 'fox') s.record('opponent.actual', { playerId: 'A', gameRound: 4 }, { opponentId: 'D', ghost: false });
  if (['wolf', 'spider', 'flamingo'].includes(key)) {
    const killer = key === 'flamingo' ? 'D' : 'A', victim = key === 'flamingo' ? 'E' : 'D';
    s.record('kill', { victimId: victim, gameRound: 12 }, { killerId: killer, lethal: true, alivePlayerIds: ids.filter(id => id !== victim) });
    coverage(s, killer, 'kills', false);
    if (key === 'spider') coverage(s, 'D', 'kills');
  }
  if (key === 'hedgehog') {
    s.record('damage', { playerId: 'A', gameRound: 12, occurrence: 1 }, { killerId: 'D', damage: 10, outcome: 'loss' });
    if (source === 'copy') coverage(s, 'B', 'damage');
  }
  if (key === 'peacock') for (const gameRound of [10, 12, 14]) s.record('tribe.count', { playerId: 'A', gameRound, tribes: ['野兽'] },
    { opponentId: 'D', selfCount: 2, opponentCount: 2 });
  if (key === 'owl') s.record('battle.result', { playerId: 'A', gameRound: 12 }, { opponentId: 'D', outcome: 'win', ghost: false, lethal: false });
  if (key === 'dog') {
    s.record('survival.killable', { playerId: 'A', gameRound: 12 }, { opponentId: 'D', killable: true, survived: true, hasIceBlock: false });
    coverage(s, 'A', 'survival', false);
    if (source === 'copy') coverage(s, 'B', 'survival');
  }
  if (key === 'rooster') for (const holder of source === 'copy' ? ['A', 'B'] : ['A']) {
    coverage(s, holder, 'kills'); coverage(s, holder, 'courage', false);
    s.record('battle.courage', { playerId: holder, gameRound: 12 }, { opponentId: 'D', selfHealth: 40, opponentHealth: 30, damage: 5 });
    // The first-placed rooster's armored win needs its terminal armor (the room case records 0).
    if (holder === ids[order[0]]) s.record('armor.terminal', { playerId: holder, gameRound: 20 }, { armor: 0 });
  }
  if (key === 'pufferfish') {
    s.record('kill', { victimId: 'A', gameRound: 12 }, { killerId: 'D', lethal: true, alivePlayerIds: ids.filter(id => id !== 'A') });
    s.record('board.recruitStart', { gameRound: 13 }, { players: ranking.map((seat, index) => ({ playerId: ids[seat], place: index + 1, health: seat === 0 ? 0 : 30 })) });
  }
  // Postgame declarations by the seat-2 weasel against turtle (seat 0) and skunk's target (seat 3).
  if (['turtle', 'skunk'].includes(key)) s.request('C', { targetId: key === 'turtle' ? 'A' : 'D' }, { id: 'use:weasel-C', stage: 'post' });
  return { s, result: deriveScores(rules, s.productRoom()) };
}

const expectedFinal = key => ({ elephant: 7, mouse: 7, deer: 7, weasel: 6, skunk: 5.5, monkey: 13, wolf: 7, spider: 6, 'mandarin-duck': 6,
  hedgehog: 5, peacock: 8, owl: 5.5, rooster: 1, flamingo: 6.5, dog: 6, koi: 11, pufferfish: 1, parrot: 7 })[key] ?? 5;
const final = (result, playerId) => result.settlement.results.find(row => row.playerId === playerId).finalScore;

assert.deepEqual([...ANIMAL_KEYS].sort(), [...new Set([...pre, ...during, ...post, 'elephant', 'turtle', 'bear', 'panda', 'hedgehog',
  'rooster', 'pufferfish', 'dog', 'pangolin', 'parrot'])].sort());

for (const key of ANIMAL_KEYS.filter(key => ![
  'elephant', 'rooster', 'lion', 'cat', 'rabbit', 'fox', 'pangolin', 'goshawk',
  'mouse', 'deer', 'weasel', 'monkey', 'wolf', 'spider',
].includes(key))) for (const source of sources) {
  if (key === 'parrot' && source === 'copy') continue;
  test(`animal source score ${key}/${source}: validated declarations and facts → settlement`, () => {
    const { s, result } = scoreCase(key, source);
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(final(result, 'A'), key === 'panda' && source === 'copy' ? 6 : expectedFinal(key), `${key}/${source} final score`);
    if (key === 'panda') { assert.equal(final(result, 'D'), source === 'copy' ? 7 : 6); assert.equal(final(result, 'H'), source === 'copy' ? 3 : 2); }
    if (key === 'turtle') assert.ok(result.settlement.results.find(row => row.playerId === 'A').trace.some(entry => entry.turtleAdjusted && entry.delta === 0));
    if (key === 'viper') assert.equal(final(result, 'D'), 5);
    if (key === 'hedgehog') assert.equal(final(result, 'D'), 6);
    if (key === 'skunk') assert.equal(final(result, 'D'), 8);
    if (key === 'mouse') assert.equal(final(result, 'D'), 5);
    if (key === 'mandarin-duck') assert.equal(final(result, 'D'), 6);
    // The seat-2 weasel's declaration belongs after the game: during play the validator refuses it.
    if (key === 'bear') assert.throws(() => s.request('C', { targetId: 'A' }, { id: 'early-weasel', stage: 'during' }), { status: 409 });
    if (key === 'lion') assert.ok(result.effects.some(row => row.kind === 'constraint' && row.source?.animalKey === 'lion' && row.recipient === 'H'));
    if (key === 'koi') {
      const use = s.input.current.skills.find(row => row.id === 'use:koi');
      assert.deepEqual(s.input.current.locks[use.operationId], [6, 6]);
      assert.throws(() => s.request(source === 'god' ? 'god' : 'A', source === 'copy' ? { mode: 'use' } : {}, { id: 'use:koi-again', stage: 'post' }), { status: 409 });
    }
    // Order notices: the audience of the acknowledge obligations the derivation opens for this animal.
    const notified = [...new Set((result.obligations ?? []).filter(row => row.kind === 'acknowledge'
      && String(row.instanceId ?? '').endsWith(`:${key}`)).flatMap(row => row.audience ?? []))].sort();
    // Pangolin exempts every holder: with a copy, both the parrot (A) and the donor (B).
    if (key === 'pangolin') assert.deepEqual(notified, ids.filter(id => id !== 'A' && (source !== 'copy' || id !== 'B')));
    if (['cat', 'rabbit'].includes(key)) assert.deepEqual(notified, ids);
    if (key === 'fox') assert.deepEqual(notified, ['D']);
    if (key === 'goshawk') assert.deepEqual(notified, ids.filter(id => id !== 'A'));
    if (key === 'pufferfish') assert.equal(result.placements.toSorted((a, b) => a.outcome.value - b.outcome.value).at(-1).playerId, 'A');
  });
}

// A game deals one parrot, so a parrot can only meet a parrot by copying itself (the old room case).
test('animal source score parrot/copy: a parrot cannot copy a parrot → validator rejects, native placement only', () => {
  const s = fixture('parrot', 'native');
  assert.throws(() => s.request('A', { mode: 'copy', targetId: 'A' }, { id: 'self-copy', stage: 'pre' }), { status: 400 });
  assert.throws(() => fixture('parrot', 'copy'), /dealt once/);
  for (const [index, seat] of order.entries()) {
    s.record('placement.final', { playerId: ids[seat] }, { rank: index + 1 });
    if (index) s.record('eliminationRound', { playerId: ids[seat] }, { gameRound: 20 });
  }
  const result = deriveScores(rules, s.productRoom());
  assert.equal(result.settlement.state, 'ready');
  assert.equal(final(result, 'A'), 5);
});
