import test from 'node:test';
import assert from 'node:assert/strict';
import { ui, actions } from '#web/js/tournament/runtime.js';
import { ruleFactsMarkup } from '#web/js/tournament/rule-facts.js';
import { acceptRoom, act, connectRoomEvents } from '#web/js/tournament/room-sync.js';
import { installDom } from '#test/web/support/dom.mjs';

// Page input only: physical observations and their coordinates have already been compared by the server.
const registration = (kind, key, value) => ({ kind, key, value, source: 'human',
  refs: [{ kind, source: 'human', identity: { factId: 'fact-1', version: 1 } }], evidenceRefs: [] });
const winner = () => ({ code: 'winner_eliminated', playerId: 'A', rank: 1, gameRound: 8,
  registrations: [registration('placement.final', { playerId: 'A' }, 1), registration('eliminationRound', { playerId: 'A' }, 8)] });
const afterTerminal = () => ({ code: 'elimination_after_terminal', playerId: 'B', rank: 4, gameRound: 12, terminalRound: 10,
  registrations: [registration('eliminationRound', { playerId: 'B' }, 12), registration('game.terminal', { kind: 'rules' }, 10)] });
const wrongOrder = () => ({ code: 'elimination_order_disagrees', earlier: { playerId: 'A', rank: 2, gameRound: 8 },
  later: { playerId: 'B', rank: 4, gameRound: 12 }, registrations: [
    registration('placement.final', { playerId: 'A' }, 2), registration('eliminationRound', { playerId: 'A' }, 8),
    registration('placement.final', { playerId: 'B' }, 4), registration('eliminationRound', { playerId: 'B' }, 12)] });
const room = (conflicts = [], revision = 1) => ({ id: 'physical-conflict-room', roundNumber: 2, revision, phase: 'playing',
  players: [{ id: 'A', name: '<甲>' }, { id: 'B', name: '乙' }], formalCompanion: { gameUuid: 'game-2' },
  current: { companionAttemptId: 'attempt-2', physicalConflicts: conflicts, skills: [], ruleFacts: [] } });
const escapeHTML = value => String(value).replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function setup(t) {
  const dom = installDom(), toasts = [];
  const globals = ['scrollTo', 'matchMedia', 'EventSource'];
  const saved = globals.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  Object.assign(globalThis, { scrollTo() {}, matchMedia: () => ({ matches: true }) });
  Object.assign(ui, { room: room(), session: { role: 'judge', name: '裁判' }, ownedPlayerId: null,
    actionQueue: Promise.resolve(), demoClient: { active: false }, stream: null, roomStreamIds: new Map() });
  Object.assign(actions, { isJudge: () => ui.session.role === 'judge', escapeHTML,
    toast: (...args) => toasts.push(args), myPlayer: () => null, isSeated: () => false,
    notifySkills() {}, notifyWorkflowEvents() {}, render() {}, animateDraftChanges() {}, refreshEvidenceDialog() {},
    animalRefreshState: () => null, setBusy() {}, acceptRoom });
  t.after(() => {
    ui.stream?.cancelRecovery?.();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
    }
    dom.restore();
  });
  return { toasts, document: dom.document };
}

test('physical conflict panel: three Chinese explanations retain names, ranks and rounds and escape player content', t => {
  const { document } = setup(t);
  const cases = [
    [winner(), ['冠军却登记淘汰', '<甲>', '第 1 名', '第 8 回合']],
    [afterTerminal(), ['淘汰晚于终局', '乙', '第 12 回合', '第 10 回合']],
    [wrongOrder(), ['名次和淘汰先后矛盾', '<甲>', '乙', '第 2 名', '第 4 名', '第 8 回合', '第 12 回合']],
  ];
  for (const [conflict, phrases] of cases) {
    ui.room = room([conflict]);
    const markup = ruleFactsMarkup();
    assert.ok(markup.includes('&lt;甲&gt;') || conflict.code === 'elimination_after_terminal');
    document.getElementById('app').innerHTML = markup;
    const panel = document.querySelector('[data-physical-conflicts]');
    assert.ok(panel);
    for (const phrase of phrases) assert.ok(panel.textContent.includes(phrase), phrase);
    assert.doesNotMatch(markup, /<甲>/);
    assert.equal(panel.querySelectorAll('[data-physical-conflict]').length, 1);
  }
});

