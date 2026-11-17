import { stored } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import rhino from '#server/engine/rules/animals/rhino.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { createProductionFacts } from '#test/server/engine/rules/kit/production-facts.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const photoSha = 'e992930e3dc557458d8d32e5655b961e978750edcf13b227c2c689927c00555c';
const restrictions = result => result.effects.filter(effect => effect.kind === 'constraint'
  && effect.source.animalKey === 'rhino');
const execution = result => result.obligations.filter(work => work.kind === 'confirmExecution');
const groupFor = (result, playerId) => result.executionGroups.find(group => group.originalRecipient === playerId
  && group.effects[0].source.animalKey === 'rhino');

// 小规则集只装本人和点名交互，不触碰全局 RoomEngine 或默认动物目录。
function fixture({ source = 'native', matchRound = 2, terminal = 12, opponents = [] } = {}) {
  const animals = [rhino, ...opponents, ...(source === 'copy' ? [parrot] : [])];
  const rules = createRuleSet([...new Map(animals.map(animal => [animal.key, animal])).values()], { facts: FACT_DEFINITIONS });
  const s = scenario({ ruleSet: rules, matchRound }).players().rankings(ids);
  if (source === 'god') s.god('rhino', { bind: 'A' });
  else if (source === 'copy') {
    s.pick('B', 'rhino').pick('A', 'parrot')
      .request('A', { mode: 'copy', targetId: 'B' }, { id: 'copy-rhino', stage: 'pre' });
  } else s.pick('A', 'rhino');
  if (terminal != null) s.record('game.terminal', { kind: 'rules' }, { gameRound: terminal });
  let recorded = {};
  // Real derived obligation state and the receipt writer feed the real fact reader.
  const evaluate = (recordedObligations = recorded) => {
    const input = s.build(rules), room = structuredClone(s.clone({ judges: [{ id: 'judge' }] }).productRoom());
    stored(room).live.obligations = recordedObligations;
    return runPipeline({ ...input, facts: createProductionFacts(room), recordedObligations });
  };
  const receipt = (work, { digest = work.digest, actorId = 'judge', actorRole = 'judge' } = {}) => {
    const result = evaluate(), state = result.obligationState, current = state[work.key];
    recorded = recordObligationReceipt(state, { id: `receipt:${work.key}:${actorId}`, key: work.key, digest,
      generation: current.generation, kind: work.kind, actorId, actorRole, at: '2026-11-13T00:00:00.000Z',
      useId: work.useId, instanceId: work.instanceId, scope: s.build(rules).game.scope, audience: work.audience,
      ...(work.content.executionRange ? { executionRange: work.content.executionRange } : {}) });
  };
  return { s, rules, evaluate, receipt };
}

function confirm(f, works = execution(f.evaluate())) {
  for (const work of f.evaluate().obligations.filter(row => row.kind === 'notify'))
    f.receipt(work, { actorId: 'delivery-system', actorRole: 'system' });
  for (const work of works) f.receipt(work);
}

function reflect(f, targetId, { copy = false, god = false } = {}) {
  f.s.pick('D', 'skunk').request('D', { targetId }, { id: 'native-reflect', stage: 'pre' });
  if (copy) f.s.pick('E', 'parrot')
    .request('E', { mode: 'copy', targetId: 'D' }, { id: 'copy-skunk', stage: 'pre' })
    .request('E', { mode: 'use', targetId }, { id: 'copied-reflect', stage: 'pre' });
  if (god) f.s.god('skunk', { bind: 'F' }).request('god', { targetId }, { id: 'god-reflect', stage: 'pre' });
}

test('rhino catalog/photo: original id30/version1107, passive zero-charge and exact master bytes', () => {
  assert.equal(rhino.catalog.id, 30);
  assert.equal(rhino.catalog.changedVersion, '1107');
  assert.equal(rhino.catalog.name, '犀牛');
  assert.equal(rhino.catalog.skill, '铁皮铁甲');
  assert.equal(rhino.catalog.photo.src, 'assets/animal-photos/rhino.webp');
  assert.equal(rhino.catalog.photo.author, 'Charles J. Sharp');
  assert.equal(rhino.catalog.photo.license, 'CC BY-SA 4.0');
  assert.equal(rhino.declare.charges, 0);
  assert.deepEqual(rhino.declare.stages, []);
  assert.equal(rhino.execution.mode, 'two_step');
  assert.equal(rhino.uses.includes('armor.gain'), false);
  const bytes = readFileSync(new URL('../../../../../main/web/assets/animal-photos/rhino.webp', import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), photoSha);
  assert.ok(rhino.catalog.rules.includes('开局英雄初始护甲不受影响'));
  assert.ok(rhino.catalog.rules.includes('寒冰屏障等免死效果不算叠甲'));
});

