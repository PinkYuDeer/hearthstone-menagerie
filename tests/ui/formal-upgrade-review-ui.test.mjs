import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { projectFormalDemoCompanion, applyFormalDemoCompanion } from '../../lib/formal-demo-adapter.mjs';
import { DemoRooms } from '../../lib/demo-rooms.mjs';

const read = name => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
const source = read('dist/js/formal-companion.js'), tournament = readTournamentSource();
const runtime = { window: {}, ZooCardVisuals: { cardFace: id => id === 'KNOWN' ? { name: '卡表随从' } : null } };
runInNewContext(read('dist/js/roles.js'), runtime);
runtime.ZOO_ROLES = runtime.window.ZOO_ROLES;
runInNewContext(source, runtime);
const { formalCompanionMarkup: render, executionPenaltyLabel } = runtime.ZooFormalCompanion;
const clone = value => JSON.parse(JSON.stringify(value));
const roster = () => Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `测试${i + 1}#1000`, seat: i + 1, membership: 'active' }));
const assessment = extra => ({ requestId: 'rabbit', playerId: 'p1', gameRound: 6, trigger: 'trinket_selection_completed',
  canUpgrade: false, acceptedCannotUpgrade: true, upgradeCost: 10, availableCoins: 2, boardMinionCount: 1, handMinionCount: 1,
  coinSpellCount: 0, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 1, shortfall: 4,
  board: [{ cardId: 'KNOWN', golden: true, attack: 6, health: 7 }],
  hand: [{ name: '私人锁定随从', keywordFlags: '10000' }, { name: '腐蚀的铸币' }], ...extra });
const penalty = extra => ({ id: 'penalty-fox', roleId: 10, playerId: 'p1', gameRound: 6,
  requirement: 'maximum_six_minions', delta: -3, active: true, reviews: [], ...extra });
function fixture(extra = {}) {
  return { id: 'isolated', workflowVersion: 2, phase: 'playing', roundNumber: 1, players: roster(),
    current: { picks: { p1: 9, p2: 10 }, skills: [
      { id: 'rabbit', playerId: 'p1', roleId: 9, kind: 'use', status: 'approved', payload: { gameRound: 5, effectiveRound: 6 } },
      { id: 'fox', playerId: 'p2', roleId: 10, kind: 'use', status: 'approved', payload: { gameRound: 5, effectiveRound: 6, targetId: 'p1' } },
    ], rankings: [], battleReports: [], combatEvents: [], damageReports: [], postgameCombatChecks: [], god: {} },
    formalCompanion: { enabled: true, requirements: [], registrations: [], manualReceipts: [], upgradeAssessments: [assessment()], executionPenalties: [penalty()], ...extra } };
}

