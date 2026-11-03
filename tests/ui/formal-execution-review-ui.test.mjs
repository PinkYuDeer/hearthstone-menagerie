import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { projectFormalDemoCompanion, applyFormalDemoCompanion } from '../../lib/formal-demo-adapter.mjs';
import { DemoRooms } from '../../lib/demo-rooms.mjs';

const read = name => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
const source = read('dist/js/formal-companion.js'), tournament = readTournamentSource();
const runtime = { window: {} };
runInNewContext(read('dist/js/roles.js'), runtime);
runtime.ZOO_ROLES = runtime.window.ZOO_ROLES;
runInNewContext(source, runtime);
const render = runtime.ZooFormalCompanion.formalCompanionMarkup;
const clone = value => JSON.parse(JSON.stringify(value));
const roster = () => Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `复核选手${i + 1}#1000`, seat: i + 1, membership: 'active' }));
const conflict = (extra = {}) => ({ requestId: 'fox', playerId: 'p1', gameRound: 6,
  requirement: 'maximum_six_minions', verdict: 'conflict', conflictDigest: 'fox-boundary-v1', ...extra });
const target = (extra = {}) => ({ requestId: 'fox', roleId: 10, gameRound: 6, scope: '["fox","opponent",6]',
  digest: 'target-boundary-v1', reason: '已登记对手与可靠开战对位存在差异', fields: ['targetId', 'opponentId'],
  registeredTargetId: 'p1', candidateTargetIds: ['p4'], ...extra });
function fixture() {
  const executionConflicts = [conflict(), conflict({ requestId: 'pangolin', gameRound: 1,
    requirement: 'do_not_play_minion', conflictDigest: 'pangolin-boundary-v1' })];
  const targetConflicts = [target()];
  return { id: 'review-demo', workflowVersion: 2, phase: 'playing', roundNumber: 1, players: roster(),
    current: { picks: { p1: 9, p2: 10, p3: 15 }, skills: [
      { id: 'rabbit', playerId: 'p1', roleId: 9, status: 'approved', kind: 'use', payload: { gameRound: 5, effectiveRound: 6 } },
      { id: 'fox', playerId: 'p2', roleId: 10, status: 'approved', kind: 'use', payload: { gameRound: 5, effectiveRound: 6, targetId: 'p1' }, formalTargetConflicts: targetConflicts },
      { id: 'pangolin', playerId: 'p3', roleId: 15, status: 'approved', kind: 'use', payload: {} },
    ], formalExecutionEvidence: executionConflicts, rankings: [], battleReports: [], combatEvents: [], damageReports: [], postgameCombatChecks: [], god: {} },
    formalCompanion: { enabled: true, requirements: [], registrations: [], manualReceipts: [], executionConflicts, targetConflicts } };
}

test('execution conflict forms show actual count and PLAY facts only to the judge, with owner-only read access', () => {
  const room = fixture(), before = clone(room), judge = render(room, { isJudge: true });
  assert.equal((judge.match(/class="formal-execution-evidence-review-form"/g) || []).length, 2);
  assert.match(judge, /name="observedCount" min="0" max="7" step="1" required/);
  assert.match(judge, /按完整开战阵容中是否有随从核对/);
  assert.match(judge, /开战前已卖掉的随从不计入/);
  assert.doesNotMatch(judge, /使用后卖掉也算|包括使用后卖掉|整回合未使用/);
  assert.match(judge, /战斗开场不能有随从/);
  assert.match(judge, /name="note" rows="2" maxlength="500">/);
  assert.doesNotMatch(judge, /name="verdict"|name="requirement"|name="targetId"|type="file"/);
  const owner = render(room, { playerId: 'p1' });
  assert.match(owner, /开战执行证据冲突|由裁判核对/);
  assert.doesNotMatch(owner, /formal-execution-evidence-review-form|formal-target-conflict/);
  for (const viewer of [{ playerId: 'p2' }, { playerId: 'p8' }, {}]) {
    assert.doesNotMatch(render(room, viewer), /formal-execution-conflict|formal-target-conflict|fox-boundary-v1/);
  }
  assert.deepEqual(room, before);
});

