import test from 'node:test';
import assert from 'node:assert/strict';
import { ui, actions } from '#web/js/tournament/runtime.js';
import { composeTournament } from '#web/js/tournament/composition.js';
import { playingMarkup, matchPhaseMarkup, combatMarkup } from '#web/js/tournament/combat-registration.js';
import { register2 } from '#web/js/tournament/events-submit.js';
import { syncBirdFields } from '#web/js/tournament/form-drafts.js';
import { renderContents } from '#web/js/tournament/render.js';
import { ruleFactsMarkup, submitRuleFact } from '#web/js/tournament/rule-facts.js';
import { ruleFactForms } from '#server/engine/rule-fact-actions.mjs';
import { RULE_SET, deriveScores, projectSkillNotices, legacyIdFor } from '#server/engine/rules/index.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

function setup({ judge = true, playerId = null, notices = [], current = {}, room = null } = {}) {
  composeTournament();
  ui.busy = false;
  ui.room = room ?? { id: 'puffer-ui', roundNumber: 2, phase: 'playing', workflowVersion: 2,
    players: ids.map(id => ({ id, name: id === 'A' ? '<河豚甲>' : `选手${id}` })),
    ruleFactForms: ruleFactForms({ isJudge: judge }), current: { skills: [], combatEvents: [], combatReports: [],
      rankings: [], notices, ...current } };
  actions.isJudge = () => judge;
  actions.myPlayer = () => ui.room.players.find(player => player.id === playerId);
  actions.escapeHTML = escapeHTML;
  actions.playerName = id => ui.room.players.find(player => player.id === id)?.name ?? '选手';
  for (const name of ['eliminationProgressMarkup', 'matchLineupMarkup', 'godPanelMarkup', 'skillCenterMarkup',
    'refereeSeatsMarkup', 'resultsMarkup', 'combatMarkup', 'postgameProgressMarkup', 'pregameProgressMarkup',
    'pregameStartMarkup', 'postgameStartMarkup']) actions[name] = () => '';
  actions.pendingSkills = actions.awaitingTargets = () => [];
  actions.isGodSkill = skill => skill.actorType === 'god';
  actions.playerOptions = () => '<option value="A">选手A</option>';
}

// These are notice boundary fixtures, not fabricated room completion or rule outputs.
// Text is a requirement here: README 4.2/4.5 and facts guard 3/4 replace the obsolete order instructions.
// test-rules-allow: text — precise death/next-recruit and pending-evidence guidance is the UI contract.
const waitingNotice = overrides => ({ animalKey: 'pufferfish', sourceId: 'A', targetIds: [],
  effectiveFromRound: 10, awaitingRankings: true, survivingPlayerIds: [],
  summary: '河豚已死亡；请登记死亡后下一回合排行榜', ...overrides });
const assertNoOrderForm = markup => {
  assert.doesNotMatch(markup, /pufferfish-order-form|data-pufferfish-rank|record_pufferfish_order/);
};

test('pufferfish: real non-combat death DTO → judge gets next-recruit fact guidance without old order form', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk' } });
  g.declare(2, { targetId: g.ids[3] });
  g.start();
  g.action(g.judge, 'record_rule_fact', { kind: 'eliminationRound', key: { playerId: g.ids[0] },
    value: { gameRound: 10 }, operationId: 'puffer-page-natural-death' });
  const room = g.engine.getRoom(g.room().id);
  assert.equal(room.current.combatEvents.length, 0);
  const notices = projectSkillNotices(g.room(), deriveScores(RULE_SET, g.room()), { isJudge: true });
  assert.equal(notices[0].awaitingRankings, true);
  // A projected notice is the page input. No scalar, kill or final ranking is supplied by this test.
  setup({ room: { ...room, ruleFactForms: ruleFactForms({ isJudge: true }), current: { ...room.current, notices } } });
  const markup = playingMarkup();
  assert.match(markup, /data-pufferfish-state="awaiting-rankings"/);
  assert.match(markup, /第 11 回合/);
  assert.match(markup, /eliminationRound/);
  assert.match(markup, /board\.recruitStart/);
  assert.match(markup, /无战斗/);
  assert.doesNotMatch(markup, /河豚已引爆/);
  assertNoOrderForm(markup);
  const facts = ruleFactsMarkup();
  assert.match(facts, /class="rule-fact-form"[\s\S]*data-kind="eliminationRound"/);
  assert.match(facts, /class="rule-fact-form"[\s\S]*data-kind="board\.recruitStart"/);
  g.action(g.judge, 'record_rule_fact', { kind: 'board.recruitStart', key: { gameRound: 11 },
    value: { players: [...g.ids.slice(1), g.ids[0]].map((playerId, index) => ({ playerId, place: index + 1,
      health: playerId === g.ids[0] ? 0 : 20 })) }, operationId: 'puffer-page-physical-next-board' });
  const after = g.engine.getRoom(g.room().id);
  const derivedNotices = projectSkillNotices(g.room(), deriveScores(RULE_SET, g.room()), { isJudge: true });
  const blast = derivedNotices.find(notice => notice.sourceId === g.ids[0]);
  assert.equal(blast.awaitingRankings, false);
  assert.deepEqual(blast.survivingPlayerIds, [g.ids[1], g.ids[3]]);
  setup({ room: { ...after, current: { ...after.current, notices: derivedNotices } } });
  const derivedMarkup = playingMarkup();
  assert.match(derivedMarkup, /data-pufferfish-state="derived"/);
  assert.match(derivedMarkup, /多名幸存者继续比赛/);
  assertNoOrderForm(derivedMarkup);
});