test('rabbit snapshots show readable arithmetic, exact card metadata and no upload controls', () => {
  const html = render(fixture(), { playerId: 'p1' });
  assert.match(html, /饰品选择结束后 · 升级费 10 − 可用币 2 − 场上随从 1 − 手牌随从 1 − 铸币 0 − 血铸币 0 − 腐蚀币 1 × 2 = 4/);
  assert.match(html, /默认无法升本 · 待裁判复核/);
  assert.match(html, /formal-upgrade-evidence" open/);
  assert.match(html, /卡表随从<\/strong><span>金色<\/span><small>6 \/ 7/);
  assert.match(html, /私人锁定随从<\/strong><span>锁定/);
  assert.match(html, /血铸币指拼命发掘/);
  assert.doesNotMatch(html, /type="file"|reply-skill|entityId|keywordFlags|输入 JSON|formal-upgrade-review-form/);
});

test('rabbit and execution evidence remain private to the actual owner and judge', () => {
  const room = fixture(), before = clone(room);
  for (const viewer of [{ playerId: 'p2' }, { playerId: 'p8' }, {}]) {
    const html = render(room, viewer);
    assert.doesNotMatch(html, /私人锁定随从|formal-upgrade-assessment|formal-execution-penalty/);
  }
  const judge = render(room, { isJudge: true });
  assert.match(judge, /私人锁定随从|formal-upgrade-review-form/);
  assert.match(judge, /class="formal-execution-penalty-form" data-penalty="penalty-fox"/);
  assert.deepEqual(room, before);
});

test('partial snapshots and successful affordability cannot be mistaken for default exceptions', () => {
  for (const [value, text] of [[true, '可以升本'], [null, '采集条件不足 · 待核对']]) {
    const html = render(fixture({ upgradeAssessments: [assessment({ canUpgrade: value, upgradeCost: null, availableCoins: null, board: undefined, hand: undefined })] }), { isJudge: true });
    assert.match(html, new RegExp(text)); assert.match(html, /升级费 未知 − 可用币 未知/);
    assert.doesNotMatch(html, /默认无法升本 · 待裁判复核|formal-upgrade-review-form|formal-upgrade-evidence|阵容 · 0 张/);
  }
});

test('judge exception decisions and notes are escaped, persistent and tied to the exact boundary', () => {
  const html = render(fixture({ upgradeAssessments: [assessment({ requestId: 'r"<bad>', reviewedAt: 'now', acceptedCannotUpgrade: false, reviewNote: '"><script>bad()</script>' })] }), { isJudge: true });
  assert.match(html, /裁判确认应当升本/);
  assert.match(html, /data-request="r&quot;&lt;bad&gt;" data-player="p1" data-round="6"/);
  assert.match(html, /value="false" selected>应当升本/);
  assert.doesNotMatch(html, /name="note"[^>]*required/);
  assert.match(html, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>|<bad>/);
});

test('generic execution penalties identify each animal and requirement with restore controls', () => {
  const items = [penalty(), penalty({ id: 'rabbit-upgrade', roleId: 9, requirement: 'upgrade_tavern', sourceRoleIds: [8, 9] }),
    penalty({ id: 'cat-reversed', roleId: 8, requirement: 'do_not_upgrade_tavern', active: false }),
    penalty({ id: 'eagle', roleId: 16, requirement: 'maximum_two_dark_gifts', delta: -6 }),
    penalty({ id: 'lion', roleId: 1, requirement: 'surrender_before_combat' }),
    penalty({ id: 'pangolin', roleId: 15, requirement: 'do_not_play_minion' })];
  const html = render(fixture({ executionPenalties: items }), { isJudge: true });
  for (const item of items) assert.match(html, new RegExp(executionPenaltyLabel(item)));
  assert.match(html, /扣分已撤销/); assert.match(html, /value="false" selected>撤销本次扣分/);
  assert.match(html, /保留 \/ 恢复 -6 分/);
  assert.match(html, /小猫、兔子 · 本回合必须升级酒馆/);
  assert.match(html, /狮子 · 旧记录：开战前投降出局/, 'historical Lion penalties stay labelled as the retired rule');
  assert.equal((html.match(/class="formal-execution-penalty-form"/g) || []).length, 6);
  assert.doesNotMatch(html, /formal-fox-penalty-form|maximum_two_dark_gifts/);
});

class Form {
  constructor(className, dataset, values, valid = true) { Object.assign(this, { className, dataset, values, valid, id: '' }); }
  matches(selector) { return selector.split(',').some(s => s.trim() === `.${this.className}`); }
  reportValidity() { return this.valid; }
}
const submitSource = tournament.slice(tournament.indexOf("document.addEventListener('submit',async"), tournament.indexOf("document.addEventListener('toggle'"));
function submitHarness(judge = true, demo = null) {
  const calls = [], cleared = [], listeners = {};
  const scope = { room: { id: 'room', demo }, HTMLFormElement: Form, FormData: class { constructor(f) { this.values = f.values; } get(k) { return this.values[k]; } },
    document: { addEventListener(type, callback) { listeners[type] = callback; } }, app: { contains: () => true }, isJudge: () => judge,
    async act(type, payload) { calls.push({ type, payload: clone(payload) }); return {}; }, clearFormDraft: form => cleared.push(form) };
  runInNewContext(submitSource, scope);
  return { calls, cleared, submit: form => listeners.submit({ target: form, preventDefault() {} }) };
}

test('production form handlers send exact judge actions and clear only successful drafts', async () => {
  const h = submitHarness();
  const rabbit = new Form('formal-upgrade-review-form', { request: 'r1', player: 'p1', round: '6' }, { acceptedCannotUpgrade: 'false', note: '核对后应升本' });
  const fox = new Form('formal-execution-penalty-form', { penalty: 'penalty' }, { active: 'false', note: '撤销误判' });
  await h.submit(rabbit); await h.submit(fox);
  assert.deepEqual(h.calls, [
    { type: 'review_formal_upgrade_affordability', payload: { requestId: 'r1', playerId: 'p1', gameRound: 6, acceptedCannotUpgrade: false, note: '核对后应升本' } },
    { type: 'review_formal_execution_penalty', payload: { penaltyId: 'penalty', active: false, note: '撤销误判' } },
  ]);
  assert.deepEqual(h.cleared, [rabbit, fox]);
  for (const blocked of [submitHarness(false), submitHarness(true, { mode: 'auto', observer: {} })]) {
    await blocked.submit(rabbit); await blocked.submit(fox); assert.deepEqual(blocked.calls, []);
  }
  fox.valid = false; await h.submit(fox); assert.equal(h.calls.length, 2);
});

test('different requests, rounds and penalties never share a review draft key', () => {
  const scope = {};
  runInNewContext(tournament.slice(tournament.indexOf('function formDraftKey('), tournament.indexOf('function rememberFormDraft(')), scope);
  const keys = [
    new Form('formal-upgrade-review-form', { request: 'r1', player: 'p1', round: '6' }),
    new Form('formal-upgrade-review-form', { request: 'r1', player: 'p1', round: '7' }),
    new Form('formal-upgrade-review-form', { request: 'r2', player: 'p1', round: '6' }),
    new Form('formal-execution-penalty-form', { penalty: 'a' }), new Form('formal-execution-penalty-form', { penalty: 'b' }),
  ].map(scope.formDraftKey);
  assert.equal(new Set(keys).size, keys.length);
});

test('settlement recalculation preserves explicit and fallback penalty totals', () => {
  const room = { baseScores: [10, 8], current: { rankings: ['p1', 'p2'], adjustments: { p1: 1 },
    formalExecutionPenalties: [penalty(), penalty({ id: 'off', active: false, delta: -9 })], skillResults: [
      { playerId: 'p1', skillScore: 2 }, { playerId: 'p2', skillDelta: 1, penaltyScore: -6, penalties: [penalty({ roleId: 16, delta: -6 })] },
    ] } };
  const scope = { room, playerName: id => id };
  runInNewContext(tournament.slice(tournament.indexOf('function currentResults('), tournament.indexOf('function traceMarkup(')), scope);
  let results = clone(scope.currentResults());
  assert.deepEqual(results.map(r => [r.penaltyScore, r.finalScore]), [[-3, 10], [-6, 3]]);
  room.current.skillResults = [];
  results = clone(scope.currentResults());
  assert.deepEqual(results.map(r => [r.penaltyScore, r.finalScore]), [[-3, 8], [0, 8]]);
});

test('player and judge tutorials, automatic demo and test view render shared evidence controls', () => {
  const room = fixture(), before = clone(room);
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const viewer = ['judge', 'auto'].includes(mode) ? { isJudge: true } : { playerId: 'p1' };
    const simulated = { ...clone(room), demo: { mode, refreshCoins: 123 } };
    assert.equal(render(simulated, viewer), render(room, viewer));
    assert.equal(simulated.demo.refreshCoins, 123);
    const projected = projectFormalDemoCompanion({ room, viewer, mode });
    assert.equal(projected.upgradeAssessments[0].simulated, true);
    assert.equal(projected.executionPenalties[0].simulated, true);
    assert.match(render({ ...room, formalCompanion: projected }, viewer), /formal-upgrade-evidence/);
  }
  assert.deepEqual(room, before);
});

