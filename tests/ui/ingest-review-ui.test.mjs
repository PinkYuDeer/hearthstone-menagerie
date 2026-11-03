import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { readTournamentSource } from '../helpers/tournament-source.mjs';
import { projectFormalDemoCompanion, applyFormalDemoCompanion } from '../../lib/formal-demo-adapter.mjs';
import { DemoRooms } from '../../lib/demo-rooms.mjs';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const tournament = readTournamentSource(), runtime = { window: {} };
runInNewContext(read('dist/js/roles.js'), runtime); runtime.ZOO_ROLES = runtime.window.ZOO_ROLES;
runInNewContext(read('dist/js/formal-companion.js'), runtime);
const render = runtime.ZooFormalCompanion.formalCompanionMarkup;
const clone = value => JSON.parse(JSON.stringify(value));
const review = (kind, extra = {}) => ({ id: `${kind}-review`, digest: `${kind}-digest-v1`,
  gameRound: 4, playerId: 'p1', opponentId: 'p2', killerId: 'p1', victimId: 'p2',
  reportType: 'damage', reportId: 'damage1', status: 'pending', ...extra });
function fixture() {
  return { id: 'ingest-reviews', workflowVersion: 2, phase: 'playing', roundNumber: 1,
    players: Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `证据选手${i + 1}#1000`, seat: i + 1, membership: 'active' })),
    current: { picks: {}, skills: [], rankings: [], battleReports: [], combatEvents: [],
      damageReports: [{ id: 'damage1', entries: [{ killerId: 'p2', damage: 11 }] }], postgameCombatChecks: [], god: {},
      ingestCombatReviews: [review('combat')], ingestBattleReviews: [review('battle')] },
    formalCompanion: { enabled: true, requirements: [], registrations: [], manualReceipts: [] } };
}

