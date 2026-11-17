import { stored, withStored } from '#test/server/support/room-builder.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import koala from '#server/engine/rules/animals/koala.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import rabbit from '#server/engine/rules/animals/rabbit.mjs';
import cat from '#server/engine/rules/animals/cat.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { validateSchemaValue } from '#server/engine/rules/kernel/declarations.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

const rulesFor = (...opponents) => createRuleSet([koala, ...opponents],
  { facts: FACT_DEFINITIONS, constraints: opponents.some(animal => animal.key === rabbit.key || animal.key === cat.key)
    ? CONSTRAINT_DEFINITIONS.filter(row => ['tavern.mustUpgrade', 'tavern.noUpgrade'].includes(row.rule)) : [] });
const restrictions = result => result.effects.filter(effect => effect.kind === 'constraint'
  && effect.source.animalKey === 'koala');

// 模块边界：真实声明验证、动物登记钩子与规范化输入坐标；命令鉴权与HTTP隐私由房间测试负责。
function fixture({ gameRound = 5, death = null, matchRound = 2, source = 'native', opponents = [] } = {}) {
  const order = death == null ? ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] : ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'A'];
  const rules = rulesFor(...opponents), s = scenario({ ruleSet: rules, matchRound })
    .players().rankings(order);
  if (source === 'god') s.god('koala', { bind: 'A' });
  else if (source === 'copy') {
    s.pick('B', 'koala').pick('A', 'parrot').request('A', { mode: 'copy', targetId: 'B' }, { id: 'grant', stage: 'pre' });
  } else s.pick('A', 'koala');
  s.request(source === 'god' ? 'god' : 'A', { gameRound, ...(source === 'copy' ? { mode: 'use' } : {}) },
    { id: 'koala-use', stage: 'pre' });
  if (death != null) s.record('eliminationRound', { playerId: 'A' }, { gameRound: death }, { id: 'subject-death' });
  const inputs = stored(s.input).facts.abilityInputs;
  const evaluate = () => runPipeline(s.build(rules));
  const record = (registrationId = 'released', fields = {}) => {
    const input = s.build(rules), link = input.links.links.find(row => row.use.id === 'koala-use');
    const registration = koala.registrations.find(row => row.id === registrationId);
    const payload = { confirmed: true, subjectAlive: registrationId === 'released',
      observedRound: gameRound === 1 ? 1 : gameRound - 1, boundary: gameRound === 1 ? 'game_start' : 'before_combat_3s', ...fields };
    const source = s.productRoom();
    const room = withStored(source, { phase: 'playing' });
    const originalUse = declarationUses(room).find(row => row.id === 'koala-use');
    const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
    const ctx = { room, use: originalUse, fail };
    validateSchemaValue(payload, registration.schema);
    const normalized = registration.validate(payload, ctx);
    inputs.push({ id: `announcement-${inputs.length}`, useId: link.use.id, instanceId: link.identity.instanceId,
      registrationId, scope: input.game.scope, basis: registration.basis(ctx), payload: normalized,
      actor: { role: 'judge', id: 'judge' } });
  };
  return { rules, s, inputs, record, evaluate };
}

test('koala declaration: private rounds 1–7, independent copy and first-game God exclusion retain the author rule', () => {
  assert.equal(koala.catalog.id, 31);
  assert.equal(koala.catalog.changedVersion, '1107');
  assert.equal(koala.declare.charges, 1);
  assert.equal(koala.declare.targets.visibility, 'owner_private');
  for (const gameRound of [1, 7]) koala.declare.validate({ gameRound }, { params: koala.params });
  for (const gameRound of [0, 8, undefined, 1.5]) {
    assert.throws(() => koala.declare.validate({ gameRound }, { params: koala.params }), TypeError);
  }
  assert.throws(() => fixture({ source: 'god', matchRound: 1 }), { code: 'unavailable_declaration' });
  for (const source of ['native', 'copy', 'god']) {
    const f = fixture({ source, opponents: source === 'copy' ? [parrot] : [] });
    f.record();
    assert.ok(restrictions(f.evaluate()).some(effect => effect.source.origin === (source === 'god' ? 'symbiosis' : source)));
    assert.equal(restrictions(f.evaluate()).find(effect => effect.source.useId === 'koala-use').round, 5);
  }
});

test('koala announcement: declaration alone creates only private work; real boundary record releases both restrictions without fabricating a countdown', () => {
  const f = fixture();
  assert.deepEqual(restrictions(f.evaluate()), []);
  assert.equal(f.evaluate().obligations.some(work => work.kind === 'notify'), false);
  assert.deepEqual(f.evaluate().obligations.find(work => work.slot === 'announcement').visibility, ['A', 'judge']);
  const registration = koala.registrations.find(row => row.id === 'released');
  assert.deepEqual(registration.actors, ['judge']);
  assert.equal(registration.visibility, 'judge');
  assert.throws(() => f.record('released', { observedRound: 5 }), { status: 409 });
  assert.throws(() => f.record('released', { boundary: 'game_start' }), { status: 409 });
  assert.throws(() => f.record('released', { subjectAlive: false }));
  f.record();
  const result = f.evaluate();
  assert.equal(restrictions(result).length, 16);
  assert.deepEqual(new Set(restrictions(result).map(effect => effect.rule)), new Set(['card.noPlay', 'tavern.sleepNoUpgrade']));
  assert.equal(result.obligations.some(work => work.slot === 'announcement'), false);
  assert.ok(result.obligations.some(work => work.kind === 'notify'));
  assert.equal(result.effects.some(effect => effect.kind === 'score' && effect.source.animalKey === 'koala'), false);
});