test('isolated review saves no engine facts, scores, skills, clocks or account assets', () => {
  const room = fixture(), before = clone(room), viewer = { isJudge: true };
  const projection = projectFormalDemoCompanion({ room, viewer });
  const upgrade = projection.upgradeAssessments[0], fox = projection.executionPenalties[0];
  const reviewed = applyFormalDemoCompanion({ room, viewer, payload: { type: 'upgrade_review', requestId: upgrade.requestId, playerId: upgrade.playerId,
    gameRound: upgrade.gameRound, evidenceDigest: upgrade.evidenceDigest, acceptedCannotUpgrade: false, note: '示例复核' } });
  assert.equal(reviewed.projection.upgradeAssessments[0].acceptedCannotUpgrade, false);
  assert.equal(reviewed.projection.upgradeAssessments[0].reviewNote, '示例复核');
  const revoked = applyFormalDemoCompanion({ room, state: reviewed.state, viewer, payload: { type: 'execution_penalty_review', penaltyId: fox.id, active: false, note: '示例撤销' } });
  assert.equal(revoked.projection.executionPenalties[0].active, false);
  const restored = applyFormalDemoCompanion({ room, state: revoked.state, viewer, payload: { type: 'execution_penalty_review', penaltyId: fox.id, active: true, note: '示例恢复' } });
  assert.equal(restored.projection.executionPenalties[0].active, true);
  assert.equal(projectFormalDemoCompanion({ room, viewer }).executionPenalties[0].active, true);
  assert.equal(projectFormalDemoCompanion({ room, viewer: { playerId: 'p8' } }).upgradeAssessments.length, 0);
  assert.throws(() => applyFormalDemoCompanion({ room, viewer: { playerId: 'p1' }, payload: { type: 'execution_penalty_review', penaltyId: fox.id, active: false } }), e => e.status === 403);
  assert.equal(applyFormalDemoCompanion({ room, viewer, payload: { type: 'execution_penalty_review', penaltyId: fox.id, active: false, note: '' } }).projection.executionPenalties[0].active, false);
  assert.deepEqual(room, before);
});