test('the shared formal panel renders digest-bound keep/withdraw forms only for judges', () => {
  const room = fixture(), before = clone(room), html = render(room, { isJudge: true });
  assert.equal((html.match(/class="formal-ingest-review-form"/g) || []).length, 2);
  assert.match(html, /证据选手1#1000 击杀 证据选手2#1000/);
  assert.match(html, /原反甲登记 · 实际损失 11/);
  assert.match(html, /data-kind="combat" data-review="combat-review" data-digest="combat-digest-v1"/);
  assert.match(html, /value="true">保留原登记/); assert.match(html, /value="false">撤销原登记/);
  assert.match(html, /name="note" rows="2" maxlength="500">/);
  for (const viewer of [{ playerId: 'p1' }, { playerId: 'p2' }, { playerId: 'p8' }, {}])
    assert.doesNotMatch(render(room, viewer), /formal-ingest-review|combat-digest|battle-digest/);
  assert.deepEqual(room, before);
});

test('settlement review shows the safe current candidate and submits an explicit digest-bound decision', async () => {
  const room = fixture(); room.current.ingestCombatReviews = []; room.current.ingestBattleReviews = [];
  room.current.ingestSettlementReviews = [review('settlement', { requirement: 'viper_target', canKeep: false, canUseCurrent: true,
    currentValue: { requestId: 'viper', hitIndex: 0, gameRound: 6, targetRank: 2, targetId: 'p3' } })];
  const html = render(room, { isJudge: true });
  assert.match(html, /蝮蛇初始榜目标/); assert.match(html, /第 6 回合初始第 2 名为 证据选手3#1000/);
  assert.match(html, /data-kind="settlement"/); assert.match(html, /value="use_current"/);
  assert.doesNotMatch(html, /value="true">保留原登记/);
  for (const viewer of [{ playerId: 'p1' }, { playerId: 'p8' }, {}])
    assert.doesNotMatch(render(room, viewer), /settlement-digest|formal-ingest-review-form/);
  const h = harness(); await h.submit(new Form('settlement', { approved: 'use_current' }));
  assert.deepEqual(h.calls, [{ type: 'review_ingest_settlement', payload: {
    reviewId: 'settlement-review', digest: 'settlement-digest-v1', decision: 'use_current', note: '实际证据核对' } }]);
});

test('all four independent demo views share settlement candidates and decisions without touching the engine or assets', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const rooms = new DemoRooms({ formalCompanionDemo: true, now: () => 100000, random: max => Math.max(0, max - 1) });
    try {
      const accountId = `settlement-${mode}`, created = rooms.create({ accountId }), entry = rooms.rooms.get(created.room.id);
      rooms.action(entry.roomId, created.session.token, { type: 'demo_mode', mode }, accountId);
      for (let i = 0; i < 8; i++) entry.controller.fillSeat(entry.roomId, entry.session.token);
      const room = entry.engine.getPrivateRoom(entry.roomId), ids = room.players.map(player => player.id);
      room.phase = 'playing'; room.current.picks = Object.fromEntries(ids.map(id => [id, 1]));
      room.current.ingestSettlementLedger = { proof: 'PRIVATE-LEDGER' };
      room.current.ingestSettlementReviews = [review('settlement', { playerId: ids[0], requirement: 'final_placements', canKeep: false,
        canUseCurrent: true, currentValue: { placements: [{ playerId: ids[0], rank: 7 }, { playerId: ids[1], rank: 8 }], raw: 'PRIVATE-CANDIDATE' } })];
      entry.viewerPlayerId = ids[0]; entry.openingPlayerId = ids[0]; if (mode === 'test') entry.observer.view = ids[0];
      const viewer = ['judge', 'auto'].includes(mode) ? { isJudge: true } : { playerId: ids[0] };
      const snapshot = rooms.snapshot(entry), before = entry.engine.serialize(), coins = clone(snapshot.demo.refreshCoins);
      const html = render(snapshot, viewer);
      assert.equal(html.includes('真实最终名次'), viewer.isJudge === true, mode);
      assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE-/);
      if (mode === 'judge') {
        const payload = { type: 'review_ingest_settlement', reviewId: 'settlement-review', digest: 'settlement-digest-v1', decision: 'use_current', note: '独立演示核对' };
        assert.throws(() => rooms.action(entry.roomId, created.session.token, { ...payload, digest: 'stale' }, accountId));
        rooms.action(entry.roomId, created.session.token, payload, accountId);
        const after = rooms.snapshot(entry);
        assert.deepEqual(after.formalCompanion.ingestSettlementReviews, []);
        assert.deepEqual(entry.engine.serialize(), before); assert.deepEqual(after.demo.refreshCoins, coins);
      }
    } finally { rooms.close(); }
  }
});

test('review identities are escaped and drafts are isolated by kind, review ID and digest', () => {
  const room = fixture(); room.current.ingestCombatReviews[0].digest = '"><svg onload=bad()>';
  assert.doesNotMatch(render(room, { isJudge: true }), /<svg/);
  const scope = {};
  runInNewContext(tournament.slice(tournament.indexOf('function formDraftKey('), tournament.indexOf('function rememberFormDraft(')), scope);
  const keys = [];
  for (const kind of ['combat', 'battle']) for (const id of ['one', 'two']) for (const digest of ['old', 'new'])
    keys.push(scope.formDraftKey({ matches: name => name === '.formal-ingest-review-form', dataset: { kind, review: id, digest } }));
  assert.equal(new Set(keys).size, 8);
});

class Form {
  constructor(kind = 'combat', values = {}) { this.dataset = { kind, review: `${kind}-review`, digest: `${kind}-digest-v1` }; this.values = { approved: 'true', note: ' 实际证据核对 ', ...values }; this.valid = true; }
  matches(selector) { return selector === '.formal-ingest-review-form'; }
  reportValidity() { return this.valid; }
}
function harness({ judge = true, success = true, demo = null } = {}) {
  const calls = [], cleared = [], listeners = {};
  const scope = { room: { demo }, HTMLFormElement: Form,
    FormData: class { constructor(form) { this.values = form.values; } get(key) { return this.values[key]; } },
    document: { addEventListener(type, listener) { listeners[type] = listener; } }, app: { contains: () => true }, isJudge: () => judge,
    async act(type, payload) { calls.push({ type, payload: clone(payload) }); return success; }, clearFormDraft: form => cleared.push(form) };
  runInNewContext(tournament.slice(tournament.indexOf("document.addEventListener('submit',async"), tournament.indexOf("document.addEventListener('toggle'")), scope);
  return { calls, cleared, submit: form => listeners.submit({ target: form, preventDefault() {} }) };
}