for (const source of ['native', 'copy', 'god']) {
  test(`rhino/${source}: correct grant, all holders exempt, manual proof settles without skill points`, () => {
    const f = fixture({ source });
    const before = f.evaluate();
    assert.deepEqual(before.diagnostics, []);
    assert.deepEqual(before.needs, []);
    assert.ok(restrictions(before).some(effect => effect.source.origin === (source === 'god' ? 'symbiosis' : source)));
    const exempt = source === 'copy' ? ['A', 'B'] : ['A'];
    assert.deepEqual([...new Set(restrictions(before).map(effect => effect.recipient))].sort(), ids.filter(id => !exempt.includes(id)));
    assert.ok(before.executionGroups.every(group => !group.completed));
    confirm(f);
    const after = f.evaluate();
    assert.ok(after.executionGroups.every(group => group.completed && group.confirmed));
    assert.equal(after.effects.some(effect => effect.kind === 'score' && effect.source.animalKey === 'rhino'), false);
    assert.equal(after.settlement.state, 'ready');
    assert.equal(after.settlement.results.find(row => row.playerId === 'A').finalScore, 9);
  });
}

test('rhino holders: every native/copy/God holder is exempt from every source, no cross-source restriction', () => {
  const f = fixture({ opponents: [parrot] });
  f.s.pick('B', 'parrot').request('B', { mode: 'copy', targetId: 'A' }, { id: 'second-holder', stage: 'pre' })
    .god('rhino', { bind: 'C' });
  const result = f.evaluate();
  assert.deepEqual(new Set(restrictions(result).map(effect => effect.source.origin)), new Set(['native', 'copy', 'symbiosis']));
  assert.equal(restrictions(result).some(effect => ['A', 'B', 'C'].includes(effect.recipient)), false);
  assert.deepEqual([...new Set(result.obligations.filter(work => work.kind === 'notify').flatMap(work => work.audience))].sort(),
    ['D', 'E', 'F', 'G', 'H']);
});

test('rhino God first game: effect starts at9; a later holder exemption cannot erase rounds1–8', () => {
  const godOnly = fixture({ source: 'god', matchRound: 1 });
  assert.ok(restrictions(godOnly.evaluate()).every(effect => effect.window.fromRound === 9));
  const ended = fixture({ source: 'god', matchRound: 1, terminal: 8 });
  assert.deepEqual(restrictions(ended.evaluate()), []);
  assert.equal(ended.evaluate().obligations.some(work => work.kind === 'notify'), false);
  const f = fixture({ matchRound: 1 });
  f.s.god('rhino', { bind: 'B' });
  const result = f.evaluate();
  const beforeBinding = restrictions(result).filter(effect => effect.source.origin === 'native' && effect.recipient === 'B');
  assert.deepEqual(beforeBinding.map(effect => effect.window), [{ fromRound: 1, throughRound: 8 }]);
  assert.deepEqual(beforeBinding.map(effect => effect.notificationWindow), [{ fromRound: 1, throughRound: 8 }]);
  assert.equal(restrictions(result).some(effect => effect.recipient === 'B' && effect.window.throughRound >= 9), false);
});

test('rhino odd reflection: restricted player becomes exempt, never must gain armor; reward waits for real endpoint', () => {
  const f = fixture({ opponents: [skunk] });
  reflect(f, 'B');
  let result = f.evaluate();
  assert.deepEqual(new Set(restrictions(result).filter(effect => effect.originalRecipient === 'B').map(effect => effect.rule)),
    new Set(['armor.gainExempt']));
  assert.equal(result.obligations.some(work => ['notify', 'acknowledge', 'evidence', 'confirmExecution'].includes(work.kind)
    && work.audience.includes('B')), false);
  assert.equal(groupFor(result, 'B').completed, false);
  assert.equal(result.effects.some(effect => effect.reflectionReward), false);
  f.s.record('game.clock', {}, { gameRound: 11, phase: 'recruit' }, { id: 'clock' });
  assert.equal(f.evaluate().effects.some(effect => effect.reflectionReward), false);
  f.s.revise('clock', {}, { gameRound: 12, phase: 'recruit' });
  result = f.evaluate();
  assert.deepEqual(result.effects.filter(effect => effect.reflectionReward).map(effect => [effect.recipient, effect.delta]), [['D', 0.5]]);
  assert.equal(restrictions(result).some(effect => /mustGain|gainRequired/.test(effect.rule)), false);
});

test('rhino holder reflection: only holder privilege reverses, manual execution proof is still required', () => {
  const f = fixture({ opponents: [skunk] });
  reflect(f, 'A');
  let result = f.evaluate();
  const holderEffects = restrictions(result).filter(effect => effect.recipient === 'A');
  assert.ok(holderEffects.length > 0);
  assert.ok(holderEffects.every(effect => effect.rule === 'armor.noGain' && effect.originalRule === 'armor.gainExempt'));
  assert.equal(groupFor(result, 'A').completed, false);
  confirm(f, execution(result).filter(work => work.audience.includes('A')));
  result = f.evaluate();
  assert.equal(groupFor(result, 'A').completed, true);
  assert.deepEqual(result.effects.filter(effect => effect.reflectionReward).map(effect => [effect.recipient, effect.delta]), [['D', 0.5]]);
});

