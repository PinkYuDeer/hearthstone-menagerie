import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { ui, actions } from '../dist/js/tournament/runtime.js';
import { settlementFactsMarkup, submitSettlementFact, registerSettlementFacts } from '../dist/js/tournament/settlement-facts.js';

const escapeHTML = text => String(text ?? '').replace(/[&<>"']/g, key => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;',
  '"': '&quot;', "'": '&#39;' })[key]);
function setup(mode = 'player') {
  const player = { id: 'owner', name: '选手一<script>', seat: 1 };
  ui.room = { id: 'room-one', phase: 'settlement', roundNumber: 1, demo: { mode },
    players: [player, { id: 'other', name: '选手二', seat: 2 }], current: { settlementFacts: [] } };
  ui.busy = false;
  Object.assign(actions, { escapeHTML, myPlayer: () => mode === 'player' ? player : null,
    isJudge: () => ['judge', 'auto'].includes(mode), playerName: id => ui.room.players.find(row => row.id === id)?.name || id });
  return player;
}
function record(extra = {}) {
  return { id: 'fact-one', submitter: { playerId: 'owner', name: '本人' }, version: 1, status: 'pending',
    visibility: 'full', fact: { type: 'health_loss', subjectId: 'owner', targetId: 'other', gameRound: 8,
      occurrence: 1, value: 7, note: '<img src=x onerror=alert(1)>' }, ...extra };
}

test('live and four demo modes compose the same structured-fact component with role controls and escaped values', async () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    setup(mode); ui.room.current.settlementFacts = [record()];
    const markup = settlementFactsMarkup();
    assert.match(markup, /settlement-facts-panel/);
    assert.equal(markup.includes('data-fact-action="submit"'), mode === 'player');
    assert.equal(markup.includes('data-fact-action="review"'), ['judge', 'auto'].includes(mode));
    assert.equal(markup.includes('data-fact-action="revise"'), mode === 'player');
    assert.doesNotMatch(markup, /<script>|<img src=x/);
    assert.match(markup, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(markup, /7 点生命损失/);
    if (mode !== 'test') {
      assert.match(markup, /name="subjectId" data-no-player-random/);
      assert.match(markup, /name="targetId" data-no-player-random/);
    }
    const history = settlementFactsMarkup(ui.room.current, { history: true, roundNumber: 1 });
    assert.match(history, /第 1 局补充事实明细/);
    assert.doesNotMatch(history, /data-fact-action=/);
    ui.room.phase = 'playing'; assert.equal(settlementFactsMarkup(), '');
  }
  const composition = await readFile(new URL('../dist/js/tournament/composition.js', import.meta.url), 'utf8');
  const demo = await readFile(new URL('../dist/js/demo-room.js', import.meta.url), 'utf8');
  assert.match(composition, /import \* as settlementFacts from '\.\/settlement-facts\.js'/);
  assert.match(composition, /Object\.assign\(actions, settlementFacts\)/);
  assert.match(demo, /tournament/);
});

test('form draft identities isolate facts, current versions, actions and rounds', () => {
  setup(); ui.room.current.settlementFacts = [record(), record({ id: 'fact-two' })];
  const ids = html => [...html.matchAll(/<form id="([^"]+)" class="settlement-fact-form"/g)].map(match => match[1]);
  const original = ids(settlementFactsMarkup());
  assert.equal(original.length, 5); assert.equal(new Set(original).size, 5);
  ui.room.current.settlementFacts[0].version = 2;
  const next = ids(settlementFactsMarkup());
  assert.equal(next.filter(id => original.includes(id)).length, 3);
  ui.room.roundNumber = 2;
  assert.ok(ids(settlementFactsMarkup()).every(id => !original.includes(id)));
});