test('submit sends explicit boolean decisions, bound digest and trimmed notes for both real review actions', async () => {
  const h = harness(); await h.submit(new Form()); await h.submit(new Form('battle', { approved: 'false' }));
  assert.deepEqual(h.calls, ['combat', 'battle'].map((kind, index) => ({ type: `review_ingest_${kind}`,
    payload: { reviewId: `${kind}-review`, digest: `${kind}-digest-v1`, approved: index === 0, note: '实际证据核对' } })));
  assert.equal(h.cleared.length, 2);
});

test('pangolin correction uses the shared form, explicit decision protocol and only offers legal preservation', async () => {
  const room = fixture(); room.current.ingestCombatReviews = []; room.current.ingestBattleReviews = [];
  room.current.ingestRuleReviews = [review('rule', { requestId: 'pangolin', gameRound: 1,
    requirement: 'do_not_play_minion', canKeep: false })];
  let html = render(room, { isJudge: true });
  assert.match(html, /穿山甲开战阵容|原执行登记/);
  assert.match(html, /data-kind="rule"/); assert.match(html, /value="false">撤销原登记/);
  assert.doesNotMatch(html, /value="true">保留原登记/);
  assert.match(html, /原声明或作用目标已失效，只可撤销/);
  room.current.ingestRuleReviews[0].canKeep = true;
  html = render(room, { isJudge: true }); assert.match(html, /value="true">保留原登记/);
  for (const viewer of [{ playerId: 'p1' }, { playerId: 'p8' }, {}]) assert.doesNotMatch(render(room, viewer), /rule-digest|formal-ingest-review-form/);
  const h = harness();
  await h.submit(new Form('rule')); await h.submit(new Form('rule', { approved: 'false' }));
  assert.deepEqual(h.calls.map(call => call.payload), ['keep', 'withdraw'].map(decision => ({
    reviewId: 'rule-review', digest: 'rule-digest-v1', decision, note: '实际证据核对' })));
  assert.ok(h.calls.every(call => call.type === 'review_ingest_rule'));
  const before = clone(room), payload = { type: 'ingest_rule_review', reviewId: 'rule-review', digest: 'rule-digest-v1', decision: 'withdraw', note: '原目标已更正' };
  const result = applyFormalDemoCompanion({ room, viewer: { isJudge: true }, payload });
  assert.deepEqual(result.projection.ingestRuleReviews, []); assert.deepEqual(room, before);
  room.current.ingestRuleReviews[0].canKeep = false;
  assert.throws(() => applyFormalDemoCompanion({ room, viewer: { isJudge: true }, payload: { ...payload, decision: 'keep' } }), error => error.status === 409);
});

test('fox binding, opening limits and peacock counts use the shared review form with accurate labels in every demo view', () => {
  const room = fixture(); room.current.ingestCombatReviews = []; room.current.ingestBattleReviews = [];
  for (const [requirement, label, canKeep] of [['fox_actual_opponent', '狐狸实际配对对手', false],
    ['maximum_six_minions', '狐狸开战随从数量', true], ['peacock_opening_counts', '孔雀开战种族数量', true]]) {
    room.current.ingestRuleReviews = [review('rule', { requestId: 'opening', requirement, canKeep })];
    const before = clone(room), html = render(room, { isJudge: true });
    assert.match(html, new RegExp(label)); assert.doesNotMatch(html, /穿山甲开战阵容/);
    assert.equal(html.includes('value="true">保留原登记'), canKeep);
    for (const mode of ['player', 'judge', 'auto', 'test']) {
      const perspective = ['judge', 'auto', 'test'].includes(mode) ? { isJudge: true } : { playerId: 'p1' };
      const simulated = clone(room); simulated.demo = { mode };
      simulated.formalCompanion = projectFormalDemoCompanion({ room: simulated, viewer: perspective, mode });
      const preview = render(simulated, perspective);
      assert.equal(preview.includes(label), perspective.isJudge === true);
      assert.equal(preview.includes('value="true">保留原登记'), perspective.isJudge === true && canKeep);
    }
    assert.deepEqual(room, before);
  }
});