test('reflected required PLAY offers a documented cannot-play exception without treating empty board as proof', () => {
  const room = fixture();room.formalCompanion.executionConflicts = [conflict({ requestId: 'pangolin', requirement: 'play_minion' })];
  const html = render(room, { isJudge: true });
  assert.match(html, /战斗开场必须有随从/);assert.match(html, /value="cannot">确认无法上怪，适用例外/);
  assert.match(html, /无法上怪例外须由裁判核实/);
  assert.doesNotMatch(render(fixture(), { isJudge: true }), /value="cannot"/);
});

test('target conflicts direct the judge to existing skill controls, then require a current-record confirmation and note', () => {
  const room = fixture(), html = render(room, { isJudge: true });
  assert.match(html, /先打开原技能修改控件.*修正目标或初始护甲/);
  assert.match(html, /data-action="review-skill" data-request="fox"/);
  assert.match(html, /class="formal-target-conflict-review-form" data-request="fox"/);
  assert.doesNotMatch(html, /name="confirmed"/);
  assert.match(html, /本表单只确认当前登记/);
  assert.match(html, /当前登记对象：复核选手1#1000/);assert.match(html, /可靠证据对象：复核选手4#1000/);
  assert.doesNotMatch(html, /<select name="targetId"|name="initialArmorByPlayer"/);
  for (const viewer of [{ playerId: 'p1' }, { playerId: 'p2' }, {}]) assert.doesNotMatch(render(room, viewer), /target-boundary-v1|技能目标与初甲差异/);
});

test('hawk conflicts display each changed registered armor and candidate opening life/armor without raw objects', () => {
  const room = fixture();
  room.formalCompanion.targetConflicts = [target({ roleId: 16, fields: ['initialArmorByPlayer', 'initialHealthByPlayer'],
    registeredTargetId: null, candidateTargetIds: [], changedPlayerIds: ['p1'],
    registeredInitialArmorByPlayer: { p1: 0 }, candidateInitialStates: [
      { initialArmorByPlayer: { p1: 2 }, initialHealthByPlayer: { p1: 30 } },
      { initialArmorByPlayer: { p1: 3 }, initialHealthByPlayer: { p1: 40 } },
    ] })];
  const html = render(room, { isJudge: true });
  assert.match(html, /苍鹰/);assert.match(html, /全员初始护甲、全员开局生命/);
  assert.match(html, /复核选手1#1000：登记初甲 0，证据初甲 2 \/ 3，证据开局生命 30 \/ 40/);
  assert.doesNotMatch(html, /\[object Object\]|candidateInitialStates/);
});

test('dynamic conflict text, attributes and identities are escaped and changed digests get independent draft IDs', () => {
  const room = fixture();
  room.formalCompanion.executionConflicts = [conflict({ requestId: 'f"<bad>', conflictDigest: '"><svg onload=bad()>' })];
  room.formalCompanion.targetConflicts = [target({ reason: '<script>bad()</script>', digest: '"><img onerror=bad()>' })];
  const html = render(room, { isJudge: true });
  assert.match(html, /data-request="f&quot;&lt;bad&gt;"/);
  assert.match(html, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>|<svg|<img/);
  const draftKeys = {};
  runInNewContext(tournament.slice(tournament.indexOf('function formDraftKey('), tournament.indexOf('function rememberFormDraft(')), draftKeys);
  const keys = [];
  for (const digest of ['old', 'new']) {
    room.formalCompanion.executionConflicts[0].conflictDigest = digest;
    room.formalCompanion.targetConflicts[0].digest = digest;
    const value = render(room, { isJudge: true });
    for (const id of [...value.matchAll(/id="(formal-(?:execution|target)-review-[^"]+)"/g)].map(match => match[1])) {
      keys.push(draftKeys.formDraftKey({ id, matches: () => false }));
    }
  }
  assert.equal(keys.length, 4);assert.equal(new Set(keys).size, 4);
});

test('maximum-tier rabbit evidence explains the observed maximum without rendering a null-cost calculation', () => {
  const room = fixture();
  room.formalCompanion.upgradeAssessments = [{ requestId: 'rabbit', playerId: 'p1', gameRound: 6,
    canUpgrade: false, acceptedCannotUpgrade: true, atMaximumTier: true, tavernTier: 7, maximumTavernTier: 7,
    upgradeCost: null, shortfall: null, trigger: 'round_start', board: [], hand: [] }];
  const html = render(room, { isJudge: true });
  assert.match(html, /已达最高本数 · 默认无法升本/);
  assert.match(html, /当前 7 本，最高 7 本.*本轮无法继续升本/);
  assert.doesNotMatch(html, /升级费 未知|= 未知|= null/);
  assert.match(html, /formal-upgrade-review-form/);
});

class Form {
  constructor(className, dataset, values, valid = true) { Object.assign(this, { className, dataset, values, valid }); }
  matches(selector) { return selector.split(',').some(item => item.trim() === `.${this.className}`); }
  reportValidity() { return this.valid; }
}
const submitSource = tournament.slice(tournament.indexOf("document.addEventListener('submit',async"), tournament.indexOf("document.addEventListener('toggle'"));
function harness({ judge = true, demo = null, success = true } = {}) {
  const calls = [], cleared = [], toasts = [], listeners = {};
  const scope = { room: { id: 'room', demo }, HTMLFormElement: Form, FormData: class { constructor(form) { this.values = form.values; } get(key) { return this.values[key]; } },
    document: { addEventListener(type, callback) { listeners[type] = callback; } }, app: { contains: () => true }, isJudge: () => judge,
    async act(type, payload) { calls.push({ type, payload: clone(payload) }); return success; }, clearFormDraft: form => cleared.push(form), toast: value => toasts.push(value) };
  runInNewContext(submitSource, scope);
  return { calls, cleared, toasts, submit: form => listeners.submit({ target: form, preventDefault() {} }) };
}
const executionForm = (requirement = 'maximum_six_minions', values = {}) => new Form('formal-execution-evidence-review-form',
  { request: 'fox', player: 'p1', round: '6', requirement, digest: 'boundary-v1' }, { observedCount: '6', note: '核对真实对局', ...values });
const targetForm = values => new Form('formal-target-conflict-review-form', { request: 'fox', scope: 'target-scope', digest: 'target-v1' },
  { confirmed: 'true', note: '已核对当前目标', ...values });

test('fox submit derives the verdict from actual count and sends the exact boundary digest', async () => {
  const h = harness(), form = executionForm();
  await h.submit(form);
  form.values.observedCount = '7';await h.submit(form);
  assert.deepEqual(h.calls.map(call => call.payload.verdict), ['satisfied', 'violation']);
  assert.deepEqual(h.calls[0], { type: 'review_formal_execution_evidence', payload: { requestId: 'fox', playerId: 'p1', gameRound: 6,
    requirement: 'maximum_six_minions', conflictDigest: 'boundary-v1', verdict: 'satisfied',
    details: { windowClosed: true, observedCount: 6 }, note: '核对真实对局' } });
  assert.equal(h.cleared.length, 2);
});

test('pangolin submit records complete opening counts, reflected direction and a verified cannot-play exception', async () => {
  const h = harness();
  for (const [requirement, observedCount, actualUse, verdict] of [
    ['do_not_play_minion', '1', 'false', 'violation'], ['do_not_play_minion', '0', 'false', 'satisfied'],
    ['play_minion', '1', 'false', 'satisfied'], ['play_minion', '0', 'false', 'violation'], ['play_minion', '0', 'cannot', 'satisfied'],
  ]) {
    await h.submit(executionForm(requirement, { observedCount, actualUse }));
    const payload = h.calls.at(-1).payload;
    assert.equal(payload.requirement, requirement);assert.equal(payload.verdict, verdict);
    assert.deepEqual(payload.details, { windowClosed: true, boardComplete: true, observedCount: Number(observedCount), ...(actualUse === 'cannot' ? { cannotPlay: true } : {}) });
  }
  const before = h.calls.length;
  await h.submit(executionForm('play_minion', { observedCount: '1', actualUse: 'cannot' }));
  await h.submit(executionForm('do_not_play_minion', { observedCount: '0', actualUse: 'cannot' }));
  assert.equal(h.calls.length, before);assert.equal(h.toasts.length, 2);
});

test('target submit confirms current records without sending replacement target or initial armor', async () => {
  const h = harness(), form = targetForm();await h.submit(form);
  assert.deepEqual(h.calls, [{ type: 'review_formal_target_conflict', payload: { requestId: 'fox', scope: 'target-scope', digest: 'target-v1', confirmed: true, note: '已核对当前目标' } }]);
  assert.deepEqual(h.cleared, [form]);
  await h.submit(targetForm({ confirmed: null, note: '' }));assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].payload.note, '');
});

