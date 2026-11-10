import test from 'node:test';
import assert from 'node:assert/strict';
import { ruleFactForms } from '#server/engine/rule-fact-actions.mjs';
import { ui, actions } from '#web/js/tournament/runtime.js';
import { readRuleFactForm, submitRuleFact, ruleFactsMarkup } from '#web/js/tournament/rule-facts.js';

const forms = ruleFactForms({ isJudge: true });
// opponent.actual has its own manual path (the fox entry, stage 09 task 4); the generic form is shown on another typed fact.
const definition = forms.find(row => row.kind === 'board.minionCount');
const data = () => new Map([['key.playerId', 'A'], ['key.gameRound', '4'], ['value.count', '3'],
  ['value.cannotPlay', 'false'], ['note', '完整开战阵容']]);
const form = () => ({ reportValidity: () => true, dataset: { ruleFactAction: 'record', kind: 'board.minionCount' } });
function setup() {
  ui.busy = false;
  ui.room = { id: 'fact-form-room', roundNumber: 2, phase: 'playing', ruleFactForms: forms,
    players: [{ id: 'A', name: '<选手甲>' }, { id: 'B', name: '选手乙' }], current: { ruleFacts: [] } };
  actions.isJudge = () => true;
  actions.escapeHTML = value => String(value).replace(/[&<>"']/g, character =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

test('judge fact form: typed player/round/boolean payload and actual action; successful save clears draft', async () => {
  setup();
  assert.deepEqual(readRuleFactForm(data(), definition), { key: { playerId: 'A', gameRound: 4 },
    value: { count: 3, cannotPlay: false } });
  const calls = [], submitted = form();
  actions.act = async (...args) => { calls.push(args); return true; };
  let cleared = null;
  actions.clearFormDraft = element => { cleared = element; };
  await submitRuleFact(submitted, data());
  assert.equal(calls[0][0], 'record_rule_fact');
  assert.equal(calls[0][1].kind, 'board.minionCount');
  assert.equal(calls[0][1].value.cannotPlay, false);
  assert.equal(typeof calls[0][1].operationId, 'string');
  assert.deepEqual(calls[0][1].expectedScope, { roomId: 'fact-form-room', roomRound: 2, attemptId: null });
  assert.equal(cleared, submitted);
});

test('judge fact form: uncertain request retried after a rerender retains operation identity', async () => {
  setup();
  const operations = [];
  actions.act = async (_type, payload) => { operations.push(payload.operationId); return false; };
  await submitRuleFact(form(), data());
  await submitRuleFact(form(), data());
  assert.equal(operations[0], operations[1]);
  ui.room.current.companionAttemptId = 'new-attempt';
  await submitRuleFact(form(), data());
  assert.notEqual(operations[1], operations[2]);
});

test('judge fact form: escaped names, readable choices and judge-only visibility', () => {
  setup();
  const markup = ruleFactsMarkup();
  assert.ok(markup.includes('&lt;选手甲&gt;'));
  assert.ok(markup.includes('>战斗中</option>'));
  assert.ok(markup.includes('>胜</option>'));
  actions.isJudge = () => false;
  assert.equal(ruleFactsMarkup(), '');
});