test('pending opening evidence and count records never ask for duplicate manual execution', () => {
  const room = fixture(); room.current.ingestCombatReviews = []; room.current.ingestBattleReviews = [];
  room.formalCompanion.requirements = [{ key: 'pending-opening', kind: 'ingest_evidence', animal: '狐狸', playerId: 'p1',
    visibility: 'owner_and_judge', reason: '第 6 回合：等待对手完整开战阵容。证据齐备后自动登记。' }];
  room.formalCompanion.registrations = [{ playerId: 'p1', title: '孔雀开战种族数量已登记', finalized: true,
    visibility: 'owner_and_judge', payload: { gameRound: 6, verdict: 'violation', selfCount: 2, opponentCount: 0 } }];
  const html = render(room, { isJudge: true });
  assert.match(html, /等待采集证据/); assert.match(html, /本人所选种族 2 个.*对手所选种族 0 个/);
  assert.doesNotMatch(html, /formal-completion-form|请使用本页现有技能登记控件补齐|实际执行.*截图/);
  assert.doesNotMatch(render(room, {}), /孔雀开战种族数量已登记|等待对手完整开战阵容/);
});

test('judges can adopt current safe peacock counts without resubmitting facts, including every isolated demo view', async () => {
  const room=fixture();room.current.ingestCombatReviews=[];room.current.ingestBattleReviews=[];
  room.current.ingestRuleReviews=[review('rule',{requestId:'peacock',requirement:'peacock_opening_counts',canKeep:false,canUseCurrent:true,
    currentCounts:{selfCount:2,opponentCount:0,opponentId:'p2',board:'PRIVATE-BOARD'}})];
  const html=render(room,{isJudge:true});assert.match(html,/采用当前可靠证据，替换旧登记/);
  assert.match(html,/当前可靠证据：本人所选种族 2 个，对手所选种族 0 个/);
  assert.doesNotMatch(html,/PRIVATE-BOARD|value="true">保留原登记/);
  const h=harness();await h.submit(new Form('rule',{approved:'use_current'}));
  assert.equal(h.calls[0].payload.decision,'use_current');assert.equal(h.calls[0].payload.selfCount,undefined);
  const invalid=harness();await invalid.submit(new Form('battle',{approved:'use_current'}));assert.deepEqual(invalid.calls,[]);
  const payload={type:'ingest_rule_review',reviewId:'rule-review',digest:'rule-digest-v1',decision:'use_current',note:'采用当前可靠计数'};
  for(const mode of ['player','judge','auto','test']){
    const viewer=mode==='player'?{playerId:'p1'}:{isJudge:true};
    const projected=projectFormalDemoCompanion({room,viewer,mode});
    assert.doesNotMatch(JSON.stringify(projected),/PRIVATE-BOARD/);
    if(mode==='player')assert.throws(()=>applyFormalDemoCompanion({room,viewer,payload}),error=>error.status===403);
    else assert.deepEqual(applyFormalDemoCompanion({room,viewer,payload}).projection.ingestRuleReviews,[]);
  }
  room.current.ingestRuleReviews[0].canUseCurrent=false;
  assert.throws(()=>applyFormalDemoCompanion({room,viewer:{isJudge:true},payload}),error=>error.status===409);
});