test('DemoRooms routes production judge review actions into the independent adapter', () => {
  const rooms = new DemoRooms({ formalCompanionDemo: true, now: () => 100000, random: max => Math.max(0, max - 1) });
  try {
    const created = rooms.create({ accountId: 'review-account' }), entry = rooms.rooms.get(created.room.id);
    rooms.action(entry.roomId, created.session.token, { type: 'demo_mode', mode: 'judge' }, 'review-account');
    for (let i = 0; i < 8; i++) entry.controller.fillSeat(entry.roomId, entry.session.token);
    const room = entry.engine.getPrivateRoom(entry.roomId), owner = room.players[0].id;
    room.phase = 'playing'; room.current.picks = { [owner]: 9, [room.players[1].id]: 10 };
    room.current.skills = [
      { id: 'r', playerId: owner, roleId: 9, status: 'approved', kind: 'use', payload: { gameRound: 5, effectiveRound: 6 } },
      { id: 'f', playerId: room.players[1].id, roleId: 10, status: 'approved', kind: 'use', payload: { gameRound: 5, effectiveRound: 6, targetId: owner } },
    ];
    const snapshot = rooms.snapshot(entry), before = entry.engine.serialize(), assets = clone(snapshot.demo.refreshCoins);
    const a = snapshot.formalCompanion.upgradeAssessments[0], p = snapshot.formalCompanion.executionPenalties[0];
    rooms.action(entry.roomId, created.session.token, { type: 'review_formal_upgrade_affordability', requestId: a.requestId,
      playerId: a.playerId, gameRound: a.gameRound, evidenceDigest: a.evidenceDigest, acceptedCannotUpgrade: false, note: '仅演示' }, 'review-account');
    const result = rooms.action(entry.roomId, created.session.token, { type: 'review_formal_execution_penalty', penaltyId: p.id, active: false, note: '仅演示' }, 'review-account');
    assert.equal(result.room.formalCompanion.executionPenalties[0].active, false);
    assert.equal(result.room.formalCompanion.upgradeAssessments[0].acceptedCannotUpgrade, false);
    assert.deepEqual(entry.engine.serialize(), before); assert.deepEqual(result.room.demo.refreshCoins, assets);
  } finally { rooms.close(); }
});