test('rhino even/three reflection: restore restriction or exemption, per-layer shares retain fixed signs', () => {
  const even = fixture({ opponents: [skunk, parrot] });
  reflect(even, 'B', { copy: true });
  let result = even.evaluate();
  assert.ok(restrictions(result).filter(effect => effect.originalRecipient === 'B').every(effect => effect.rule === 'armor.noGain'));
  confirm(even);
  result = even.evaluate();
  assert.deepEqual(result.effects.filter(effect => effect.reflectionReward).map(effect => [effect.recipient, effect.delta]).sort(),
    [['D', -0.5], ['E', 0.5]]);
  const holder = fixture({ opponents: [skunk, parrot] });
  reflect(holder, 'A', { copy: true });
  assert.equal(restrictions(holder.evaluate()).some(effect => effect.recipient === 'A'), false);
  const three = fixture({ opponents: [skunk, parrot] });
  reflect(three, 'B', { copy: true, god: true });
  three.s.record('game.clock', {}, { gameRound: 12, phase: 'recruit' });
  result = three.evaluate();
  assert.ok(restrictions(result).filter(effect => effect.originalRecipient === 'B').every(effect => effect.rule === 'armor.gainExempt'));
  assert.deepEqual(result.effects.filter(effect => effect.reflectionReward).map(effect => [effect.recipient, effect.delta]).sort(),
    [['D', 0.5], ['E', -0.5], ['F', 0.5]]);
});

test('rhino bear: immune recipients have no execution work or skill penalty', () => {
  const f = fixture({ opponents: [bear, parrot] });
  f.s.pick('B', 'bear').pick('C', 'parrot')
    .request('C', { mode: 'copy', targetId: 'B' }, { id: 'copy-bear', stage: 'pre' });
  const result = f.evaluate();
  assert.ok(restrictions(result).filter(effect => ['B', 'C'].includes(effect.recipient)).every(effect => effect.immune === true));
  assert.equal(result.obligations.some(work => work.audience.some(id => ['B', 'C'].includes(id))), false);
  assert.equal(result.effects.some(effect => effect.kind === 'score' && effect.source.animalKey === 'rhino'), false);
});

test('rhino missing proof: all notifications acknowledged, initial armor and stale/manual false/conflict never prove execution', () => {
  const f = fixture();
  const before = f.evaluate();
  let recorded = before.obligationState;
  for (const work of before.obligations.filter(row => row.kind === 'notify' || row.kind === 'acknowledge')) {
    for (const actorId of work.audience) {
      const current = recorded[work.key];
      recorded = recordObligationReceipt(recorded, { id: `receipt:${work.key}:${actorId}`, key: work.key, digest: work.digest,
        generation: current.generation, kind: work.kind, actorId, actorRole: work.kind === 'notify' ? 'system' : 'player',
        at: '2026-11-13T00:00:00.000Z' });
    }
  }
  f.s.record('armor.initial', {}, { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, id === 'B' ? 30 : 0])) });
  let result = f.evaluate(recorded);
  assert.ok(result.executionGroups.every(group => !group.completed && !group.notification));
  assert.equal(result.effects.some(effect => effect.kind === 'score'), false);
  const b = execution(result).filter(work => work.audience.includes('B'));
  assert.throws(() => f.receipt(b[0], { digest: 'stale-digest' }), /Obligation receipt is stale/);
  assert.equal(groupFor(f.evaluate(recorded), 'B').completed, false);
  assert.throws(() => f.s.record('execution.confirmed', { playerId: 'B' }, { confirmed: false }));
  assert.equal(groupFor(f.evaluate(recorded), 'B').completed, false);
  const conflict = fixture();
  // An unbound historical receipt is rejected; no fabricated conflict fact can substitute for it.
  assert.throws(() => conflict.receipt(execution(conflict.evaluate())[0], { actorRole: 'player' }),
    /Receipt cannot complete this obligation/);
  result = conflict.evaluate();
  assert.ok(result.executionGroups.every(group => !group.completed));
  assert.equal(result.effects.some(effect => effect.kind === 'score'), false);
});

test('rhino unknown terminal: unbounded manual receipt cannot pre-complete a whole-game prohibition', () => {
  const f = fixture({ terminal: null });
  const before = f.evaluate();
  assert.ok(execution(before).every(work => work.receiptRole === null && work.content.executionRange.throughRound === null));
  assert.throws(() => confirm(f), /Receipt cannot complete this obligation/);
  const after = f.evaluate();
  assert.ok(after.executionGroups.every(group => !group.completed));
  assert.equal(after.effects.some(effect => effect.kind === 'score'), false);
});