test('cannot-play is an explicit judge decision bound to the current complete empty opening', async () => {
  const room = fixture(), digest = 'a'.repeat(64), currentDigest = 'b'.repeat(64);
  room.current.formalExecutionEvidence = [{ requestId: 'pangolin', playerId: 'p1', gameRound: 1,
    requirement: 'play_minion', verdict: 'violation', source: 'companion', details: {
      boardComplete: true, windowClosed: true, observedCount: 0, evidenceDigest: digest,
    }, currentIngestEvidence: { digest: currentDigest, state: 'violated', requirement: 'play_minion',
      boardComplete: true, windowClosed: true, observedCount: 0 } }];
  const html = render(room, { isJudge: true });
  assert.match(html, /formal-pangolin-exception-form/);
  assert.match(html, /空场本身不证明无法上怪/);
  assert.ok(html.includes(`data-digest="${currentDigest}"`));
  for (const viewer of [{ playerId: 'p1' }, { playerId: 'p8' }, {}]) assert.doesNotMatch(render(room, viewer), /formal-pangolin-exception-form/);
  class ExceptionForm extends Form {
    constructor(values = {}) { super('rule', values); this.dataset = { request: 'pangolin', player: 'p1', round: '1', digest: currentDigest }; }
    matches(selector) { return selector === '.formal-pangolin-exception-form'; }
  }
  const h = harness(); await h.submit(new ExceptionForm({ cannotPlay: 'true' }));
  await h.submit(new ExceptionForm({ cannotPlay: 'false' }));
  assert.deepEqual(h.calls.map(call => call.payload), [true, false].map(cannotPlay => ({
    requestId: 'pangolin', playerId: 'p1', gameRound: 1, evidenceDigest: currentDigest, cannotPlay, note: '实际证据核对',
  })));
  assert.ok(h.calls.every(call => call.type === 'record_ingest_pangolin_exception'));
  for (const options of [{ judge: false }, { demo: { mode: 'auto', observer: {} } }]) {
    const denied = harness(options); await denied.submit(new ExceptionForm({ cannotPlay: 'true' })); assert.deepEqual(denied.calls, []);
  }
  room.current.formalExecutionEvidence[0].currentIngestEvidence.observedCount = 1;
  assert.doesNotMatch(render(room, { isJudge: true }), /formal-pangolin-exception-form/);
});

test('four tutorial views use the same exception panel and the demo decision changes only isolated state', () => {
  const room = fixture(), before = clone(room), digest = 'c'.repeat(64);
  room.current.formalExecutionEvidence = [{ requestId: 'pangolin', playerId: 'p1', gameRound: 1,
    requirement: 'play_minion', verdict: 'violation', source: 'companion', details: {
      boardComplete: true, windowClosed: true, observedCount: 0, evidenceDigest: digest,
    } }];
  const original = clone(room);
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const viewer = mode === 'judge' ? { isJudge: true } : mode === 'auto' ? {} : { playerId: 'p1' };
    const projection = projectFormalDemoCompanion({ room, viewer, mode });
    const html = render({ ...room, formalCompanion: projection }, viewer);
    assert.equal(html.includes('class="formal-pangolin-exception-form"'), mode === 'judge', mode);
  }
  const payload = { type: 'pangolin_exception', requestId: 'pangolin', playerId: 'p1', gameRound: 1,
    evidenceDigest: digest, cannotPlay: true, note: '演示核实能力' };
  const result = applyFormalDemoCompanion({ room, viewer: { isJudge: true }, payload });
  assert.equal(result.projection.pangolinExceptions[0].details.cannotPlay, true);
  assert.deepEqual(room, original);
  assert.throws(() => applyFormalDemoCompanion({ room, viewer: { playerId: 'p1' }, payload }), error => error.status === 403);
  assert.throws(() => applyFormalDemoCompanion({ room, viewer: { isJudge: true }, payload: { ...payload, evidenceDigest: 'old' } }), error => error.status === 409);
  assert.equal(before.current.formalExecutionEvidence, undefined);
});

test('submit rejects missing decisions, invalid forms, nonjudge and auto observers; failed saves keep drafts', async () => {
  for (const config of [{ judge: false }, { demo: { mode: 'auto', observer: {} } }]) {
    const h = harness(config); await h.submit(new Form()); assert.deepEqual(h.calls, []);
  }
  const h = harness();
  for (const form of [new Form('bad'), new Form('combat', { approved: '' }), new Form('combat', { approved: 'yes' })]) await h.submit(form);
  const invalid = new Form(); invalid.valid = false; await h.submit(invalid); assert.deepEqual(h.calls, []);
  const failed = harness({ success: false }); await failed.submit(new Form()); assert.equal(failed.calls.length, 1); assert.deepEqual(failed.cleared, []);
});