test('real submit handler keeps operation id on failed retries and replaces it when payload changes', async () => {
  setup(); const calls = [], clears = [];
  actions.act = async (type, payload) => { calls.push({ type, payload: structuredClone(payload) }); return false; };
  actions.clearFormDraft = form => clears.push(form);
  const form = { dataset: { factAction: 'submit' }, reportValidity: () => true };
  const data = new Map(Object.entries({ factType: 'armor_loss', subjectId: 'owner', targetId: 'other', gameRound: '8',
    value: '5', occurrence: '2', factNote: '实际扣甲五点' }));
  await submitSettlementFact(form, data); await submitSettlementFact(form, data);
  assert.equal(calls[0].type, 'submit_settlement_fact');
  assert.equal(calls[0].payload.operationId, calls[1].payload.operationId);
  assert.equal(calls[0].payload.fact.value, 5); assert.equal(clears.length, 0);
  data.set('value', '6'); await submitSettlementFact(form, data);
  assert.notEqual(calls[0].payload.operationId, calls[2].payload.operationId);
  actions.act = async () => true; await submitSettlementFact(form, data); assert.equal(clears.length, 1);
  ui.room.demo = { mode: 'auto', observer: { view: 'judge' } };
  await submitSettlementFact(form, data); assert.equal(clears.length, 1);
});

test('test observation can submit and review as its selected actor while automatic observation stays read-only', async () => {
  const player = setup(), calls = [];
  ui.room.demo = { mode: 'test', observer: { view: player.id } };
  actions.act = async (type, payload) => { calls.push({ type, payload: structuredClone(payload) }); return true; };
  actions.clearFormDraft = () => {};
  const data = new Map(Object.entries({ factType: 'health_loss', subjectId: 'owner', targetId: 'other', gameRound: '8',
    value: '5', occurrence: '1', factNote: '测试视角真实表单' }));
  const form = { dataset: { factAction: 'submit' }, reportValidity: () => true };
  await submitSettlementFact(form, data); assert.equal(calls[0].type, 'submit_settlement_fact');
  ui.room.demo.observer.view = 'judge'; actions.isJudge = () => true; actions.myPlayer = () => null;
  const review = { dataset: { factAction: 'review', factId: 'test-fact', version: '1' }, reportValidity: () => true };
  data.set('approved', 'true'); data.set('note', '测试视角裁判核对');
  await submitSettlementFact(review, data);
  assert.equal(calls[1].type, 'review_settlement_fact'); assert.equal(calls[1].payload.approved, true);
  ui.room.demo.mode = 'auto';
  await submitSettlementFact(form, data); await submitSettlementFact(review, data);
  assert.equal(calls.length, 2);
});

test('fact disclosure remains open across ordinary renders and a new fact version starts closed', () => {
  setup(); ui.room.current.settlementFacts = [record()];
  const listeners = new Map(), previousDocument = globalThis.document;
  globalThis.document = { addEventListener: (kind, listener) => listeners.set(kind, listener) };
  try {
    ui.app = { contains: () => true };
    registerSettlementFacts();
    const original = settlementFactsMarkup();
    const key = original.match(/data-fact-disclosure="([^"]+:revise)"/)[1];
    const details = { matches: () => true, dataset: { factDisclosure: key }, open: true };
    listeners.get('toggle')({ target: details });
    assert.ok(settlementFactsMarkup().includes(`data-fact-disclosure="${key}" open`));
    ui.room.current.settlementFacts[0].version = 2;
    assert.ok(!settlementFactsMarkup().includes(`data-fact-disclosure="${key}" open`));
    details.open = false; listeners.get('toggle')({ target: details });
    assert.ok(!ui.settlementFactDisclosures.has(key));
  } finally { globalThis.document = previousDocument; }
});

test('player and judge settlement teaching explain the shared fact controls and independent scoring', async () => {
  const context = { window: {}, document: { querySelector: () => null } };
  runInNewContext(await readFile(new URL('../dist/js/demo-guide.js', import.meta.url), 'utf8'), context);
  const proto = context.window.ZooDemoGuide.prototype;
  for (const mode of ['player', 'judge']) for (const step of ['details', 'skill-details']) {
    const guide = Object.create(proto);
    Object.assign(guide, { room: { phase: 'settlement', demo: { mode } }, quietProgress: () => false,
      role: () => null, draftReady: () => false, firstPregameLesson: () => false, activeSkillLesson: () => false });
    const markup = guide.markup({ kind: 'settlement', step });
    assert.match(markup, /本局补充事实明细.*使用正式控件/);
    assert.match(markup, /更正后重新核对/);
    assert.match(markup, /事实补充与核对本身不改变积分/);
  }
});