test('review handlers respect judge permissions, native validity, automatic observation and failed saves', async () => {
  for (const options of [{ judge: false }, { demo: { mode: 'auto', observer: {} } }]) {
    const h = harness(options);await h.submit(executionForm());await h.submit(targetForm());assert.deepEqual(h.calls, []);
  }
  const h = harness(), invalid = executionForm();invalid.valid = false;await h.submit(invalid);
  await h.submit(executionForm('maximum_six_minions', { observedCount: '8' }));
  await h.submit(executionForm('unknown', { actualUse: 'true' }));assert.deepEqual(h.calls, []);
  const failed = harness({ success: false });await failed.submit(executionForm());await failed.submit(targetForm());
  assert.equal(failed.calls.length, 2);assert.deepEqual(failed.cleared, []);
});

test('the isolated adapter rehearses both reviews without writing targets, scores, requests, clocks or assets', () => {
  const room = fixture(), before = clone(room), viewer = { isJudge: true };
  const payload = { type: 'execution_evidence_review', ...conflict(), verdict: 'satisfied',
    details: { windowClosed: true, observedCount: 6 }, note: '独立模拟裁决' };
  const first = applyFormalDemoCompanion({ room, viewer, payload });
  assert.equal(first.projection.executionConflicts.length, 1);
  assert.equal(first.projection.executionPenalties[0].active, false);
  const targetReview = applyFormalDemoCompanion({ room, viewer, state: first.state,
    payload: { type: 'target_conflict_review', requestId: 'fox', scope: target().scope, digest: target().digest, confirmed: true, note: '按当前登记处理' } });
  assert.deepEqual(targetReview.projection.targetConflicts, []);
  assert.equal(projectFormalDemoCompanion({ room, viewer }).targetConflicts.length, 1);
  room.current.formalExecutionEvidence[0].conflictDigest = 'new-execution';
  room.current.skills[1].formalTargetConflicts[0].digest = 'new-target';
  const reopened = projectFormalDemoCompanion({ room, viewer, state: targetReview.state });
  assert.equal(reopened.executionConflicts.length, 2);assert.equal(reopened.targetConflicts.length, 1);
  room.current.formalExecutionEvidence[0].conflictDigest = before.current.formalExecutionEvidence[0].conflictDigest;
  room.current.skills[1].formalTargetConflicts[0].digest = before.current.skills[1].formalTargetConflicts[0].digest;
  assert.deepEqual(room, before);
});