test('isolated review adapter stores value decisions only and reopens a changed digest', () => {
  const room = fixture(), before = clone(room), viewer = { isJudge: true };
  let state;
  for (const kind of ['combat', 'battle']) {
    const result = applyFormalDemoCompanion({ room, state, viewer, payload: { type: `ingest_${kind}_review`,
      reviewId: `${kind}-review`, digest: `${kind}-digest-v1`, approved: kind === 'combat', note: '模拟核对实际证据' } });
    state = result.state; assert.deepEqual(result.projection[kind === 'combat' ? 'ingestCombatReviews' : 'ingestBattleReviews'], []);
  }
  assert.deepEqual(room, before);
  room.current.ingestCombatReviews[0].digest = 'combat-digest-v2';
  const changed = projectFormalDemoCompanion({ room, state, viewer });
  assert.equal(changed.ingestCombatReviews.length, 1); assert.equal(changed.ingestBattleReviews.length, 0);
  assert.deepEqual(projectFormalDemoCompanion({ room, state, viewer: { playerId: 'p1' } }).ingestCombatReviews, []);
});

test('demo reviews reject stale digests, private-field replacement and all nonjudge actors', () => {
  const room = fixture(), before = clone(room), payload = { type: 'ingest_battle_review',
    reviewId: 'battle-review', digest: 'battle-digest-v1', approved: true, note: '核对' };
  for (const viewer of [{ playerId: 'p1' }, { playerId: 'p8' }, {}])
    assert.throws(() => applyFormalDemoCompanion({ room, viewer, payload }), error => error.status === 403);
  for (const patch of [{ digest: 'stale' }, { approved: 'true' }, { reportId: 'replace' }, { source: 'fake-callback' }])
    assert.throws(() => applyFormalDemoCompanion({ room, viewer: { isJudge: true }, payload: { ...payload, ...patch } }));
  assert.deepEqual(room, before);
});

test('player tutorial, judge tutorial, automatic and test views reuse the production review panel without score or asset writes', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const rooms = new DemoRooms({ formalCompanionDemo: true, now: () => 100000, random: max => Math.max(0, max - 1) });
    try {
      const accountId = `ingest-${mode}`, created = rooms.create({ accountId }), entry = rooms.rooms.get(created.room.id);
      rooms.action(entry.roomId, created.session.token, { type: 'demo_mode', mode }, accountId);
      for (let i = 0; i < 8; i++) entry.controller.fillSeat(entry.roomId, entry.session.token);
      const room = entry.engine.getPrivateRoom(entry.roomId), ids = room.players.map(player => player.id);
      room.phase = 'playing';room.current.picks = Object.fromEntries(ids.map(id => [id, 1]));
      room.current.ingestCombatReviews = [review('combat', { killerId: ids[0], victimId: ids[1] })];
      room.current.ingestBattleReviews = [review('battle', { playerId: ids[0], opponentId: ids[1] })];
      entry.viewerPlayerId = ids[0];entry.openingPlayerId = ids[0];if (mode === 'test') entry.observer.view = ids[0];
      const viewer = ['judge', 'auto'].includes(mode) ? { isJudge: true } : { playerId: ids[0] };
      const snapshot = rooms.snapshot(entry), before = entry.engine.serialize(), coins = clone(snapshot.demo.refreshCoins);
      const html = render(snapshot, viewer);
      assert.equal(html.includes('class="formal-ingest-review-form"'), !!viewer.isJudge, mode);
      if (viewer.isJudge) assert.equal(snapshot.formalCompanion.ingestCombatReviews[0].simulated, true);
      else assert.deepEqual(snapshot.formalCompanion.ingestCombatReviews, []);
      if (mode === 'judge') {
        for (const kind of ['combat', 'battle']) rooms.action(entry.roomId, created.session.token,
          { type: `review_ingest_${kind}`, reviewId: `${kind}-review`, digest: `${kind}-digest-v1`, approved: false, note: '演示撤销' }, accountId);
        const after = rooms.snapshot(entry);
        assert.deepEqual(after.formalCompanion.ingestCombatReviews, []);assert.deepEqual(after.formalCompanion.ingestBattleReviews, []);
        assert.deepEqual(entry.engine.serialize(), before);assert.deepEqual(after.demo.refreshCoins, coins);
      }
    } finally { rooms.close(); }
  }
});