test('timing guidance matches fixed recruit snapshots and combat execution checks', () => {
  assert.match(tournament, /下一回合招募开始时，仍存活者中游戏真实榜单排最后的一人成为裁决对象/);
  assert.doesNotMatch(tournament, /开战前投降出局，可靠日志自动判定执行/);
  assert.match(tournament, /同轮开战时核对实际升本或未升本/);
  assert.match(tournament, /每个指定回合在开战时自动核对真实对手/);
  assert.doesNotMatch(tournament, /未勾选表示无法升级|rabbitProofAllowed|optionalRabbitProof/);
  const guide = read('dist/js/demo-guide.js');
  assert.match(guide, /狮子从第 10 回合起声明，下一回合招募开始时，按完整真实榜自动确定仍存活者中的末位/); assert.doesNotMatch(guide, /开战检查是否已投降出局/); assert.match(guide, /孔雀在所选回合开战时/);
});

test('current digest binds the rendered ability review, submitted action and draft identity', async () => {
  const digest = 'a'.repeat(64), changed = 'b'.repeat(64);
  const item = assessment({ evidenceDigest: digest, board: undefined, hand: undefined,
    currentIngestEvidence: { digest, state: 'satisfied', canUpgrade: false, requirement: 'upgrade_tavern' } });
  const room = fixture({ upgradeAssessments: [item] });
  const html = render(room, { isJudge: true });
  assert.match(html, new RegExp(`data-digest="${digest}"`));
  assert.match(html, /已自动确认无法升本/);
  assert.doesNotMatch(html, /formal-upgrade-evidence|待裁判复核/);
  const h = submitHarness(), form = new Form('formal-upgrade-review-form', { request: 'rabbit', player: 'p1', round: '6', digest },
    { acceptedCannotUpgrade: 'false', note: '实际可升级' });
  await h.submit(form); assert.equal(h.calls[0].payload.evidenceDigest, digest);
  const scope = {};
  runInNewContext(tournament.slice(tournament.indexOf('function formDraftKey('), tournament.indexOf('function rememberFormDraft(')), scope);
  const first = scope.formDraftKey(form); form.dataset.digest = changed;
  assert.notEqual(scope.formDraftKey(form), first);
  item.currentIngestEvidence = { digest: changed, state: 'conflict', canUpgrade: false };
  assert.doesNotMatch(render(room, { isJudge: true }), /formal-upgrade-review-form/);
  assert.match(render(room, { isJudge: true }), /当前证据已变化/);
});

test('demo ability review rejects an old digest and does not reuse its saved decision', () => {
  const room = fixture(), viewer = { isJudge: true };
  const item = projectFormalDemoCompanion({ room, viewer }).upgradeAssessments[0];
  const payload = { type: 'upgrade_review', requestId: item.requestId, playerId: item.playerId, gameRound: item.gameRound,
    evidenceDigest: item.evidenceDigest, acceptedCannotUpgrade: false, note: '核对示例' };
  const reviewed = applyFormalDemoCompanion({ room, viewer, payload });
  assert.throws(() => applyFormalDemoCompanion({ room, viewer, payload: { ...payload, hand: [] } }), error => error.status === 400);
  room.current.formalUpgradeAssessments = [{ ...assessment(), evidenceDigest: 'b'.repeat(64) }];
  assert.throws(() => applyFormalDemoCompanion({ room, viewer, payload }), error => error.status === 409);
  const next = projectFormalDemoCompanion({ room, state: reviewed.state, viewer }).upgradeAssessments[0];
  assert.equal(next.evidenceDigest, 'b'.repeat(64));
  assert.equal(next.reviewedAt, undefined); assert.equal(next.acceptedCannotUpgrade, true);
  room.current.formalUpgradeAssessments[0].currentIngestEvidence = { digest: 'b'.repeat(64), canUpgrade: false, state: 'conflict' };
  assert.throws(() => applyFormalDemoCompanion({ room, viewer, payload: { ...payload, evidenceDigest: 'b'.repeat(64) } }), error => error.status === 409);
});
