import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/tournament/manual-evidence.js', import.meta.url), 'utf8')
  .replace(/^import .*;\r?\n/gm, '').replaceAll('export function', 'function');
const plain = value => JSON.parse(JSON.stringify(value));
class Form {
  constructor(kind, dataset, values = {}) { this.kind = kind; this.dataset = dataset; this.values = values; this.valid = true; }
  matches(selector) { return selector.split(',').includes(`.${this.kind}`); }
  reportValidity() { return this.valid; }
}
function harness({ judge = true, observer = false, mode = 'auto', busy = false, success = true } = {}) {
  const calls = [], cleared = [], listeners = {}, scope = { HTMLFormElement: Form,
    viewState: { room: { id: 'test-room', roundNumber: 1, demo: { observer, mode } }, busy, app: { contains: () => true } },
    viewActions: { escapeHTML: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
      isJudge: () => judge, act: async (type, payload) => { calls.push({ type, payload: plain(payload) }); return success; },
      clearFormDraft: form => cleared.push(form) },
    FormData: class extends Map { constructor(form) { super(Object.entries(form.values)); } },
    document: { addEventListener: (type, fn) => { listeners[type] = fn; } } };
  runInNewContext(source, scope); scope.registerManualEvidence();
  return { calls, cleared, scope, markup: scope.manualEvidenceMarkup,
    toggle: details => listeners.toggle({ target: details }), submit: form => listeners.submit({ target: form, preventDefault() {} }) };
}
const context = { players: [{ id: 'p1', name: '真实选手一' }, { id: 'p2', name: '真实选手二' }] };
const rule = { kind: 'ingest_manual_rule', skillRequestId: 'r1', playerId: 'p1', gameRound: 2,
  animalKey: 'pangolin', requirement: 'play_minion', evidenceDigest: 'digest-current', reason: '待真实事实' };

test('manual missing facts expose explicit fields only to the judge and isolate drafts by current digest', () => {
  const h = harness(), html = h.markup(rule, context, { isJudge: true });
  assert.match(html, /真实选手一/); assert.match(html, /observedCount/); assert.match(html, /cannotPlay/);
  assert.doesNotMatch(html, /confirmedComplete.*required/); assert.match(html, /manual-rule-digest-current/);
  assert.doesNotMatch(h.markup({ ...rule, evidenceDigest: 'new' }, context, { isJudge: true }), /manual-rule-digest-current/);
  for (const viewer of [{ playerId: 'p1' }, { playerId: 'p2' }, {}])
    assert.doesNotMatch(h.markup(rule, context, viewer), /<form|digest-current|observedCount/);
  assert.doesNotMatch(h.markup({ ...rule, evidenceDigest: '\"><svg>' }, context, { isJudge: true }), /<svg>/);
});

test('expanded manual forms survive room renders only for the current room, round and digest', () => {
  const h = harness(), viewer = { isJudge: true }, html = h.markup(rule, context, viewer);
  const key = html.match(/data-manual-disclosure="([^"]+)"/)[1];
  const details = { matches: selector => selector === '[data-manual-disclosure]', open: true, dataset: { manualDisclosure: key } };
  h.toggle(details); assert.match(h.markup(rule, context, viewer), /<details[^>]+ open/);
  assert.doesNotMatch(h.markup({ ...rule, evidenceDigest: 'next' }, context, viewer), /<details[^>]+ open/);
  h.scope.viewState.room.roundNumber = 2; assert.doesNotMatch(h.markup(rule, context, viewer), /<details[^>]+ open/);
  h.scope.viewState.room.roundNumber = 1; details.open = false; h.toggle(details);
  assert.doesNotMatch(h.markup(rule, context, viewer), /<details[^>]+ open/);
});

test('confirmed human facts remain editable outside the pending count and never claim automatic evidence', () => {
  const scope = { window: {} };
  for (const file of ['roles.js', 'formal-companion.js']) runInNewContext(readFileSync(new URL(`../../dist/js/${file}`, import.meta.url), 'utf8'), scope);
  const html = scope.ZooFormalCompanion.formalCompanionMarkup({ phase: 'playing', players: context.players,
    current: { skills: [] }, formalCompanion: { enabled: true, requirements: [
      { ...rule, visibility: 'owner_and_judge' }, { ...rule, key: 'done', humanConfirmed: true },
      { kind: 'ingest_evidence', key: 'scope', combatManualScope: { confirmed: true } },
    ] } }, { isJudge: true });
  assert.match(html, /剩余需要信息 <span[^>]+>1<\/span>/);
  assert.match(html, /裁判已核对事实 <span[^>]+>2<\/span>/);
  assert.match(html, /<strong>2<\/strong> 项人工确认/);
  assert.match(html, /<strong>0<\/strong> 项已证实自动登记/);
});