test('pufferfish: notice conflict flag → pending evidence, never a successful blast or final-rank fallback', () => {
  setup({ notices: [waitingNotice({ rankingsConflict: true, summary: '<排行榜冲突；待裁判核对>' })],
    current: { pufferfishPlayerId: 'A', pufferfishPreRankings: ids, rankings: ids } });
  const markup = matchPhaseMarkup();
  assert.match(markup, /data-pufferfish-state="conflict"/);
  assert.match(markup, /待补证/);
  assert.match(markup, /&lt;排行榜冲突；待裁判核对&gt;/);
  assert.doesNotMatch(markup, /河豚已引爆/);
  assertNoOrderForm(markup);
});

test('pufferfish: legacy scalar without a notice → no invented blast for judge or player', () => {
  for (const judge of [true, false]) {
    setup({ judge, playerId: 'B', current: { pufferfishPlayerId: 'A', pufferfishPreviousRankings: ids } });
    const markup = playingMarkup();
    assert.doesNotMatch(markup, /河豚已引爆|data-pufferfish-state/);
    assertNoOrderForm(markup);
  }
});

test('pufferfish: only allowed recipient sees safe summary; ordinary players get neither notice nor judge controls', () => {
  const notice = waitingNotice({ animalKey: undefined, roleId: legacyIdFor('pufferfish'), awaitingRankings: false,
    targetIds: ['B', 'C'], survivingPlayerIds: ['B', 'C'], reversed: true,
    summary: '熊免疫爆炸；反弹保护者幸存，多名幸存者继续比赛。',
    requestId: 'private-request-marker', refs: [{ id: 'private-ref-marker' }],
    scope: 'internal-scope-marker', digest: 'internal-digest-marker',
    reflectionLayers: [{ requestId: 'private-reflection-marker' }] });
  for (const playerId of ['B', 'D']) {
    setup({ judge: false, playerId, notices: [notice] });
    const markup = playingMarkup();
    if (playerId === 'B') {
      assert.match(markup, /data-pufferfish-state="derived"/);
      assert.ok(markup.includes(escapeHTML(notice.summary)));
    } else assert.doesNotMatch(markup, /data-pufferfish-state|熊免疫爆炸/);
    assert.doesNotMatch(markup, /private-\w+-marker|internal-\w+-marker|rule-fact-form|board\.recruitStart|eliminationRound/);
    assert.equal(ruleFactsMarkup(), '');
    assertNoOrderForm(markup);
  }
});

test('pufferfish: multiple source notices remain distinct and escaped; tutorial and demo share the same page control', () => {
  setup({ notices: [waitingNotice(), waitingNotice({ sourceId: 'D', effectiveFromRound: 12,
    awaitingRankings: false, survivingPlayerIds: ['B', 'C'], summary: '受保护者继续比赛' })] });
  for (const mode of ['judge', 'player', 'auto']) {
    ui.room.demo = { mode };
    const markup = matchPhaseMarkup();
    assert.equal((markup.match(/data-pufferfish-state=/g) ?? []).length, 2);
    assert.match(markup, /&lt;河豚甲&gt;/);
    assert.match(markup, /第 11 回合/);
    assert.match(markup, /受保护者继续比赛/);
    assertNoOrderForm(markup);
  }
});

class FormFixture {
  constructor(id, data = new Map()) {
    this.id = id; this.data = data; this.dataset = {}; this.elements = { lethal: { checked: true } };
    this.classList = { contains: () => false };
  }
  matches() { return false; }
  reportValidity() { return true; }
  querySelectorAll() { return ids.map(value => ({ value, options: [], setCustomValidity() {} })); }
}