test('demo reviews reject other actors, stale digests, silent replacement targets and inconsistent decisions', () => {
  const room = fixture(), before = clone(room), payload = { type: 'target_conflict_review', requestId: 'fox',
    scope: target().scope, digest: target().digest, confirmed: true, note: '已核对' };
  assert.throws(() => applyFormalDemoCompanion({ room, viewer: { playerId: 'p1' }, payload }), error => error.status === 403);
  for (const patch of [{ digest: 'stale' }, { targetId: 'p8' }, { confirmed: false }]) {
    assert.throws(() => applyFormalDemoCompanion({ room, viewer: { isJudge: true }, payload: { ...payload, ...patch } }));
  }
  const execution = { type: 'execution_evidence_review', ...conflict(), verdict: 'satisfied', details: { windowClosed: true, observedCount: 7 }, note: '待核实' };
  assert.throws(() => applyFormalDemoCompanion({ room, viewer: { isJudge: true }, payload: execution }), /不一致/);
  assert.deepEqual(room, before);
});

test('four real DemoRooms views share production conflict controls and keep simulated review state separate', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const rooms = new DemoRooms({ formalCompanionDemo: true, now: () => 100000, random: max => Math.max(0, max - 1) });
    try {
      const created = rooms.create({ accountId: `review-${mode}` }), entry = rooms.rooms.get(created.room.id);
      rooms.action(entry.roomId, created.session.token, { type: 'demo_mode', mode }, `review-${mode}`);
      for (let i = 0; i < 8; i++) entry.controller.fillSeat(entry.roomId, entry.session.token);
      const room = entry.engine.getPrivateRoom(entry.roomId), ids = room.players.map(person => person.id), sample = fixture();
      room.phase = 'playing';room.current.picks = { [ids[0]]: 9, [ids[1]]: 10 };
      const execution = conflict({ playerId: ids[0] }), difference = target({ registeredTargetId: ids[0], candidateTargetIds: [ids[3]] });
      room.current.skills = [{ ...sample.current.skills[0], playerId: ids[0] },
        { ...sample.current.skills[1], playerId: ids[1], payload: { gameRound: 5, effectiveRound: 6, targetId: ids[0] }, formalTargetConflicts: [difference] }];
      room.current.formalExecutionEvidence = [execution];entry.viewerPlayerId = ids[0];entry.openingPlayerId = ids[0];
      room.current.formalUpgradeAssessments = [{ requestId: 'rabbit', playerId: ids[0], gameRound: 6, canUpgrade: false,
        atMaximumTier: true, tavernTier: 6, maximumTavernTier: 6, upgradeCost: null, shortfall: null }];
      if (mode === 'test') entry.observer.view = ids[0];
      const viewer = ['judge', 'auto'].includes(mode) ? { isJudge: true } : { playerId: ids[0] };
      const snapshot = rooms.snapshot(entry), before = entry.engine.serialize(), coins = clone(snapshot.demo.refreshCoins);
      const html = render(snapshot, viewer);
      assert.match(html, /开战执行证据冲突/);
      assert.match(html, /已达最高本数.*当前 6 本，最高 6 本/);assert.doesNotMatch(html, /升级费 未知/);
      assert.equal(html.includes('class="formal-execution-evidence-review-form"'), !!viewer.isJudge);
      assert.equal(html.includes('class="formal-target-conflict-review-form"'), !!viewer.isJudge);
      assert.equal(snapshot.formalCompanion.executionConflicts[0].simulated, true);
      if (mode === 'judge') {
        rooms.action(entry.roomId, created.session.token, { type: 'review_formal_execution_evidence', requestId: 'fox', playerId: ids[0],
          gameRound: 6, requirement: 'maximum_six_minions', conflictDigest: execution.conflictDigest, verdict: 'satisfied',
          details: { windowClosed: true, observedCount: 6 }, note: '模拟开战复核' }, `review-${mode}`);
        const result = rooms.action(entry.roomId, created.session.token, { type: 'review_formal_target_conflict', requestId: 'fox',
          scope: difference.scope, digest: difference.digest, confirmed: true, note: '模拟目标复核' }, `review-${mode}`);
        assert.deepEqual(result.room.formalCompanion.executionConflicts, []);assert.deepEqual(result.room.formalCompanion.targetConflicts, []);
        assert.deepEqual(entry.engine.serialize(), before);assert.deepEqual(result.room.demo.refreshCoins, coins);
      }
    } finally { rooms.close(); }
  }
});

test('the common styles and both tutorials cover the new actual review controls', () => {
  const styles = read('dist/css/formal-companion.css'), guide = read('dist/js/demo-guide.js');
  assert.match(styles, /\.formal-execution-evidence-review-form/);assert.match(styles, /\.formal-target-conflict-review-form/);
  assert.match(styles, /@media\(max-width:640px\).*formal-execution-evidence-review-form/);
  assert.match(guide, /开战执行证据冲突/);assert.match(guide, /打开原技能修改控件/);assert.match(guide, /已达最高本数/);
  const room = fixture();
  for (const mode of ['player', 'judge']) {
    const viewer = mode === 'judge' ? { isJudge: true } : { playerId: 'p1' };
    const data = projectFormalDemoCompanion({ room, viewer, mode });
    assert.match(render({ ...room, formalCompanion: data }, viewer), mode === 'judge' ? /下方正式复核表单/ : /通知收到与裁判复核分别记录/);
  }
});