test('koala cancellation: earlier death invalidates sleep, same-round order remains unknown, latest matching manual outcome retains audit', () => {
  const early = fixture({ death: 3 });
  early.record();
  assert.deepEqual(restrictions(early.evaluate()), []);
  assert.equal(early.evaluate().obligations.some(work => work.slot === 'announcement'), false);
  const f = fixture({ death: 4 });
  assert.ok(f.evaluate().obligations.some(work => work.slot === 'announcement'));
  for (const state of ['cancelled', 'released', 'cancelled']) f.record(state);
  assert.deepEqual(f.inputs.map(row => row.registrationId), ['cancelled', 'released', 'cancelled']);
  assert.deepEqual(restrictions(f.evaluate()), []);
  assert.equal(f.evaluate().obligations.some(work => work.kind === 'notify'), false);
  f.record();
  assert.equal(restrictions(f.evaluate()).length, 16);
  f.inputs.at(-1).basis.revision += 1;
  assert.deepEqual(restrictions(f.evaluate()), []);
  const first = fixture({ gameRound: 1 });
  assert.throws(() => first.record('released', { boundary: 'before_combat_3s' }), { status: 409 });
  first.record();
  assert.equal(restrictions(first.evaluate()).length, 16);
});

test('koala reflection and immunity: odd layers exempt sleep without demanding play/upgrade, even layers restore restrictions', () => {
  const f = fixture({ opponents: [bear, skunk, parrot] });
  f.s.pick('C', 'bear').pick('D', 'skunk').request('D', { targetId: 'B' }, { id: 'reflect', stage: 'pre' });
  f.record();
  let result = f.evaluate();
  assert.ok(restrictions(result).filter(effect => effect.originalRecipient === 'B').every(effect =>
    ['card.sleepExempt', 'tavern.sleepExempt'].includes(effect.rule)));
  assert.ok(restrictions(result).filter(effect => effect.recipient === 'C').every(effect => effect.immune === true));
  assert.equal(restrictions(result).some(effect => /mustPlay|mustUpgrade/.test(effect.rule)), false);
  assert.equal(result.obligations.some(work => ['notify', 'acknowledge', 'evidence'].includes(work.kind)
    && work.audience.includes('B')), false);
  assert.equal(result.effects.filter(effect => effect.reflectionReward).length, 0, 'unknown current clock cannot award a future reversal');
  f.s.record('game.clock', {}, { gameRound: 5, phase: 'recruit' }, { id: 'actual-clock' });
  result = f.evaluate();
  assert.deepEqual(result.effects.filter(effect => effect.reflectionReward).map(effect => [effect.recipient, effect.delta]), [['D', 0.5]]);
  f.s.pick('E', 'parrot').request('E', { mode: 'copy', targetId: 'D' }, { id: 'copy-reflect', stage: 'pre' })
    .request('E', { targetId: 'B', mode: 'use' }, { id: 'copied-reflect', stage: 'pre' });
  result = f.evaluate();
  assert.deepEqual(new Set(restrictions(result).filter(effect => effect.originalRecipient === 'B').map(effect => effect.rule)),
    new Set(['card.noPlay', 'tavern.sleepNoUpgrade']));
  assert.ok(result.obligations.some(work => work.kind === 'notify' && work.audience.includes('B')));
  assert.equal(canonicalText(f.inputs).includes('token'), false);
});

test('koala priority: real announced sleep supersedes rabbit must-upgrade, including a reflected cat requirement, only for the same recipients and round', () => {
  const f = fixture({ opponents: [rabbit, cat, skunk] });
  f.s.pick('B', 'rabbit').request('B', { gameRound: 4 }, { id: 'rabbit-use', stage: 'during' })
    .pick('C', 'cat').request('C', { gameRound: 4 }, { id: 'cat-use', stage: 'during' })
    .pick('D', 'skunk').request('D', { targetId: 'E' }, { id: 'reflect-e', stage: 'pre' });
  const before = f.evaluate();
  assert.ok(before.effects.some(effect => effect.source.useId === 'rabbit-use' && effect.rule === 'tavern.mustUpgrade'
    && effect.notApplicable !== true));
  f.record();
  const after = f.evaluate();
  assert.ok(after.effects.some(effect => effect.source.useId === 'rabbit-use' && effect.recipient === 'A'
    && effect.notApplicable === true && effect.precedence.supersededBy.length > 0));
  assert.ok(after.effects.some(effect => effect.source.useId === 'cat-use' && effect.originalRecipient === 'E'
    && effect.rule === 'tavern.mustUpgrade' && effect.notApplicable !== true), 'odd reflection exempts E from sleep and leaves its real upgrade requirement');
  assert.ok(after.effects.some(effect => effect.source.useId === 'cat-use' && effect.recipient === 'A'
    && effect.rule === 'tavern.noUpgrade' && effect.notApplicable !== true));
  assert.equal(after.effects.some(effect => effect.kind === 'score' && effect.source.animalKey === 'koala'), false);
});

test('koala signature restoration permits only the two recorded announcement inputs and exact observedRound leaf', () => {
  const input = { animalKey: 'koala', registrationId: 'released' };
  for (const registrationId of ['released', 'cancelled'])
    assert.equal(koala.records.signaturePath({ ...input, registrationId }, ['payload', 'observedRound']), true);
  for (const [record, path] of [
    [{ ...input, registrationId: 'other' }, ['payload', 'observedRound']],
    [{ ...input, animalKey: 'other' }, ['payload', 'observedRound']],
    [input, ['basis', 'observedRound']], [input, ['payload', 'gameRound']],
    [input, ['payload', 'observedRound', 'extra']],
  ]) assert.equal(koala.records.signaturePath(record, path), false);
});