test('physical conflict panel: judge-only, persists without registration forms and disappears when corrected', t => {
  setup(t);
  ui.room = room([winner(), afterTerminal()]);
  assert.match(ruleFactsMarkup(), /2 项/);
  ui.room.phase = 'finished';
  assert.match(ruleFactsMarkup(), /data-physical-conflicts/);
  for (const role of ['player', 'observer']) {
    ui.session.role = role;
    assert.equal(ruleFactsMarkup(), '');
  }
  ui.session.role = 'judge'; ui.room.current.physicalConflicts = [];
  assert.equal(ruleFactsMarkup(), '');
});

test('accepted snapshots: notify once per fact identity, ignore source/ref versions and registration order, re-notify after resolution', t => {
  const { toasts } = setup(t);
  acceptRoom(room([winner()], 2));
  assert.equal(toasts.length, 1); assert.equal(toasts[0][1], true);
  const refreshed = room([winner()], 3);
  refreshed.current.physicalConflicts[0].registrations.reverse();
  for (const entry of refreshed.current.physicalConflicts[0].registrations) {
    entry.source = 'ingest_auto'; entry.refs = [{ identity: { version: 99 } }]; entry.evidenceRefs = [{ snapshotDigest: 'new-digest' }];
    entry.key = Object.fromEntries(Object.entries(entry.key).reverse());
  }
  acceptRoom(refreshed); acceptRoom(structuredClone(refreshed), true);
  assert.equal(toasts.length, 1);
  acceptRoom(room([], 4)); acceptRoom(room([winner()], 5));
  assert.equal(toasts.length, 2);
  const changed = room([winner()], 6);
  changed.current.physicalConflicts[0].gameRound = 9;
  changed.current.physicalConflicts[0].registrations[1].value = 9;
  acceptRoom(changed);
  assert.equal(toasts.length, 3); assert.match(toasts[2][0], /第 9 回合/);
  acceptRoom(room([afterTerminal()], 2));
  assert.equal(toasts.length, 3, 'rejected older snapshots cannot notify');
});

test('accepted snapshots: room, round, attempt and game each establish a new notification scope', t => {
  const { toasts } = setup(t);
  for (const change of [value => { value.id = 'other-room'; }, value => { value.roundNumber = 3; },
    value => { value.current.companionAttemptId = 'new-attempt'; }, value => { value.formalCompanion.gameUuid = 'new-game'; }]) {
    ui.room = room([winner()]); const next = room([winner()], 2); change(next);
    acceptRoom(next);
  }
  assert.equal(toasts.length, 4); assert.ok(toasts.every(([, error]) => error === true));
});

test('accepted snapshots: no conflict notifications for players or observers, even if extra metadata is present', t => {
  const { toasts } = setup(t);
  for (const role of ['player', 'observer']) {
    ui.session.role = role; ui.room = room();
    acceptRoom(room([winner()], 2));
  }
  assert.deepEqual(toasts, []);
});

test('action response and SSE: both run the actual acceptRoom conflict notifier without duplicate error toasts', async t => {
  const { toasts, document } = setup(t), next = room([winner()], 2), calls = [];
  actions.api = async (...args) => { calls.push(args); return { room: next }; };
  await act('record_rule_fact', { kind: 'eliminationRound' }, '事实记录已保存');
  assert.equal(calls[0][1].type, 'record_rule_fact');
  assert.equal(toasts.filter(([, error]) => error === true).length, 1);
  const status = document.createElement('div'); status.id = 'connection-status'; document.body.append(status);
  globalThis.EventSource = class {
    static CLOSED = 2; static OPEN = 1;
    constructor() { this.readyState = 1; }
    addEventListener() {}
    close() {}
  };
  connectRoomEvents(ui.room.id);
  const stream = ui.stream;
  stream.onmessage({ data: JSON.stringify({ room: next }) });
  assert.equal(toasts.filter(([, error]) => error === true).length, 1);
  stream.onmessage({ data: JSON.stringify({ room: room([], 3) }) });
  stream.onmessage({ data: JSON.stringify({ room: room([wrongOrder()], 4) }) });
  const errors = toasts.filter(([, error]) => error === true);
  assert.equal(errors.length, 2); assert.match(errors[1][0], /名次和淘汰先后矛盾/);
});