test('common responsive styles and both tutorials explain the judge-only late evidence review', () => {
  assert.match(read('dist/css/formal-companion.css'), /@media\(max-width:640px\).*formal-ingest-review-form/);
  assert.match(read('dist/js/demo-guide.js'), /迟到战斗证据复核.*保留或撤销/);
  for (const mode of ['player', 'judge']) {
    const room = fixture(), viewer = mode === 'judge' ? { isJudge: true } : { playerId: 'p1' };
    room.formalCompanion = projectFormalDemoCompanion({ room, viewer, mode });
    assert.match(render(room, viewer), mode === 'judge' ? /迟到战斗证据由裁判核对原登记，选择保留或撤销/ : /迟到战斗证据复核仅由裁判处理/);
  }
});


test('current combat review uses its evidence digest and three explicit decisions without exposing private scope', async () => {
  const room = fixture(); room.current.ingestBattleReviews = [];
  room.current.ingestCombatReviews = [review('combat', { kind: 'combat_evidence', version: 1,
    evidenceDigest: 'current-combat-evidence', canUseCurrent: true, canKeep: true })];
  const html = render(room, { isJudge: true });
  assert.match(html, /data-kind="combat_evidence" data-review="combat-review" data-digest="current-combat-evidence"/);
  assert.match(html, /采用当前可靠证据/); assert.match(html, /保留原登记/); assert.match(html, /撤销原登记/);
  assert.doesNotMatch(html, /狮子|存活末位/);
  for (const viewer of [{ playerId: 'p1' }, { playerId: 'p2' }, {}])
    assert.doesNotMatch(render(room, viewer), /current-combat-evidence|formal-ingest-review-form/);
  for (const [choice, decision] of [['use_current', 'use_current'], ['true', 'keep'], ['false', 'withdraw']]) {
    const h = harness(); await h.submit(new Form('combat_evidence', { approved: choice }));
    assert.deepEqual(h.calls, [{ type: 'review_ingest_combat_evidence', payload: {
      reviewId: 'combat_evidence-review', evidenceDigest: 'combat_evidence-digest-v1', decision, note: '实际证据核对' } }]);
  }
});

test('hawk corrections expose the server-authorized current decision through the shared rule review', async () => {
  for (const requirement of ['hawk_initial_armor', 'maximum_two_dark_gifts']) {
    const room = fixture(); room.current.ingestCombatReviews = []; room.current.ingestBattleReviews = [];
    room.current.ingestRuleReviews = [review('hawk', { kind: 'hawk', requirement,
      canUseCurrent: true, canKeep: false })];
    const html = render(room, { isJudge: true });
    assert.match(html, /data-kind="rule" data-review="hawk-review" data-digest="hawk-digest-v1"/);
    assert.match(html, /采用当前可靠证据/); assert.match(html, /当前苍鹰证据已备齐/);
    assert.doesNotMatch(html, /value="true">保留原登记/);
    for (const viewer of [{ playerId: 'p1' }, { playerId: 'p2' }, {}])
      assert.doesNotMatch(render(room, viewer), /hawk-digest-v1|formal-ingest-review-form/);
    room.current.ingestRuleReviews[0].canUseCurrent = false;
    assert.doesNotMatch(render(room, { isJudge: true }), /采用当前可靠证据/);
  }
  const h = harness(); await h.submit(new Form('rule', { approved: 'use_current' }));
  assert.deepEqual(h.calls, [{ type: 'review_ingest_rule', payload: {
    reviewId: 'rule-review', digest: 'rule-digest-v1', decision: 'use_current', note: '实际证据核对' } }]);
});

test('all evidence review forms save a selected decision without a note', async()=>{
 for(const kind of ['combat','battle','rule','settlement','lion','combat_evidence']){
  const h=harness();await h.submit(new Form(kind,{approved:'false',note:''}));
  assert.equal(h.calls.length,1);assert.equal(h.calls[0].payload.note,'');
 }
});