test('pufferfish: retired order submit/change handlers issue no command; real combat form remains intact', async () => {
  setup();
  const original = { document: globalThis.document, HTMLFormElement: globalThis.HTMLFormElement, FormData: globalThis.FormData };
  const listeners = new Map(), calls = [];
  globalThis.document = { addEventListener: (type, handler) => listeners.set(type, handler) };
  globalThis.HTMLFormElement = FormFixture;
  globalThis.FormData = class { constructor(form) { return form.data; } };
  actions.act = async (...args) => { calls.push(args); return true; };
  actions.clearFormDraft = () => {};
  try {
    register2();
    const retired = new FormFixture('pufferfish-order-form');
    syncBirdFields({ target: { closest: () => retired, matches: () => false } });
    await listeners.get('submit')({ target: retired, preventDefault() {} });
    assert.deepEqual(calls, []);
    await listeners.get('submit')({ target: new FormFixture('combat-form', new Map([
      ['killerId', 'B'], ['victimId', 'A'], ['gameRound', '10'], ['damage', ''] ])), preventDefault() {} });
    assert.deepEqual(calls[0].slice(0, 2), ['record_combat',
      { killerId: 'B', victimId: 'A', gameRound: 10, damage: null, lethal: true }]);
  } finally { Object.assign(globalThis, original); }
});

test('pufferfish: production composition renders formal and demo rooms without a retired sync action', () => {
  setup({ notices: [waitingNotice()] });
  const originalDocument = globalThis.document;
  const selectors = [];
  globalThis.document = { activeElement: null, getElementById: () => null };
  ui.session = { role: 'judge', name: '裁判' }; ui.identityButton = { dataset: {}, setAttribute() {} };
  ui.demoClient = { active: false }; ui.demoModes = {};
  ui.app = { innerHTML: '', contains: () => false,
    querySelectorAll(selector) {
      assert.equal(arguments.length, 1);
      selectors.push(selector);
      // Native arrays throw if renderContents retains an undefined action as a callback.
      return [];
    } };
  actions.identityNeedsBattleTag = () => false; actions.isSeated = () => true;
  for (const name of ['initialRosterMarkup', 'achievementRegistrationMarkup', 'roomMembershipMarkup',
    'historyMarkup', 'roomHeaderMarkup', 'demoToolbarMarkup', 'ownershipRecoveryMarkup',
    'collaborationAlertMarkup', 'roomSidebarMarkup']) actions[name] = () => '';
  for (const name of ['restoreFormDrafts', 'enhancePlayerPickers', 'prepareDemoStageControls']) actions[name] = () => {};
  // Ensure the actual phase renderer, not a replacement control, resolves from composition.
  actions.matchPhaseMarkup = matchPhaseMarkup;
  try {
    for (const mode of [null, 'judge', 'player', 'auto']) {
      ui.room.demo = mode ? { mode } : undefined;
      renderContents();
      assert.match(ui.app.innerHTML, /data-pufferfish-state="awaiting-rankings"/);
      assertNoOrderForm(ui.app.innerHTML);
    }
    assert.ok(selectors.length > 0);
  } finally { globalThis.document = originalDocument; }
});

test('pufferfish: existing generic fact submit produces typed death and next-board actions, judge only', async () => {
  setup();
  const calls = [];
  actions.act = async (...args) => { calls.push(args); return true; };
  actions.clearFormDraft = () => {};
  const submit = async (kind, data) => submitRuleFact({ reportValidity: () => true,
    dataset: { ruleFactAction: 'record', kind } }, data);
  await submit('eliminationRound', new Map([['key.playerId', 'A'], ['value.gameRound', '10']]));
  const board = new Map([['key.gameRound', '11']]);
  ids.forEach((id, index) => {
    board.set(`value.players.${index}.playerId`, id);
    board.set(`value.players.${index}.place`, String(index + 1));
    board.set(`value.players.${index}.health`, id === 'A' ? '0' : '20');
  });
  await submit('board.recruitStart', board);
  assert.deepEqual(calls.map(call => call[0]), ['record_rule_fact', 'record_rule_fact']);
  assert.deepEqual(calls[0][1].value, { gameRound: 10 });
  assert.deepEqual(calls[1][1].key, { gameRound: 11 });
  assert.equal(calls[1][1].value.players[0].health, 0);
  assert.equal(typeof calls[1][1].operationId, 'string');
  assert.deepEqual(calls[1][1].expectedScope, { roomId: 'puffer-ui', roomRound: 2, attemptId: null });
  actions.isJudge = () => false;
  await submit('eliminationRound', new Map([['key.playerId', 'A'], ['value.gameRound', '10']]));
  assert.equal(calls.length, 2);
});

test('pufferfish: combat and skill help describe real death/next board, not mandatory kills or old pre-blast order', () => {
  setup();
  const markup = combatMarkup() + actions.skillFields(legacyIdFor('pufferfish'));
  assert.match(markup, /真实死亡/);
  assert.match(markup, /下一回合/);
  assert.doesNotMatch(markup, /自杀不触发|被真正击杀时|裁判确认爆炸前名次|裁判登记爆炸前名次/);
  assert.match(markup, /id="combat-form"/);
});