test('actual counts and frozen resources submit facts with the current scope, never a client verdict or completion', async () => {
  const h = harness(), dataset = { request: 'r1', player: 'p1', round: '2', digest: 'digest-current' };
  await h.submit(new Form('manual-rule-evidence-form', dataset, { observedCount: '0', cannotPlay: 'true', note: '实况核对' }));
  assert.deepEqual(h.calls, [{ type: 'record_manual_rule_evidence', payload: {
    requestId: 'r1', playerId: 'p1', gameRound: 2, evidenceDigest: 'digest-current',
    facts: { observedCount: 0, cannotPlay: true }, confirmedComplete: true, note: '实况核对' } }]);
  assert.equal(h.cleared.length, 1);
  const failed = harness({ success: false }); await failed.submit(new Form('manual-rule-evidence-form', dataset, { fromTier: '2',
    toTier: '2', cannotUpgrade: 'true', maximumTavernTier: '', upgradeCost: '9', availableCoins: '0', corruptedCoinSpellCount: '2' }));
  assert.deepEqual(failed.calls[0].payload.facts, { fromTier: 2, toTier: 2, upgradeCost: 9, availableCoins: 0,
    corruptedCoinSpellCount: 2, cannotUpgrade: true });
  assert.equal(failed.cleared.length, 0);
});

test('combat and hawk manual forms carry their exact finite window and truthful terminal choice', async () => {
  const h = harness(), dataset = { request: 'r1', player: 'p1', digest: 'current', from: '9', through: '12', metric: 'survival' };
  await h.submit(new Form('combat-manual-scope-form', dataset, { noTrigger: 'false', decision: 'confirm', note: '逐轮已核实' }));
  assert.deepEqual(h.calls[0], { type: 'review_combat_manual_scope', payload: { requestId: 'r1', metric: 'survival',
    evidenceDigest: 'current', fromRound: 9, throughRound: 12, noTrigger: false, decision: 'confirm', confirmedComplete: true, note: '逐轮已核实' } });
  await h.submit(new Form('hawk-manual-evidence-form', dataset, { used: '3', throughRound: '11', thirdChoiceRound: '10', terminalKind: 'none', note: '真实第三次' }));
  assert.deepEqual(h.calls[1], { type: 'record_hawk_manual_evidence', payload: { requestId: 'r1', playerId: 'p1', digest: 'current',
    fromRound: 9, throughRound: 11, used: 3, thirdChoiceRound: 10, terminalKind: 'none', windowClosed: false, note: '真实第三次' } });
  const html = h.markup({ combatManualScope: { ...dataset, canConfirm: false, reason: 'combat_manual_scope_pending_domain_reports' } }, context, { isJudge: true });
  assert.match(html, /等待裁判批准/); assert.doesNotMatch(html, /combat_manual_scope|<form/);
});

test('nonjudges, automatic observers, invalid forms and busy clients cannot submit judge facts; initial armor remains a separate real submission', async () => {
  for (const options of [{ judge: false }, { observer: true }, { busy: true }]) {
    const h = harness(options); await h.submit(new Form('manual-rule-evidence-form', {})); assert.equal(h.calls.length, 0);
  }
  const invalid = harness(), form = new Form('combat-manual-scope-form', {}); form.valid = false;
  await invalid.submit(form); assert.equal(invalid.calls.length, 0);
  const owner = harness({ judge: false });
  await owner.submit(new Form('hawk-manual-armor-form', { request: 'hawk' }, { 'armor.p1': '0', 'armor.p2': '5' }));
  assert.deepEqual(owner.calls, [{ type: 'declare_hawk_armor', payload: { requestId: 'hawk', payload: { initialArmorByPlayer: { p1: 0, p2: 5 } } } }]);
});

test('the test view uses the same manual fact submission while the automatic view stays read only', async () => {
  const h = harness({ observer: true, mode: 'test' });
  await h.submit(new Form('manual-rule-evidence-form', { request: 'r1', player: 'p1', round: '2', digest: 'current' },
    { observedCount: '7', note: '测试裁判通过正式控件核对' }));
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].type, 'record_manual_rule_evidence');
  assert.deepEqual(h.calls[0].payload.facts, { observedCount: 7 });
});

for (const animalKey of ['cat', 'rabbit']) test(`${animalKey} judge selects a verdict and saves without a checkbox or required note`, async () => {
 const h=harness(), item={...rule,animalKey,requirement:animalKey==='cat'?'do_not_upgrade_tavern':'upgrade_tavern'};
 const html=h.markup(item,context,{isJudge:true});
 assert.match(html,/name="verdict" required/);assert.doesNotMatch(html,/type="checkbox"|name="(?:fromTier|toTier)"|name="note"[^>]*required/);
 for(const verdict of ['violation','satisfied']) await h.submit(new Form('manual-rule-evidence-form',
  {request:'r1',player:'p1',round:'2',digest:'digest-current',animal:animalKey},{verdict}));
 assert.deepEqual(h.calls.map(call=>call.payload.facts),[{verdict:'violation'},{verdict:'satisfied'}]);
 assert(h.calls.every(call=>call.payload.note===''));
});
