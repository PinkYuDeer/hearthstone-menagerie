import test from 'node:test';
import assert from 'node:assert/strict';
import { applyConstraintPrecedence } from '#server/engine/rules/kernel/constraint-precedence.mjs';
import { constraintRegistryErrors } from '#server/engine/rules/constraints/catalog.mjs';
import { defineConstraint } from '#server/engine/rules/constraints/define.mjs';
import { uniqueEffects, constraint } from '#server/engine/rules/kernel/effects.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { projectSkillNotices } from '#server/engine/room/projections/notice-projection.mjs';

const source = { instanceId: 'native:A:synthetic', animalKey: 'synthetic', ownerId: 'A', subjectId: 'A', origin: 'native' };
const effect = (key, rule, recipient, from = 1, until = from, extra = {}) => ({ key, kind: 'constraint', rule, recipient,
  round: from, window: { fromRound: from, throughRound: until }, source, tags: ['directed'], refs: [], ...extra });
const definition = (rule, supersedes = [], extra = {}) => defineConstraint({ rule, onReflect: { redirect: 'source' },
  compliance: { fact: 'execution.confirmed', check: () => 'unknown' }, exceptions: [], params: {},
  penalty: { requirement: 'manual-proof', delta: -3 }, notice: rule, supersedes, ...extra });
const rules = () => [definition('sleep', ['upgrade']), definition('upgrade')];

const segments = rows => rows.map(row => ({ rule: row.rule, recipient: row.recipient,
  from: row.window.fromRound, until: row.window.throughRound, inactive: row.notApplicable === true }));

test('without metadata or overlapping same-recipient effects the original effect array remains unchanged', () => {
  const rows = [effect('upgrade', 'upgrade', 'B', 2, 3)];
  assert.equal(applyConstraintPrecedence(rows, { constraints: [definition('upgrade')] }), rows);
  const disjoint = [effect('sleep', 'sleep', 'C', 2), ...rows];
  assert.deepEqual(applyConstraintPrecedence(disjoint, { constraints: rules() }), disjoint);
});

test('a minimal set can declare precedence over an omitted rule without loading the omitted ability', () => {
  const rows = [effect('sleep', 'sleep', 'B', 2)];
  assert.deepEqual(applyConstraintPrecedence(rows, { constraints: [definition('sleep', ['upgrade'])] }), rows);
});

test('partial overlap splits unique causal segments, keeps other recipients and preserves source identity', () => {
  const rows = [effect('sleep', 'sleep', 'B', 3, 4), effect('upgrade', 'upgrade', 'B', 2, 5),
    effect('other', 'upgrade', 'C', 2, 5)];
  const result = applyConstraintPrecedence(rows, { constraints: rules() });
  assert.deepEqual(segments(result), [
    { rule: 'sleep', recipient: 'B', from: 3, until: 4, inactive: false },
    { rule: 'upgrade', recipient: 'B', from: 2, until: 2, inactive: false },
    { rule: 'upgrade', recipient: 'B', from: 3, until: 4, inactive: true },
    { rule: 'upgrade', recipient: 'B', from: 5, until: 5, inactive: false },
    { rule: 'upgrade', recipient: 'C', from: 2, until: 5, inactive: false },
  ]);
  assert.equal(new Set(result.map(row => row.key)).size, result.length);
  assert.equal(uniqueEffects(result).length, result.length);
  for (const row of result.filter(row => row.rule === 'upgrade' && row.recipient === 'B')) {
    assert.deepEqual(row.source, source);
    assert.equal(row.precedence.originalKey, 'upgrade');
  }
  assert.deepEqual(result.find(row => row.notApplicable).precedence.supersededBy, ['sleep']);
});

test('immune or exempt superseders never cover instructions; only effective highest rules in a chain suppress lower ones', () => {
  for (const extra of [{ immune: true }, { notApplicable: true }]) {
    const rows = [effect('sleep', 'sleep', 'B', 2, 2, extra), effect('upgrade', 'upgrade', 'B', 2)];
    assert.deepEqual(applyConstraintPrecedence(rows, { constraints: rules() }), rows);
  }
  const exempt = [definition('sleep', ['upgrade'], { exempt: true }), definition('upgrade')];
  const rows = [effect('sleep', 'sleep', 'B', 2), effect('upgrade', 'upgrade', 'B', 2)];
  assert.deepEqual(applyConstraintPrecedence(rows, { constraints: exempt }), rows);
  const chain = [definition('top', ['sleep']), ...rules()];
  const result = applyConstraintPrecedence([effect('top', 'top', 'B', 2), ...rows], { constraints: chain });
  assert.equal(result.find(row => row.rule === 'sleep').notApplicable, true);
  assert.equal(result.find(row => row.rule === 'upgrade').notApplicable, undefined);
});

test('the real pipeline audits covered segments but generates execution and notices only for surviving rounds', () => {
  const constraints = rules();
  const animal = defineAnimal({ key: 'elephant', archetype: 'passiveTrigger', status: 'released', uses: ['execution.confirmed'],
    params: {}, paramsSchema: { type: 'object', additionalProperties: false },
    interactions: { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none', copy: 'allowed', symbiosis: 'window' },
    execution: { rules: ['sleep', 'upgrade'], mode: 'notification', audience: 'affected', notice: { targets: 'global' } },
    present: { catalogKey: 'elephant', formKey: null, texts: {} }, constraints,
    emit(activation) { return { effects: [
      constraint(activation, 'sleep', 'B', 'sleep', { round: 3, window: { fromRound: 3, throughRound: 4 } }),
      constraint(activation, 'upgrade', 'B', 'upgrade', { round: 2, window: { fromRound: 2, throughRound: 5 } }),
    ], needs: [] }; } });
  const ruleSet = createRuleSet([animal], { facts: FACT_DEFINITIONS });
  const game = scenario({ ruleSet }).players(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']).pick('A', 'elephant')
    .rankings(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  const input = game.build(ruleSet), result = runPipeline(input);
  const covered = result.effects.filter(row => row.notApplicable);
  assert.equal(covered.length, 1);
  assert.deepEqual(covered[0].source, result.effects.find(row => row.rule === 'upgrade').source);
  const instructions = result.executionGroups.flatMap(group => group.instructions);
  assert.deepEqual(instructions.filter(row => row.rule === 'upgrade').map(row => row.gameRound), [2, 5]);
  assert.deepEqual(instructions.filter(row => row.rule === 'sleep').map(row => row.gameRound), [3, 4]);
  assert.equal(result.penalties.length, 0);
  const notice = projectSkillNotices(input.room, { ...input, ...result }, { isJudge: true })[0];
  assert.ok(notice.effectSegments.every(segment => segment.rule !== 'upgrade'
    || segment.fromRound === 2 && segment.throughRound === 2 || segment.fromRound === 5 && segment.throughRound === 5));
});

test('supersedes rejects unknown targets, self-reference, duplicate names and dependency cycles at registration', () => {
  assert.throws(() => definition('sleep', ['upgrade', 'upgrade']), /supersedes/);
  assert.throws(() => definition('sleep', ['sleep']), /supersedes/);
  assert.ok(constraintRegistryErrors([definition('sleep', ['missing'])], [{ kind: 'execution.confirmed' }])
    .some(message => message.includes('unregistered supersedes')));
  const cycle = [definition('sleep', ['upgrade']), definition('upgrade', ['sleep'])];
  assert.ok(constraintRegistryErrors(cycle, [{ kind: 'execution.confirmed' }]).some(message => message.includes('cycle')));
  assert.throws(() => applyConstraintPrecedence([], { constraints: cycle }), /cycle/);
});
