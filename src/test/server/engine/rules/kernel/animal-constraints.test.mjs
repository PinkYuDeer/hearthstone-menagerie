import test from 'node:test';
import assert from 'node:assert/strict';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { defineConstraint } from '#server/engine/rules/constraints/define.mjs';
import { registryErrors } from '#server/engine/rules/kernel/registry-check.mjs';
import { createSourceCatalog } from '#server/engine/rules/source-catalog.mjs';
import { projectSkillNotices } from '#server/engine/room/projections/notice-projection.mjs';
import { constraint as constraintEffect } from '#server/engine/rules/kernel/effects.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import executionConfirmed from '#server/engine/rules/facts/execution-confirmed.mjs';
import { bindExecutionPenalty } from '#server/engine/rules/kernel/execution-penalties.mjs';

const check = value => value.confirmed === true ? 'satisfied' : 'unknown';
const constraint = (rule, overrides = {}) => defineConstraint({ rule, onReflect: { redirect: 'source' },
  compliance: { fact: 'execution.confirmed', check }, exceptions: [], params: {},
  penalty: { requirement: 'manual_execution', delta: -3 }, notice: '仅可靠人工执行证据可确认', ...overrides });
const animal = (constraints, extra = {}) => defineAnimal({ key: 'synthetic', status: 'testing', archetype: 'passiveTrigger',
  uses: ['execution.confirmed'], params: {}, paramsSchema: { type: 'object', additionalProperties: false },
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'constraint',
    armor: 'none', copy: 'allowed', symbiosis: 'window' },
  present: { catalogKey: 'synthetic', formKey: null, texts: {} }, emit: () => ({ effects: [], needs: [] }),
  execution: { rules: constraints.map(row => row.rule) }, constraints, ...extra });
const fact = executionConfirmed;
const sourceCatalog = createSourceCatalog({ manual: [{ formKey: fact.sources.manual.formKey, readers: [fact.read],
  form: fact.receipt.form }] });
const errors = rules => registryErrors(rules, { sourceCatalog });

test('supplied animals register their own constraints after the explicit base, without loading absent animals', () => {
  const base = constraint('existing.rule'), custom = constraint('custom.manual');
  const definition = animal([custom]);
  const rules = createRuleSet([definition], { facts: [fact], constraints: [base] });
  assert.deepEqual(rules.constraints.map(row => row.rule), ['existing.rule', 'custom.manual']);
  assert.equal(rules.constraints[1].compliance.check, check);
  assert.deepEqual(createRuleSet([], { constraints: [base] }).constraints, [base]);
  assert.deepEqual(createRuleSet().constraints, []);
  assert.deepEqual(errors(rules), []);
});

test('identical rule declarations deduplicate structurally, while changed values or distinct callback closures reject', () => {
  const value = constraint('custom.manual');
  const same = constraint('custom.manual');
  const rules = createRuleSet([animal([same])], { constraints: [value] });
  assert.equal(rules.constraints.length, 1);
  assert.throws(() => createRuleSet([animal([constraint('custom.manual', {
    penalty: { requirement: 'manual_execution', delta: -4 },
  })])], { constraints: [value] }), /Conflicting constraint rule/);
  const closure = allowed => observed => observed.confirmed === allowed ? 'satisfied' : 'unknown';
  const left = constraint('custom.manual', { compliance: { fact: 'execution.confirmed', check: closure(true) } });
  const right = constraint('custom.manual', { compliance: { fact: 'execution.confirmed', check: closure(false) } });
  assert.throws(() => createRuleSet([animal([right])], { constraints: [left] }), /Conflicting constraint rule/);
});

test('animal validation checks constraint structure without invoking callbacks or fabricating facts', () => {
  let calls = 0;
  const custom = constraint('custom.manual', { compliance: { fact: 'execution.confirmed', check() { calls++; throw new Error(); } } });
  assert.equal(animal([custom]).constraints[0].compliance.check, custom.compliance.check);
  assert.equal(calls, 0);
  assert.throws(() => animal([{ ...custom, compliance: { fact: 'execution.confirmed', check: null } }]), /constraints/);
  assert.throws(() => defineAnimal({ ...animal([custom]), constraints: {} }), /constraints/);
});

test('actual pipeline and notice projection retain the supplied constraint notice and manually proven penalty', () => {
  const custom = constraint('custom.manual', { notice: '本次允许值为 {limit}', params: { limit: 2 },
    compliance: { fact: 'execution.confirmed', check: value => value.confirmed === false ? 'violated' : 'unknown' } });
  const definition = animal([custom], { key: 'elephant', status: 'released',
    execution: { rules: [custom.rule], mode: 'notification', audience: 'affected', notice: { targets: 'global' } },
    emit(activation) { return { effects: [constraintEffect(activation, 'manual', 'B', custom.rule, { round: 2 })], needs: [] }; } });
  const rules = createRuleSet([definition], { facts: FACT_DEFINITIONS });
  const game = scenario({ ruleSet: rules }).players(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']).pick('A', 'elephant')
    .rankings(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  const input = game.build(rules), first = runPipeline(input);
  // A pure penalty-binding fixture: no pretend execution receipt or unknown→violation fact.
  // Only the explicit manual decision is supplied to the low-level penalty stage.
  assert.equal(input.facts.get('execution.confirmed', { playerId: 'B', gameRound: 2 }).state, 'unknown');
  assert.equal(first.penalties.length, 0);
  const record = bindExecutionPenalty({ id: 'manual-penalty', playerId: 'B', gameRound: 2,
    requirement: 'manual_execution', delta: -3, active: true,
    sourceRequestIds: [input.instances[0].instanceId] }, first.obligationState, rules.constraints);
  const output = runPipeline({ ...input, observations: { ...input.observations, penalties: [record] },
    recordedObligations: first.obligationState });
  assert.deepEqual(output.constraints, rules.constraints);
  assert.equal(output.penalties.length, 1);
  assert.equal(output.penalties[0].requirement, 'manual_execution');
  assert.equal(output.penalties[0].delta, -3);
  assert.equal(output.penalties[0].active, true);
  const notice = projectSkillNotices(input.room, { ...input, ...output }, { isJudge: true })[0];
  assert.match(notice.summary, /本次允许值为 2/);
  assert.equal(notice.summary.includes('请裁判核对实际限制'), false);
});

test('registry checks inline execution rules, fact registration and reciprocal inverse constraints', () => {
  const custom = constraint('custom.manual'), definition = animal([custom]);
  const merged = createRuleSet([definition], { facts: [fact] });
  assert.deepEqual(errors(merged), []);
  assert.ok(errors({ ...merged, constraints: [] }).some(message => message.includes('unregistered constraint')));
  assert.ok(errors({ ...merged, facts: [] }).some(message => message.includes('unregistered fact')));
  const forward = constraint('custom.forward', { onReflect: { inverse: 'custom.reverse' } });
  const reverse = constraint('custom.reverse', { onReflect: { inverse: 'custom.forward' } });
  assert.ok(errors(createRuleSet([animal([forward])], { facts: [fact] })).some(message => message.includes('reciprocal inverse')));
  assert.deepEqual(errors(createRuleSet([animal([forward, reverse])], { facts: [fact] })), []);
});
