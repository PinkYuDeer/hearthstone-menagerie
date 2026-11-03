import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { FORMAL_ANIMAL_REGISTRATION_FORMS } from '../../lib/formal-animal-automation.mjs';
import { settlementFactsMarkup } from '../../dist/js/tournament/settlement-facts.js';
import { ui as factsUi, actions as factsActions } from '../../dist/js/tournament/runtime.js';
import { escapeHTML } from '../../dist/js/tournament/utils.js';

const source = readFileSync(new URL('../../dist/js/formal-companion.js', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../../dist/css/formal-companion.css', import.meta.url), 'utf8');
const catalogContext = { window: {} };
runInNewContext(readFileSync(new URL('../../dist/js/roles.js', import.meta.url), 'utf8'), catalogContext);
const animalRoles = catalogContext.window.ZOO_ROLES;
const context = { ZOO_ROLES: animalRoles };
runInNewContext(source, context);
const { formalCompanionMarkup, readFormalCompletion } = context.ZooFormalCompanion;
const { rosterStatusMarkup } = context.ZooFormalCompanion;
const clone = value => JSON.parse(JSON.stringify(value));
const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, seat: i + 1, name: `测试选手${i + 1}#100${i}`, membership: 'active' }));
const viewer = { playerId: 'p1', isJudge: false };
const requirement = (roleId, extra = {}) => ({ key: `requirement-${roleId}`, roleId, animal: '测试动物', playerId: 'p1',
  kind: 'manual_completion', reason: '补齐真实对局信息', deadline: '局后、积分结算前',
  registrationForms: FORMAL_ANIMAL_REGISTRATION_FORMS[roleId], ...extra });
function room(extra = {}) { return { id: 'simulated-room', phase: 'postgame', roundNumber: 1, players: clone(players),
  formalCompanion: { enabled: true, acceptedSources: 1, connectedSources: 1, ownCapture: 'verified',
    connections: [{ playerId: 'p1', connected: true, verified: true }],
    registrations: [], requirements: [], manualReceipts: [], ...extra } }; }
const input = (value = '', extra = {}) => ({ value: String(value), type: 'text', ...extra });

test('seating and animal selection show room names immediately without stale game observations', () => {
  const fixture = room({ registrations: [{ type: 'stale-record' }], rosterStatus: { gameRound: 11, players: [{ playerId: 'p1', health: 10, armor: 2 }] } });
  for (const phase of ['lobby', 'draw', 'ban', 'pick', 'finished']) {
    fixture.phase = phase;
    for (const perspective of [viewer, { isJudge: true }]) {
      assert.equal(formalCompanionMarkup(fixture, perspective), '');
      const live = rosterStatusMarkup(fixture, perspective);
      if (phase === 'finished') assert.equal(live, '');
      else {
        assert.equal(rosterRows(live).length, 8);
        assert.match(live, /测试选手1<span class="formal-roster-tag">#1000<\/span>/);
        assert.doesNotMatch(live, /第 11 回合|formal-roster-stat is-health|formal-roster-stat is-armor/);
      }
    }
  }
});

test('automatic and pending skill states never offer a nonactivation checkbox', () => {
  const fixture = room(); fixture.phase = 'pregame'; fixture.settings = { automaticReferee: true };
  fixture.formalCompanion.pregameReady = { confirmedPlayerIds: ['p1'], automaticPlayerIds: ['p1'], neededPlayerIds: [], declinablePlayerIds: [] };
  assert.match(formalCompanionMarkup(fixture, viewer), /你的赛前准备已自动完成/);
  assert.doesNotMatch(formalCompanionMarkup(fixture, viewer), /formal-pregame-form/);
  fixture.formalCompanion.pregameReady = { confirmedPlayerIds: [], neededPlayerIds: ['p1'], pendingPlayerIds: ['p1'], declinablePlayerIds: [] };
  assert.match(formalCompanionMarkup(fixture, viewer), /你的赛前技能已提交/);
  assert.doesNotMatch(formalCompanionMarkup(fixture, viewer), /formal-pregame-form/);
});
const checked = (value = 'true', active = true) => input(value, { type: 'checkbox', checked: active });
function form(reportType, fields, values = {}, extra = {}) {
  return { dataset: { requirement: 'test-key', requirementKey: 'test-key', reportType,
    formalSchema: JSON.stringify({ fields, players: players.map(player => player.id), viewerPlayerId: 'p1' }), ...extra },
  elements: { formalConfirmed: checked(), ...values } };
}
const parse = value => clone(readFormalCompletion(value));

test('remaining information and automatic records are separate, and Viper records name the actual target', () => {
  const fixture = room({ registrations: [{ type: 'confirm_viper_target', playerId: 'p1', visibility: 'owner_and_judge',
    payload: { hits: [{ gameRound: 6, targetRank: 3, targetId: 'p3' }] } }], requirements: [] });
  const html = formalCompanionMarkup(fixture, viewer);
  const pending = html.slice(html.indexOf('aria-label="剩余需要信息"'), html.indexOf('aria-label="自动登记信息"'));
  assert.match(pending, /当前没有待补事项/); assert.doesNotMatch(pending, /formal-completion-form|毒液目标/);
  assert.match(html, /蝮蛇 · 毒液目标/); assert.match(html, /第 6 回合 · 当时第 3 名 · 目标：测试选手3#1002/);
  assert.doesNotMatch(formalCompanionMarkup(fixture, { playerId: 'p2' }), /毒液目标|目标：测试选手3/);
  for (const mode of ['player', 'judge', 'automatic', 'test']) {
    const data = clone(fixture); data.demo = { mode };
    assert.match(formalCompanionMarkup(data, mode === 'judge' ? { isJudge: true } : viewer), /目标：测试选手3#1002/);
  }
});

test('shared observed health and armor use known values without presenting partial totals as complete', () => {
  const html = formalCompanionMarkup(room({ sharedPlayerFacts: { complete: false, players: [
    { playerId: 'p2', currentHealth: 18, currentArmor: 0, initialArmor: 8, armorGained: 5, healthLost: 12 },
    { playerId: 'p3', currentHealth: null, currentArmor: null },
  ] } }), viewer);
  assert.match(html, /全员已采集信息/); assert.match(html, /测试选手2#1001/);
  assert.match(html, /生命 18 · 护甲 0 · 初始护甲 8 · 已观测叠甲 \+5 · 已观测掉血 12/);
  assert.match(html, /累计仅包含已观测到的变化/); assert.doesNotMatch(html, /生命 null|护甲 null/);
});

test('a shared final-placement task lists missing players once and the completed record shows only the viewers placement, with all eight for the judge', () => {
  const task = { key: 'placements:1', kind: 'final_placements', shared: true, reason: '完整后自动归入登记信息',
    canComplete: true, manualPlayerIds: ['p1'], missingPlayerIds: ['p1', 'p2'],
    registrationForms: FORMAL_ANIMAL_REGISTRATION_FORMS[2].filter(form => form.reportType === 'final_placements') };
  const pending = formalCompanionMarkup(room({ requirements: [task] }), viewer);
  assert.equal((pending.match(/data-formal-requirement=/g) || []).length, 1);
  assert.match(pending, /尚缺：测试选手1#1000/); assert.doesNotMatch(pending, /尚缺：.*测试选手2/);
  assert.match(pending, /请优先在上方出局记录登记/);
  const playerSelect = pending.match(/<select[^>]+name="playerId"[^>]*>(.*?)<\/select>/s)[1];
  assert.match(playerSelect, /value="p1"/); assert.doesNotMatch(playerSelect, /value="p2"/);
  const completed = formalCompanionMarkup(room({ registrations: [{ type: 'final_placements_complete', source: 'room_records',
    payload: { placements: players.map((player, i) => ({ playerId: player.id, rank: i + 1 })) } }] }), viewer);
  assert.doesNotMatch(completed, /data-formal-requirement=/);
  assert.match(completed, /第 1 名：测试选手1#1000/); assert.doesNotMatch(completed, /第 8 名：测试选手8#1007/);
  assert.match(completed, /出局记录已完整/);
});

test('a disputed prior automatic registration returns to remaining information instead of claiming verified automatic evidence', () => {
  const html = formalCompanionMarkup(room({ reviewRequired: true, registrations: [{ type: 'record_combat', playerId: 'p1', reviewRequired: true,
    payload: { gameRound: 4, killerId: 'p2', victimId: 'p3', lethal: true } }] }), viewer);
  const before = html.slice(html.indexOf('aria-label="剩余需要信息"'), html.indexOf('aria-label="自动登记信息"'));
  const after = html.slice(html.indexOf('aria-label="自动登记信息"'));
  assert.match(before, /待核对登记/); assert.match(before, /测试选手2#1001 → 测试选手3#1002/);
  assert.doesNotMatch(after, /真实击杀|已证实自动/);
});

test('shared production controls render source verification, registrations and manual receipts from isolated fixtures', () => {
  const html = formalCompanionMarkup(room({ registrations: [{ type: 'rank', playerId: 'p1', payload: { playerId: 'p1', rank: 8, gameRound: 5 } }],
    manualReceipts: [{ reportType: 'owl_battle', playerId: 'p1', values: { gameRound: 3, outcome: 'win' } }] }), viewer);
  assert.match(html, /本局信息登记/); assert.match(html, /1 个采集来源已验证/);
  assert.match(html, /aria-label="剩余需要信息"/); assert.match(html, /aria-label="自动登记信息"/);
  assert.match(html, /第 5 回合/); assert.match(html, /第 8 名/); assert.match(html, /已证实自动/); assert.match(html, /人工确认/);
  assert.match(html, /个人出局后，仍会继续接收同局其他来源/);
  assert.equal(formalCompanionMarkup({ ...room(), formalCompanion: null }, viewer), '');
  assert.equal(formalCompanionMarkup(room(), {}), '');
});

test('players without a companion can use the same manual forms as judges and test views', () => {
  const fixture = room({ ownCapture: 'missing', acceptedSources: 0, requirements: [requirement(23)] });
  for (const perspective of [viewer, { playerId: null, isJudge: true }]) {
    const html = formalCompanionMarkup(fixture, perspective);
    assert.match(html, /没有安装伴侣也可/); assert.match(html, /class="formal-completion-form"/);
    assert.match(html, /data-report-type="owl_battle"/); assert.match(html, /data-requirement-key="requirement-23"/);
    assert.match(html, /type="number"[^>]*name="gameRound"/); assert.match(html, /<select[^>]*name="opponentId"/);
    assert.match(html, /formalConfirmed" required/);
  }
  assert.equal(JSON.stringify(fixture).includes('simulated-room'), true);
  assert.doesNotMatch(source, /fetch\(|localStorage|sessionStorage|setInterval|setTimeout|ZooDemo/);
});

test('player/judge tutorials and automatic/test perspectives use identical controls with independent simulated data', () => {
  const original = room({ ownCapture: 'missing', acceptedSources: 0, requirements: [requirement(23)] });
  const expectedPlayer = formalCompanionMarkup(original, viewer);
  const expectedJudge = formalCompanionMarkup(original, { isJudge: true });
  for (const mode of ['player-tutorial', 'judge-tutorial', 'automatic-demo', 'test-perspective']) {
    const simulated = clone(original);
    simulated.demo = { mode, simulated: true, wallet: { balance: 99 } };
    const perspective = mode === 'judge-tutorial' ? { isJudge: true } : viewer;
    assert.equal(formalCompanionMarkup(simulated, perspective), mode === 'judge-tutorial' ? expectedJudge : expectedPlayer);
    assert.equal(simulated.demo.wallet.balance, 99);
  }
  assert.equal(original.demo, undefined);
});

test('private requirements and registrations remain visible only to their owner or judge', () => {
  const privateRequirement = requirement(25, { playerId: 'p2', visibility: 'owner_and_judge', reason: '秘密目标专属信息' });
  const fixture = room({ requirements: [privateRequirement], registrations: [{ title: '秘密已登记', playerId: 'p2', visibility: 'owner_and_judge' }] });
  const publicHtml = formalCompanionMarkup(fixture, viewer);
  assert.doesNotMatch(publicHtml, /秘密目标专属信息|秘密已登记|flamingo_complete/);
  assert.match(formalCompanionMarkup(fixture, { playerId: 'p2' }), /秘密目标专属信息/);
  assert.match(formalCompanionMarkup(fixture, { isJudge: true }), /秘密目标专属信息/);
  const other = formalCompanionMarkup(room({ requirements: [requirement(23, { playerId: 'p2' })] }), viewer);
  assert.doesNotMatch(other, /data-formal-requirement/); assert.doesNotMatch(other, /formal-completion-form/);
});

test('unused optional declarations are not presented as missing information', () => {
  const fixture = room({ requirements: [requirement(28, { kind: 'declaration' })] }); fixture.phase = 'playing';
  const html = formalCompanionMarkup(fixture, viewer);
  assert.doesNotMatch(html, /data-formal-requirement|本人申报/);
  assert.doesNotMatch(html, /formal-completion-form|data-report-type="koi_activation"|name="dice"/);
});

test('rabbit execution uses original acknowledgement and companion snapshots in every shared perspective', () => {
  const execution = FORMAL_ANIMAL_REGISTRATION_FORMS[9].filter(item => ['execution', 'upgrade_exception'].includes(item.reportType))
    .map(item => ({ ...item, fields: item.reportType === 'execution' ? [...item.fields, { name: 'playerId', type: 'player_id', const: 'p1' }]
      : item.fields.map(field => field.name === 'playerId' ? { ...field, const: 'p1' } : field) }));
  const fixture = room({ requirements: [requirement(9, { kind: 'execution', selfOnly: true, ownerPlayerId: 'p2', registrationForms: execution })] });
  const html = formalCompanionMarkup(fixture, viewer);
  assert.match(html, /data-action="open-skill"/); assert.match(html, /原控件确认知晓/);
  assert.match(html, /阵容、手牌和计算明细，交裁判复核，无需上传截图/);
  assert.match(html, /有饰品选择时等待选完/);
  assert.doesNotMatch(html, /上传本人截图|本人截图和手填条件登记/);
  assert.match(html, /type="hidden"[^>]*name="playerId"[^>]*value="p1"/);
  assert.doesNotMatch(html, /<select[^>]*name="playerId"|type="file"|AI已识别|data-report-type="rabbit_declaration"/);
  for (const mode of ['player-tutorial', 'judge-tutorial', 'automatic-demo', 'test-perspective']) {
    const simulated = clone(fixture); simulated.demo = { mode, wallet: { balance: 99 } };
    const perspective = mode === 'judge-tutorial' ? { isJudge: true } : viewer;
    assert.equal(formalCompanionMarkup(simulated, perspective), formalCompanionMarkup(fixture, perspective));
    assert.equal(simulated.demo.wallet.balance, 99);
  }
  for (const perspective of [{ isJudge: true }, { playerId: 'p1', isJudge: true }]) {
    const output = formalCompanionMarkup(fixture, perspective);
    assert.match(output, /等待该选手本人/); assert.doesNotMatch(output, /formal-completion-form/);
  }
});

test('acknowledgement requirements offer only the existing personal skill controls', () => {
  const fixture = room({ requirements: [requirement(10, { kind: 'acknowledgement', selfOnly: true, registrationForms: [] })] });
  const html = formalCompanionMarkup(fixture, viewer);
  assert.match(html, /data-action="open-skill"/); assert.match(html, /本人/);
  assert.doesNotMatch(html, /formal-completion-form/);
  assert.doesNotMatch(formalCompanionMarkup(fixture, { isJudge: true }), /data-action="open-skill"|formal-completion-form/);
});

test('every nondeclaration registration contract renders concrete fields and never asks users for JSON', () => {
  for (const [roleId, forms] of Object.entries(FORMAL_ANIMAL_REGISTRATION_FORMS)) {
    const html = formalCompanionMarkup(room({ requirements: [requirement(Number(roleId))] }), viewer);
    for (const registration of forms) {
      if (registration.actionType === 'request_skill') {
        assert.doesNotMatch(html, new RegExp(`data-report-type="${registration.reportType}"`)); continue;
      }
      assert.match(html, new RegExp(`data-report-type="${registration.reportType}"`));
      for (const field of registration.fields) {
        if (field.type === 'array') assert.match(html, new RegExp(`name="${field.name}\\[0\\]\\.`));
        else if (field.type === 'player_number_map') assert.match(html, new RegExp(`name="${field.name}\\.p1"`));
        else if (field.name === 'rankings') assert.match(html, /name="rankings\[0\]"/);
        else assert.ok(html.includes(`name="${field.name}"`), `${roleId}/${registration.reportType}/${field.name}`);
      }
    }
    assert.doesNotMatch(html, /<textarea|输入 JSON|填写 JSON/);
  }
});

test('generic completion is limited to eligible manual completeness requirements', () => {
  const owl = formalCompanionMarkup(room({ requirements: [requirement(23)] }), viewer);
  assert.match(owl, /data-report-type="owl_complete_battles"/);
  assert.match(owl, /我已用现有控件登记真实事实/);
  for (const roleId of [1, 15, 16, 17, 22, 24, 25]) assert.doesNotMatch(
    formalCompanionMarkup(room({ requirements: [requirement(roleId)] }), viewer), /data-report-type="completion"/);
  assert.doesNotMatch(formalCompanionMarkup(room({ requirements: [requirement(26, { kind: 'execution' })] }), viewer), /data-report-type="completion"/);
  const parsed = parse(form('completion', [{ name: 'complete', type: 'boolean', const: true }]));
  assert.deepEqual(parsed, { requirementKey: 'test-key', reportType: 'completion', values: { complete: true }, complete: true });
});

test('pufferfish and Dog require an explicit whole-game trigger claim', () => {
  const fields = [{ name: 'complete', type: 'boolean', const: true }, { name: 'noTrigger', label: '本局没有触发本技能', type: 'boolean' }];
  for (const roleId of [26, 27]) {
    const html = formalCompanionMarkup(room({ requirements: [requirement(roleId)] }), viewer);
    assert.match(html, /请明确本局是否没有触发本技能/);
    assert.match(html, /<select[^>]*name="noTrigger"[^>]*required/);
    for (const value of [true, false]) assert.deepEqual(parse(form('completion', fields, { noTrigger: input(value) })).values, { complete: true, noTrigger: value });
    assert.throws(() => readFormalCompletion(form('completion', fields)), /没有触发/);
  }
});

test('postgame unused declarations need no nonactivation form or dice request', () => {
  const fixture = room({ requirements: [requirement(28, { kind: 'declaration' })] });
  const html = formalCompanionMarkup(fixture, viewer);
  assert.doesNotMatch(html, /data-report-type="not_used"|本局实际未发动此项可选技能/);
  assert.doesNotMatch(html, /data-report-type="koi_activation"|name="dice"/);
  assert.deepEqual(parse(form('not_used', [{ name: 'complete', type: 'boolean', const: true }])).values, { complete: true });
});

test('playing views keep positive event forms while deferring whole-game completeness to postgame', () => {
  const fixture = room({ requirements: [17, 18, 21, 23, 24, 25, 26, 27].map(roleId => requirement(roleId)) });
  fixture.phase = 'playing';
  const html = formalCompanionMarkup(fixture, viewer);
  for (const reportType of ['completion', 'kill_completeness', 'postgame_kills', 'qualifying_damage', 'owl_complete_battles', 'flamingo_complete_kills']) {
    assert.doesNotMatch(html, new RegExp(`data-report-type="${reportType}"`));
  }
  for (const reportType of ['true_kill', 'owl_battle', 'rooster_armor', 'pufferfish_trigger', 'dog_survival']) {
    assert.match(html, new RegExp(`data-report-type="${reportType}"`));
  }
  assert.match(html, /整局完整性确认在局后开放/);
  for (const phase of ['lobby', 'draw', 'pregame']) {
    fixture.phase = phase;
    assert.doesNotMatch(formalCompanionMarkup(fixture, viewer), /data-report-type="(?:completion|kill_completeness|postgame_kills|qualifying_damage|owl_complete_battles|flamingo_complete_kills)"/);
  }
});

test('refresh after a manual event retains requirements still present in the server projection', () => {
  const pending = requirement(23), fixture = room({ requirements: [pending] });
  const before = formalCompanionMarkup(fixture, viewer);
  fixture.formalCompanion.manualReceipts.push({ reportType: 'owl_battle', playerId: 'p1', values: { gameRound: 3, outcome: 'win' } });
  const refreshed = formalCompanionMarkup(fixture, viewer);
  assert.match(before, /data-formal-requirement="requirement-23"/);
  assert.match(refreshed, /data-formal-requirement="requirement-23"/);
  assert.match(refreshed, /data-report-type="owl_battle"/);
  assert.match(refreshed, /<strong>1<\/strong> 项待补/);
});

test('specific missing facts expose only their corresponding contract', () => {
  for (const [roleId, kind, allowed, forbidden] of [[24, 'manual_evidence', 'rooster_armor', 'postgame_kills'],
    [13, 'manual_evidence', 'viper_target', 'viper_declaration'], [22, 'manual_battle', 'peacock_battle', 'peacock_declaration']]) {
    const html = formalCompanionMarkup(room({ requirements: [requirement(roleId, { kind })] }), viewer);
    assert.match(html, new RegExp(`data-report-type="${allowed}"`));
    assert.doesNotMatch(html, new RegExp(`data-report-type="${forbidden}"`));
  }
});

test('conflict review offers each real participant their own vote without exposing private evidence', () => {
  const fixture = room({ reviewRequired: true, issues: [{ key: 'private-issue-1', reason: '秘密目标玩家#1234',
    proposal: { private: 'private-payload-needle' }, confirmedPlayerIds: ['p2'], neededPlayerIds: ['p1', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'] }] });
  const html = formalCompanionMarkup(fixture, viewer);
  assert.match(html, /class="formal-conflict-form" data-issue="private-issue-1"/);
  assert.match(html, /同意按当前真实登记处理/); assert.match(html, /name="confirmed" required/);
  assert.match(html, /name="note" maxlength="300"/); assert.match(html, /已核对 1 \/ 8/);
  assert.doesNotMatch(html, /秘密目标玩家|private-payload-needle|private-issue-1[^"<]/);
  for (const perspective of [{ isJudge: true }, { playerId: 'foreign' }, { playerId: 'p1', isJudge: true }]) {
    const output = formalCompanionMarkup(fixture, perspective);
    assert.match(output, /采集证据与当前登记存在差异/); assert.doesNotMatch(output, /formal-conflict-form/);
  }
  const done = formalCompanionMarkup(fixture, { playerId: 'p2' });
  assert.match(done, /你已确认按当前真实登记处理/); assert.doesNotMatch(done, /formal-conflict-form/);
});

test('changed conflict vote projections restore the individual vote form in every shared perspective', () => {
  const fixture = room({ issues: [{ key: 'issue', confirmedPlayerIds: ['p1'], neededPlayerIds: ['p2'] }] });
  assert.doesNotMatch(formalCompanionMarkup(fixture, viewer), /formal-conflict-form/);
  fixture.formalCompanion.issues[0] = { key: 'issue', confirmedPlayerIds: [], neededPlayerIds: players.map(p => p.id) };
  const expected = formalCompanionMarkup(fixture, viewer);
  assert.match(expected, /formal-conflict-form/);
  for (const mode of ['player-tutorial', 'automatic-demo', 'test-perspective']) {
    const isolated = clone(fixture); isolated.demo = { mode, coins: 99 };
    assert.equal(formalCompanionMarkup(isolated, viewer), expected); assert.equal(isolated.demo.coins, 99);
  }
  assert.doesNotMatch(formalCompanionMarkup(fixture, { isJudge: true }), /formal-conflict-form/);
});

test('automatic pregame preparation confirms only the current participant and follows server readiness changes', () => {
  const fixture = room({ pregameReady: { confirmedPlayerIds: ['p2'], neededPlayerIds: ['p1', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'], declinablePlayerIds: ['p1'] } });
  fixture.phase = 'pregame'; fixture.settings = { automaticReferee: true };
  const html = formalCompanionMarkup(fixture, viewer);
  assert.match(html, /class="formal-pregame-form"/); assert.match(html, /name="confirmed" required/);
  assert.match(html, /已发动的赛前技能自动登记完成/);
  assert.match(html, /被动、局中和局后技能无需确认不发动/); assert.match(html, /确认不发动/);
  assert.match(html, /准备完成 1 \/ 8/);
  assert.doesNotMatch(formalCompanionMarkup(fixture, { isJudge: true }), /formal-pregame-form/);
  assert.doesNotMatch(formalCompanionMarkup(fixture, { playerId: 'foreign' }), /formal-pregame-form/);
  fixture.formalCompanion.pregameReady.confirmedPlayerIds.push('p1'); fixture.formalCompanion.pregameReady.neededPlayerIds.shift();
  assert.match(formalCompanionMarkup(fixture, viewer), /你已确认本局不发动赛前技能/);
  assert.doesNotMatch(formalCompanionMarkup(fixture, viewer), /formal-pregame-form/);
  fixture.formalCompanion.pregameReady = { confirmedPlayerIds: [], neededPlayerIds: players.map(p => p.id), declinablePlayerIds: ['p1'] };
  assert.match(formalCompanionMarkup(fixture, viewer), /formal-pregame-form/);
  for (const mode of ['player-tutorial', 'automatic-demo', 'test-perspective']) {
    const isolated = clone(fixture); isolated.demo = { mode, coins: 99 };
    assert.equal(formalCompanionMarkup(isolated, viewer), formalCompanionMarkup(fixture, viewer)); assert.equal(isolated.demo.coins, 99);
  }
  fixture.phase = 'playing'; assert.doesNotMatch(formalCompanionMarkup(fixture, viewer), /formal-pregame-form/);
  fixture.phase = 'pregame'; fixture.settings.automaticReferee = false;
  assert.doesNotMatch(formalCompanionMarkup(fixture, viewer), /formal-pregame-form/);
});

test('form reading produces strict numeric, enum and boolean values with no transport-only fields', () => {
  const registration = FORMAL_ANIMAL_REGISTRATION_FORMS[23].find(form => form.reportType === 'owl_battle');
  const parsed = parse(form('owl_battle', registration.fields, { gameRound: input('7'), opponentId: input('p2'), outcome: input('win') }));
  assert.deepEqual(parsed, { requirementKey: 'test-key', reportType: 'owl_battle', values: { gameRound: 7, opponentId: 'p2', outcome: 'win' }, complete: true });
  const booleanFields = [{ name: 'zeroKills', type: 'boolean' }, { name: 'used', type: 'integer', min: 0 }];
  assert.deepEqual(parse(form('facts', booleanFields, { zeroKills: input('false'), used: input('0') })).values, { zeroKills: false, used: 0 });
  const delta = [{ name: 'delta', type: 'enum', values: [-1, 0, 1] }];
  assert.equal(parse(form('delta', delta, { delta: input('-1') })).values.delta, -1);
});

test('legacy rabbit exception preserves the participant and validates explicit numeric conditions', () => {
  const registration = FORMAL_ANIMAL_REGISTRATION_FORMS[9].find(item => item.reportType === 'upgrade_exception');
  const fields = registration.fields.map(field => field.name === 'playerId' ? { ...field, const: 'p1' }
    : field.name === 'gameRound' ? { ...field, const: 3 } : field);
  const values = { playerId: input('p1'), gameRound: input('3'), cannotUpgrade: checked(), availableCoins: input('0'), upgradeCost: input('1') };
  assert.deepEqual(parse(form('upgrade_exception', fields, values)).values,
    { playerId: 'p1', gameRound: 3, cannotUpgrade: true, availableCoins: 0, upgradeCost: 1 });
  for (const patch of [{ playerId: input('p2') }, { gameRound: input('4') }, { availableCoins: input('1001') },
    { upgradeCost: input('0') }, { upgradeCost: input('1001') }, { availableCoins: input('1') }]) {
    assert.throws(() => readFormalCompletion(form('upgrade_exception', fields, { ...values, ...patch })), /选手|真实游戏回合|金币|费用/);
  }
});

test('lion timing form confirms the actual last elimination and shares its controls across all five views', () => {
  const registration = FORMAL_ANIMAL_REGISTRATION_FORMS[1].find(item => item.reportType === 'lion_target');
  assert.deepEqual(parse(form('lion_target', registration.fields, { gameRound: input('11'), targetId: input('p2') })).values,
    { gameRound: 11, targetId: 'p2' });
  assert.throws(() => readFormalCompletion(form('lion_target', registration.fields, { gameRound: input('11') })), /请填写有效的目标选手/);
  assert.doesNotMatch(JSON.stringify(registration), /noElimination/);
  const views = [null, 'automatic', 'test', 'player', 'judge'];
  const controls = views.map(mode => {
    const fixture = room({ requirements: [requirement(1)] });
    if (mode) fixture.demo = { mode };
    const html = formalCompanionMarkup(fixture, mode === 'judge' ? { isJudge: true } : viewer);
    assert.match(html, /生效回合最后一个真实出局者/);
    const lionForm = html.match(/data-report-type="lion_target"[\s\S]*?<\/form>/)[0];
    assert.match(lionForm, /没有真实出局记录时保留待核对/);
    assert.doesNotMatch(lionForm, /noElimination|末位存活|开战.*投降/);
    // The viewer ID in the schema differs for a judge; the controls remain shared.
    return lionForm.slice(lionForm.indexOf('>') + 1);
  });
  for (const control of controls.slice(1)) assert.equal(control, controls[0]);
});

test('Dog survival requires actual no-Ice-Block and returns a strict false flag', () => {
  const registration = FORMAL_ANIMAL_REGISTRATION_FORMS[27][0];
  const html = formalCompanionMarkup(room({ requirements: [requirement(27)] }), viewer);
  assert.match(html, /确认当时没有寒冰屏障/);
  const survival = form('dog_survival', registration.fields, { gameRound: input('6'), opponentId: input('p2'),
    killable: checked(), hasIceBlock: checked('false'), survived: checked() });
  assert.deepEqual(parse(survival).values, { gameRound: 6, opponentId: 'p2', killable: true, hasIceBlock: false, survived: true });
  survival.elements.hasIceBlock.checked = false;
  assert.throws(() => readFormalCompletion(survival), /请填写有效/);
});

test('array rows preserve numeric structures, omit empty rows and require complete partially filled rows', () => {
  const registration = FORMAL_ANIMAL_REGISTRATION_FORMS[17].find(form => form.reportType === 'kill_completeness');
  const value = form('kill_completeness', registration.fields, {
    'kills[0].killerId': input('p1'), 'kills[0].victimId': input('p2'), 'kills[0].gameRound': input('4'),
    'kills[0].lethal': checked(), 'kills[0].damage': input('12'),
  });
  assert.deepEqual(parse(value).values, { complete: true, kills: [{ killerId: 'p1', victimId: 'p2', gameRound: 4, lethal: true, damage: 12 }] });
  value.elements['kills[1].killerId'] = input('p1');
  assert.throws(() => readFormalCompletion(value), /实际被击杀者/);
});

test('all-player numeric maps preserve zeros and require every roster entry', () => {
  const registration = FORMAL_ANIMAL_REGISTRATION_FORMS[16].find(form => form.reportType === 'initial_armor');
  const values = Object.fromEntries(players.map((player, i) => [`initialArmorByPlayer.${player.id}`, input(i)]));
  const value = form('initial_armor', registration.fields, values);
  assert.deepEqual(parse(value).values.initialArmorByPlayer, Object.fromEntries(players.map((player, i) => [player.id, i])));
  delete value.elements['initialArmorByPlayer.p8'];
  assert.throws(() => readFormalCompletion(value), /初始护甲/);
});

test('checkbox player sets enforce exact counts, uniqueness and self exclusion', () => {
  const fields = [{ name: 'targetIds', type: 'player_id_array', minItems: 3, maxItems: 3, unique: true, excludeSelf: true }];
  const value = form('targets', fields, { targetIds: [checked('p2'), checked('p3'), checked('p4'), checked('p5', false)] });
  assert.deepEqual(parse(value).values.targetIds, ['p2', 'p3', 'p4']);
  value.elements.targetIds[2].value = 'p1'; assert.throws(() => readFormalCompletion(value), /目标选手/);
  value.elements.targetIds[2].value = 'p2'; assert.throws(() => readFormalCompletion(value), /目标选手/);
});

test('ordered rankings use eight distinct dropdowns rather than an unordered checkbox set', () => {
  const registration = FORMAL_ANIMAL_REGISTRATION_FORMS[26].find(form => form.reportType === 'pufferfish_order');
  const values = Object.fromEntries(players.map((player, i) => [`rankings[${i}]`, input(player.id)])); values.gameRound = input('8');
  const value = form('pufferfish_order', registration.fields, values);
  assert.deepEqual(parse(value).values.rankings, players.map(player => player.id));
  value.elements['rankings[7]'].value = 'p1'; assert.throws(() => readFormalCompletion(value), /真实最终名次/);
});

test('invalid numbers, missing confirmation and mismatched health relationships are rejected', () => {
  const registration = FORMAL_ANIMAL_REGISTRATION_FORMS[24].find(form => form.reportType === 'rooster_courage');
  const values = { gameRound: input('6'), opponentId: input('p2'), selfHealth: input('10'), opponentHealth: input('20'), damage: input('12') };
  assert.equal(parse(form('rooster_courage', registration.fields, values)).values.damage, 12);
  for (const raw of ['NaN', 'Infinity', '7junk', '1e2', '0', '1.5']) {
    const value = form('rooster_courage', registration.fields, { ...values, gameRound: input(raw) });
    assert.throws(() => readFormalCompletion(value), /真实游戏回合/);
  }
  assert.throws(() => readFormalCompletion(form('rooster_courage', registration.fields, { ...values, opponentHealth: input('9') })), /对手开战生命/);
  const noConfirm = form('rooster_courage', registration.fields, values); noConfirm.elements.formalConfirmed.checked = false;
  assert.throws(() => readFormalCompletion(noConfirm), /勾选补录完整确认/);
});

test('postgame review forms are scoped to the current eligible player and retain confirmation state', () => {
  const fixture = room({ review: { neededPlayerIds: ['p1', 'p2'], confirmedPlayerIds: [] } }); fixture.phase = 'postgame';
  const html = formalCompanionMarkup(fixture, viewer);
  assert.match(html, /class="formal-review-form"/); assert.match(html, /name="confirmed" required/);
  assert.match(html, /确认本局记录/);
  assert.doesNotMatch(formalCompanionMarkup(fixture, { playerId: 'p3' }), /formal-review-form/);
  fixture.formalCompanion.review.confirmedPlayerIds = ['p1'];
  assert.match(formalCompanionMarkup(fixture, viewer), /你已确认本局记录/);
  assert.doesNotMatch(formalCompanionMarkup(fixture, viewer), /formal-review-form/);
  fixture.phase = 'playing'; assert.doesNotMatch(formalCompanionMarkup(fixture, viewer), /局后记录核对/);
});

test('untrusted labels are escaped and private evidence is never rendered by generic object serialization', () => {
  const fixture = room({ requirements: [requirement(23, { reason: '<img src=x onerror=attack()>', animal: '<script>attack()</script>' })],
    registrations: [{ playerId: 'p1', title: '<b>unsafe</b>', _journal: [{ secret: 'private-log-needle' }] }], _journal: [{ secret: 'private-log-needle' }] });
  const html = formalCompanionMarkup(fixture, viewer);
  assert.match(html, /&lt;img/); assert.match(html, /&lt;script&gt;/); assert.match(html, /&lt;b&gt;/);
  assert.doesNotMatch(html, /<img|<script>|private-log-needle|_journal/);
});

test('warm shared controls retain narrow screen, dark theme, keyboard focus and reduced-motion support', () => {
  assert.match(styles, /--formal-surface:#f8f6f2/);
  assert.match(styles, /html\[data-theme="dark"\]/); assert.match(styles, /@media\(max-width:640px\)/);
  assert.match(styles, /grid-template-columns:minmax\(0,1fr\)/); assert.match(styles, /:focus-visible/);
  assert.match(styles, /prefers-reduced-motion:reduce/);
  assert.doesNotMatch(source, /Math\.random|randomUUID|Date\.now|location\.href|document\.cookie/);
});

const rosterFaces = {
  HERO_A: { cardId: 'HERO_A', imageId: 'HERO_A_ART', name: '沃金', text: '' },
  HERO_B: { cardId: 'HERO_B', imageId: 'HERO_B_ART', name: '新英雄', text: '' },
  POWER_A: { cardId: 'POWER_A', imageId: 'POWER_A_ART', name: '灵魂互换', text: '选择两个随从。<br>交换其属性值。' },
  POWER_B: { cardId: 'POWER_B', imageId: 'POWER_B_ART', name: '打磨利刃', text: '<b>新技能</b>：强化随从。' },
  LESSER_A: { cardId: 'LESSER_A', imageId: 'LESSER_A_ART', name: '冰箱磁贴', text: '小饰品说明' },
  LESSER_B: { cardId: 'LESSER_B', imageId: 'LESSER_B_ART', name: '新小饰品', text: '新小饰品说明' },
  GREATER_A: { cardId: 'GREATER_A', imageId: 'GREATER_A_ART', name: '大饰品示例', text: '大饰品说明' },
};
function rosterRuntime(extraFaces = {}) {
  const faces = { ...rosterFaces, ...extraFaces };
  const dbIds = { 101: 'POWER_A', 102: 'POWER_B', 201: 'LESSER_A', 202: 'LESSER_B', 301: 'GREATER_A' };
  const runtime = { ZOO_ROLES: animalRoles, ZooCardVisuals: {
    cardFace: id => faces[id] ?? null,
    cardByDbfId: id => faces[dbIds[id]] ?? null,
  } };
  runInNewContext(source, runtime);
  return runtime.ZooFormalCompanion;
}
function rosterFixture() {
  const placement = [4, 1, 8, 2, 3, 7, 6, 5];
  const fixture = room({ rosterStatus: { gameRound: 6, players: players.map((player, index) => ({ playerId: player.id,
    gameRank: placement[index], eliminated: index === 2, health: index === 2 ? 0 : 30 - index,
    armor: index, tavernTier: 4, heroCardId: 'HERO_A', heroPowerDbId: 101,
    lesserTrinketDbId: 201, greaterTrinketDbId: 301 })).reverse() } });
  fixture.phase = 'playing'; fixture.players.reverse();
  return fixture;
}
const rosterRows = html => [...html.matchAll(/<li class="(formal-roster-player[^"]*)" data-player="([^"]+)">([\s\S]*?)<\/li>/g)]
  .map(([, className, id, body]) => ({ className, id, body }));
const rosterRow = (html, id) => rosterRows(html).find(row => row.id === id);

test('live roster renders all eight players by actual game rank with observed life, armor, tavern and shared catalog cards', () => {
  const runtime = rosterRuntime(), fixture = rosterFixture();
  const html = runtime.rosterStatusMarkup(fixture, viewer), rows = rosterRows(html);
  assert.deepEqual(rows.map(row => row.id), ['p2', 'p4', 'p5', 'p1', 'p8', 'p7', 'p6', 'p3']);
  assert.equal(rows.length, 8);
  rows.forEach((row, index) => assert.match(row.body, new RegExp(`aria-label="游戏第 ${index + 1} 名"`)));
  assert.match(html, /对局实时信息/); assert.match(html, /第 6 回合/);
  const own = rosterRow(html, 'p1');
  assert.match(own.className, /is-self/); assert.match(own.body, /本人/);
  assert.match(own.body, /is-health"><dt>生命<\/dt><dd>30<\/dd>/);
  assert.doesNotMatch(own.body, /is-armor/, 'zero armor is not shown, as in the game');
  assert.match(own.body, /<img class="formal-roster-tier" src="\/assets\/battlegrounds\/native-tier-4\.png" alt="酒馆 4 级"/);
  assert.match(own.body, /沃金/); assert.match(own.body, /灵魂互换/);
  assert.match(own.body, /冰箱磁贴/); assert.match(own.body, /大饰品示例/);
  assert.match(own.body, /https:\/\/art\.hearthstonejson\.com\/v1\/256x\/HERO_A_ART\.jpg/);
  assert.match(own.body, /<article class="formal-roster-equipment is-power"/);
  assert.match(own.body, /aria-label="英雄技能：灵魂互换"/);
  assert.doesNotMatch(own.body, /<details|<summary/);
  assert.match(own.body, /选择两个随从。\n交换其属性值。/);
  assert.doesNotMatch(runtime.formalCompanionMarkup(fixture, viewer), /formal-roster/, 'registration does not duplicate the upper live roster');
});

test('live roster refresh replaces hero, current power and trinkets and an explicit zero removes stale metadata', () => {
  const runtime = rosterRuntime(), fixture = rosterFixture();
  const current = fixture.formalCompanion.rosterStatus.players.find(player => player.playerId === 'p1');
  assert.match(rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body, /沃金[\s\S]*灵魂互换[\s\S]*冰箱磁贴/);
  Object.assign(current, { heroCardId: 'HERO_B', heroPowerDbId: 102, lesserTrinketDbId: 202, health: 18, armor: 7, tavernTier: 5 });
  let refreshed = rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body;
  assert.match(refreshed, /新英雄[\s\S]*打磨利刃[\s\S]*新小饰品/);
  assert.doesNotMatch(refreshed, /沃金|灵魂互换|冰箱磁贴|HERO_A_ART|POWER_A_ART|LESSER_A_ART/);
  assert.match(refreshed, /is-health"><dt>生命<\/dt><dd>18<\/dd>/);
  assert.match(refreshed, /is-armor"><dt>护甲<\/dt><dd>7<\/dd>/);
  assert.match(refreshed, /<img class="formal-roster-tier" src="\/assets\/battlegrounds\/native-tier-5\.png" alt="酒馆 5 级"/);
  Object.assign(current, { heroPowerDbId: 0, heroPowerCardId: 'POWER_A', heroPowerName: '旧技能不应残留',
    lesserTrinketDbId: 0, lesserTrinketCardId: 'LESSER_A', lesserTrinketName: '旧小饰品不应残留',
    greaterTrinketDbId: 0, greaterTrinketCardId: 'GREATER_A', greaterTrinketName: '旧大饰品不应残留' });
  refreshed = rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body;
  assert.match(refreshed, /新英雄/);
  assert.doesNotMatch(refreshed, /is-power|is-lesser|is-greater|旧技能|旧小饰品|旧大饰品|灵魂互换|冰箱磁贴|大饰品示例/);
});

test('live roster supports simultaneous powers, replacement, removal and legacy capture fallback', () => {
  const runtime = rosterRuntime(), fixture = rosterFixture();
  const current = fixture.formalCompanion.rosterStatus.players.find(player => player.playerId === 'p1');
  current.heroPowers = [{ dbId: 101, cardId: 'POWER_A' }, { dbId: 102, cardId: 'POWER_B' }, { cardId: 'POWER_A' }];
  const render = () => rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body;
  let html = render();
  assert.equal((html.match(/class="formal-roster-equipment is-power"/g) || []).length, 2);
  assert.match(html, /英雄技能 1：灵魂互换[\s\S]*英雄技能 2：打磨利刃/);
  current.heroPowers = [{ dbId: 102, cardId: 'POWER_B' }];
  html = render();
  assert.match(html, /英雄技能：打磨利刃/);
  assert.doesNotMatch(html, /灵魂互换|POWER_A_ART/);
  current.heroPowers = [];
  assert.doesNotMatch(render(), /is-power|灵魂互换|打磨利刃/);
  current.heroPowers = null;
  assert.match(render(), /英雄技能：灵魂互换/);
  delete current.heroPowers;
  assert.match(render(), /英雄技能：灵魂互换/);
  current.heroPowers = [{ dbId: 9999, cardId: 'POWER_B' }, { cardId: "bad');attack();//" }];
  assert.match(render(), /POWER_B_ART\.jpg/);
  assert.doesNotMatch(render(), /attack|9999/);
});

test('multiple powers use the production component across all four perspectives without mutating assets', () => {
  const runtime = rosterRuntime(), fixture = rosterFixture();
  fixture.phase = 'postgame';
  fixture.formalCompanion.rosterStatus.players[0].heroPowers = [{ dbId: 101 }, { dbId: 102 }];
  const before = clone(fixture);
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const perspective = ['judge', 'auto'].includes(mode) ? { isJudge: true } : viewer;
    const demo = clone(fixture); demo.demo = { mode, refreshCoins: 123 };
    assert.equal(runtime.rosterStatusMarkup(demo, perspective), runtime.rosterStatusMarkup(fixture, perspective));
    assert.equal(demo.demo.refreshCoins, 123);
  }
  assert.deepEqual(fixture, before);
});

test('live roster greys only server-confirmed eliminated rows and preserves a living winner and zero-health observation', () => {
  const runtime = rosterRuntime(), fixture = rosterFixture();
  fixture.formalCompanion.rosterStatus.players.find(player => player.playerId === 'p2').health = 0;
  const html = runtime.rosterStatusMarkup(fixture, viewer);
  assert.match(rosterRow(html, 'p3').className, /is-eliminated/);
  assert.match(rosterRow(html, 'p3').body, /已淘汰/);
  assert.doesNotMatch(rosterRow(html, 'p2').className, /is-eliminated/);
  assert.doesNotMatch(rosterRow(html, 'p2').body, /已淘汰/);
  const rosterStyles = readFileSync(new URL('../../dist/css/live-roster.css', import.meta.url), 'utf8');
  assert.match(rosterStyles, /\.formal-roster-player\.is-eliminated \{[^}]*color:var\(--live-muted\)/);
  assert.match(rosterStyles, /\.formal-roster-player\.is-eliminated :is\([^)]*\.formal-roster-portrait[^)]*\) \{[^}]*filter:grayscale\(1\)/);
});

test('a registered elimination greys and sinks its row at once, before the companion reports it', () => {
  const runtime = rosterRuntime(), fixture = rosterFixture();
  // p7 is still alive in the companion data (game rank 6) when the judge registers it 7th.
  fixture.current = { ...fixture.current, rankings: Array(8).fill(null) }; fixture.current.rankings[6] = 'p7';
  const html = runtime.rosterStatusMarkup(fixture, { isJudge: true }), rows = rosterRows(html);
  assert.deepEqual(rows.map(row => row.id), ['p2', 'p4', 'p5', 'p1', 'p8', 'p6', 'p7', 'p3']);
  assert.match(rosterRow(html, 'p7').className, /is-eliminated/);
  assert.match(rosterRow(html, 'p7').body, /已淘汰/);
  assert.match(rosterRow(html, 'p7').body, /aria-label="游戏第 7 名"/);
  assert.match(rosterRow(html, 'p7').body, /调整出局记录/);
  assert.doesNotMatch(rosterRow(html, 'p6').className, /is-eliminated/);
  fixture.phase = 'pregame';
  assert.doesNotMatch(runtime.rosterStatusMarkup(fixture, { isJudge: true }), /is-eliminated/, 'only a started game reads the registered order');
});

test('live roster shows only observed fields and never invents ranks, equipment or unbound players', () => {
  const runtime = rosterRuntime(), fixture = room({ rosterStatus: { players: players.map(player => ({ playerId: player.id, gameRank: null, eliminated: false })) } });
  fixture.phase = 'playing';
  // Before any fact of this game arrives the rows read as the room member list.
  assert.equal(rosterRows(runtime.rosterStatusMarkup(fixture, viewer)).length, 8);
  assert.match(runtime.rosterStatusMarkup(fixture, viewer), /房间成员/); assert.ok(runtime.rosterStatusMarkup(fixture, viewer).includes('8/8 人'));
  assert.match(runtime.rosterStatusMarkup(fixture, viewer), /伴侣在线 · 等待进入酒馆对局/);
  assert.match(runtime.rosterStatusMarkup(fixture, viewer), /class="panel formal-roster is-members"/);
  fixture.formalCompanion.gameUuid = 'observed-game';
  assert.match(runtime.rosterStatusMarkup(fixture, viewer), /对局实时信息/);
  assert.match(runtime.rosterStatusMarkup(fixture, viewer), /伴侣已接入，等待本局候选与实时信息/);
  fixture.formalCompanion.rosterStatus.players = [
    { playerId: 'p1', gameRank: null, eliminated: false, health: 0, armor: 0, tavernTier: null },
    { playerId: 'p2', gameRank: null, eliminated: false, heroPowerDbId: null, lesserTrinketDbId: 0, greaterTrinketDbId: null },
    { playerId: 'p3', gameRank: 3, eliminated: false, health: '22', armor: NaN, tavernTier: 8 },
    { playerId: 'foreign-player', gameRank: 1, health: 30, heroName: '不属于本房间' },
    { playerId: 'p1', gameRank: 1, heroName: '重复记录不应覆盖' },
  ];
  const html = runtime.rosterStatusMarkup(fixture, viewer);
  assert.deepEqual(rosterRows(html).map(row => row.id), ['p1', 'p3', 'p2', 'p4', 'p5', 'p6', 'p7', 'p8']);
  assert.match(rosterRow(html, 'p1').body, /formal-roster-rank" aria-hidden="true"><\/div>/);
  assert.match(rosterRow(html, 'p1').body, /is-health"><dt>生命<\/dt><dd>0<\/dd>/);
  assert.doesNotMatch(rosterRow(html, 'p3').body, /formal-roster-stat is-health|formal-roster-stat is-armor|formal-roster-tier/);
  assert.doesNotMatch(html, /尚未识别|未选择|不属于本房间|重复记录不应覆盖|undefined|null|NaN/);
  assert.equal(runtime.rosterStatusMarkup(fixture, {}), '');
  fixture.formalCompanion.enabled = false;
  assert.equal(runtime.rosterStatusMarkup(fixture, viewer), '');
});

test('live roster escapes all dynamic names and card descriptions and rejects unsafe artwork identifiers', () => {
  const runtime = rosterRuntime({
    BAD_HERO: { cardId: 'BAD_HERO', imageId: "unsafe');attack();//", name: '<img src=x onerror=attack()>', text: '' },
    BAD_POWER: { cardId: 'BAD_POWER', imageId: 'BAD_POWER_ART', name: '技能 " onclick="attack()', text: '<script>attack()</script><br>[x]A & B "quoted"' },
  });
  const fixture = room({ rosterStatus: { players: [{ playerId: 'p1', gameRank: 1, heroCardId: 'BAD_HERO', heroPowerCardId: 'BAD_POWER',
    lesserTrinketName: "<svg onload=attack()>'", lesserTrinketCardId: "x');attack();//" }] } });
  fixture.players[0].name = '<svg onload=attack()>';
  const html = runtime.rosterStatusMarkup(fixture, viewer);
  assert.match(html, /&lt;svg onload=attack\(\)&gt;/);
  assert.match(html, /&lt;img src=x onerror=attack\(\)&gt;/);
  assert.match(html, /技能 &quot; onclick=&quot;attack\(\)/);
  assert.match(html, /A &amp; B &quot;quoted&quot;/);
  assert.doesNotMatch(html, /<svg|<img|<script|unsafe'|x'\)|\[x\]/);
  assert.doesNotMatch(rosterRow(html, 'p1').body, /formal-roster-portrait/);
  assert.match(html, /https:\/\/art\.hearthstonejson\.com\/v1\/256x\/BAD_POWER_ART\.jpg/);
});

test('the eight-player roster uses identical production markup in all four isolated demo perspectives', () => {
  const runtime = rosterRuntime(), original = rosterFixture();
  const before = clone(original);
  for (const mode of ['player-tutorial', 'judge-tutorial', 'automatic-demo', 'test-perspective']) {
    const fixture = clone(original), isJudge = ['judge-tutorial', 'automatic-demo'].includes(mode);
    const perspective = isJudge ? { isJudge: true } : viewer;
    fixture.demo = { mode, simulated: true, wallet: { balance: 99 }, refreshCoins: 99 };
    fixture.formalCompanion.simulated = true;
    const dataBefore = clone(fixture), expected = runtime.rosterStatusMarkup(original, perspective);
    assert.equal(runtime.rosterStatusMarkup(fixture, perspective), expected, mode);
    assert.doesNotMatch(runtime.formalCompanionMarkup(fixture, perspective), /formal-roster/, mode);
    assert.equal(rosterRows(expected).length, 8, mode);
    assert.deepEqual(fixture, dataBefore, 'rendering never changes the independent simulation or its assets');
  }
  assert.deepEqual(original, before);
});

test('the official room loads the shared card catalog before the formal roster and tournament renderer', () => {
  const html = readFileSync(new URL('../../dist/tournament.html', import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)].map(match => match[1]);
  const catalog = scripts.indexOf('js/battlegrounds-card-visuals.js');
  const companion = scripts.indexOf('js/formal-companion.js'), tournament = scripts.indexOf('js/tournament/main.js');
  assert.ok(catalog >= 0 && companion > catalog && tournament > companion);
  assert.ok(scripts.indexOf('js/roster-effects-motion.js') > companion && scripts.indexOf('js/roster-effects-motion.js') < tournament);
  assert.equal(scripts.filter(path => path === 'js/battlegrounds-card-visuals.js').length, 1);
});

test('public dark gift terms show full catalog effects, minion count, observation round and unknown state for each player', () => {
  const runtime = rosterRuntime({ GIFT_A: { cardId: 'GIFT_A', name: '鹰身人之爪', text: '<b>圣盾</b>。<br>风怒。' } });
  const fixture = rosterFixture(), me = fixture.formalCompanion.rosterStatus.players.find(p => p.playerId === 'p1');
  me.darkGifts = [{ cardId: 'GIFT_A', count: 2 }]; me.darkGiftsUnknown = true; me.darkGiftsRound = 5;
  const before = clone(fixture);
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const demo = clone(fixture); demo.demo = { mode, refreshCoins: 99 };
    const html = runtime.rosterStatusMarkup(demo, ['judge', 'auto'].includes(mode) ? { isJudge: true } : viewer);
    const row = rosterRow(html, 'p1');
    assert.match(row.body, /场上黑暗之赐词条/); assert.match(row.body, /鹰身人之爪/);
    assert.match(row.body, /圣盾。\n风怒。/); assert.match(row.body, /×2/);
    assert.match(row.body, /第 5 回合观测/); assert.match(row.body, /部分词条待识别/);
    assert.doesNotMatch(rosterRow(html, 'p2').body, /鹰身人之爪/);
    assert.equal(demo.demo.refreshCoins, 99);
  }
  assert.deepEqual(fixture, before);
  me.darkGifts = []; me.darkGiftsUnknown = false;
  assert.doesNotMatch(rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body, /formal-roster-gifts|鹰身人之爪/);
});

test('unknown and malformed gift terms never invent a known effect or unsafe markup', () => {
  const runtime = rosterRuntime(), fixture = rosterFixture(), me = fixture.formalCompanion.rosterStatus.players.find(p => p.playerId === 'p1');
  me.darkGifts = [{ cardId: '<img onerror=attack()>', count: 1 }, { cardId: 'GIFT_A', count: -1 }];
  assert.doesNotMatch(rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body, /formal-roster-gifts|attack/);
  me.darkGifts = [{ cardId: 'UNKNOWN_GIFT', count: 1 }];
  assert.match(rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body, /UNKNOWN_GIFT[\s\S]*赐福效果说明尚未识别/);
  me.darkGifts = []; me.darkGiftsUnknown = true;
  assert.match(rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body, /已观测到黑暗之赐，部分词条待识别/);
});

const tournamentSource = readTournamentSource();
function tournamentDefinition(name) {
  const start = tournamentSource.indexOf(`function ${name}(`);
  const rest = tournamentSource.slice(start + 1), next = rest.search(/\n(?:async )?function \w+\(/);
  assert.ok(start >= 0);
  return next < 0 ? tournamentSource.slice(start) : tournamentSource.slice(start, start + next + 1);
}
function upperRoster(fixture, perspective = viewer) {
  const runtime = { room: fixture, eliminationRecording: null, myPlayer: () => fixture.players.find(p => p.id === perspective.playerId),
    isJudge: () => !!perspective.isJudge, lineupMarkup: () => '<div class="playing-lineup">独立动物身份</div>' };
  runInNewContext(source + '\n' + tournamentDefinition('matchLineupMarkup'), runtime);
  return runtime.matchLineupMarkup();
}

test('the shared live roster keeps room seats visible across companion connection states', () => {
  const fixture = rosterFixture();
  for (const perspective of [viewer, { isJudge: true }]) {
    const online = upperRoster(fixture, perspective);
    assert.match(online, /对局实时信息/);
    assert.doesNotMatch(online, /本局动物身份|playing-lineup/);
    assert.equal((online.match(/id="formal-roster-heading"/g) || []).length, 1);
    for (const connections of [[], [{ playerId: 'p1', connected: false, verified: true }],
      [{ playerId: 'p1', connected: true, verified: false }], [{ playerId: 'foreign', connected: true, verified: true }]]) {
      fixture.formalCompanion.connections = connections;
      const offline = upperRoster(fixture, perspective);
      assert.match(offline, /对局实时信息/);
      assert.equal(rosterRows(offline).length, 8);
    }
    fixture.formalCompanion.connections = [{ playerId: 'p1', connected: true, verified: true }];
  }
  fixture.players.find(p => p.id === 'p1').membership = 'left';
  assert.equal(rosterRows(upperRoster(fixture)).length, 7);
  assert.equal(rosterRow(upperRoster(fixture), 'p1'), undefined);
});

test('online waiting state and reconnects replace stale identities without inventing game information', () => {
  const fixture = rosterFixture(); fixture.formalCompanion.rosterStatus = null;
  assert.match(upperRoster(fixture), /伴侣在线 · 等待进入酒馆对局/);
  assert.equal(rosterRows(upperRoster(fixture)).length, 8);
  assert.doesNotMatch(upperRoster(fixture), /本局动物身份|第 6 回合/);
  fixture.formalCompanion.connections[0].connected = false;
  assert.match(upperRoster(fixture), /伴侣已断开/);
  assert.equal(rosterRows(upperRoster(fixture)).length, 8);
  fixture.formalCompanion.connections[0].connected = true;
  assert.match(upperRoster(fixture), /等待进入酒馆对局/);
  fixture.phase = 'pregame';
  assert.match(upperRoster(fixture), /本局动物身份/, 'animal skills remain accessible for pregame preparation');
  assert.equal(rosterRows(upperRoster(fixture)).length, 8);
});

test('all initial room seats own a right-side choice host before any companion or hero is observed', () => {
  const fixture = room({ rosterStatus: null, connections: [] });
  for (const phase of ['lobby', 'draw', 'ban', 'pick', 'pregame', 'playing']) {
    fixture.phase = phase;
    for (const perspective of [viewer, { isJudge: true }]) {
      const html = rosterStatusMarkup(fixture, perspective);
      assert.deepEqual(rosterRows(html).map(row => row.id), players.map(player => player.id));
      for (const person of players) {
        const row = rosterRow(html, person.id).body;
        assert.ok(row.includes(`<strong>${person.name.replace(/(#\d+)$/, '<span class="formal-roster-tag">$1</span>')}</strong>`));
        assert.ok(row.includes(`data-selection-preview-player="${person.id}"`));
        assert.match(row, /class="formal-roster-avatar is-default"><span class="formal-roster-default-portrait" aria-hidden="true"><\/span>/);
        assert.doesNotMatch(row, /formal-roster-stat is-health|formal-roster-stat is-armor|formal-roster-tier|游戏第/);
      }
    }
  }
  assert.match(tournamentDefinition('initialRosterMarkup'), /lobby.*draw.*ban.*pick/);
  assert.doesNotMatch(tournamentSource, /data-selection-preview-main/);
  assert.match(tournamentDefinition('syncSelectionPreviews'), /previous\.update\(model, options\)/);
  assert.match(tournamentDefinition('renderContents'), /retainCompanion[\s\S]*demoRenderer\.render/);
});

test('the replaced live panel preserves manual elimination and correction through the existing room actions', () => {
  const fixture = rosterFixture(); fixture.current = { rankings: ['', '', '', '', '', '', '', 'p3'] };
  const html = upperRoster(fixture);
  assert.match(rosterRow(html, 'p1').body, /data-action="record-roster-elimination" data-player="p1"[^>]*>登记出局/);
  assert.match(rosterRow(html, 'p3').body, />调整出局记录/);
  fixture.current.rankings[0] = 'p2';
  assert.doesNotMatch(rosterRow(upperRoster(fixture), 'p2').body, /record-roster-elimination/);
  fixture.demo = { mode: 'auto' };
  assert.doesNotMatch(upperRoster(fixture, { isJudge: true }), /record-roster-elimination/);
  fixture.phase = 'postgame';
  assert.doesNotMatch(upperRoster(fixture), /record-roster-elimination/);
});

test('both workflow versions and all four isolated views use the upper replacement without a lower duplicate', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const fixture = rosterFixture(), perspective = ['judge', 'auto'].includes(mode) ? { isJudge: true } : viewer;
    fixture.demo = { mode }; fixture.formalCompanion.simulated = true;
    for (const workflowVersion of [1, 2]) {
      fixture.workflowVersion = workflowVersion;
      assert.match(upperRoster(fixture, perspective), /对局实时信息/);
      assert.doesNotMatch(formalCompanionMarkup(fixture, perspective), /formal-roster/);
    }
  }
  for (const name of ['matchPhaseMarkup', 'playingMarkup']) assert.match(tournamentDefinition(name), /matchLineupMarkup\(\)/);
  assert.match(styles, /html\[data-theme="dark"\] :is\(\.formal-companion-panel,\.formal-roster\)/);
});


test('settlement shows the last observable roster as the final board below the public skill record', () => {
  const fixture = rosterFixture(); fixture.phase = 'settlement';
  for (const perspective of [viewer, { isJudge: true }]) {
    const runtime = { room: fixture, myPlayer: () => fixture.players.find(p => p.id === perspective.playerId),
      isJudge: () => !!perspective.isJudge, settlementRevealed: () => true,
      settlementMarkup: () => '<section class="settlement-table">积分结算</section>' + runtime.skillCenterMarkup(),
      publicSkillRecordsMarkup: () => '<section class="public-skill-center">本局技能公开记录</section>',
      postgameCombatChecksMarkup: () => '', postgamePandaMarkup: () => '', skillBattleLedgerMarkup: () => '' };
    runtime.settlementFactsMarkup = (...args) => {
      factsUi.room = fixture;
      Object.assign(factsActions, { escapeHTML, myPlayer: runtime.myPlayer, isJudge: runtime.isJudge,
        playerName: id => fixture.players.find(player => player.id === id)?.name || id });
      return settlementFactsMarkup(...args);
    };
    runInNewContext(source + '\n' + tournamentDefinition('settlementPhaseMarkup') + '\n' + tournamentDefinition('skillCenterMarkup'), runtime);
    const html = runtime.settlementPhaseMarkup();
    assert.match(html, /积分结算[\s\S]*本局技能公开记录[\s\S]*本局补充事实明细[\s\S]*终局面板/);
    assert.doesNotMatch(html, /对局实时信息/);
    assert.equal((html.match(/id="formal-roster-heading"/g) || []).length, 1);
    fixture.formalCompanion.connections[0].connected = false;
    assert.equal(rosterRows(runtime.settlementPhaseMarkup()).length, 8);
    fixture.formalCompanion.connections[0].connected = true;
  }
});


test('the rank column appears only with a game rank, so hero selection does not push the portraits right', () => {
  const runtime = rosterRuntime(), fixture = rosterFixture();
  assert.match(runtime.rosterStatusMarkup(fixture, viewer), /<section class="panel formal-roster has-ranks" data-roster-round="6"/);
  for (const seat of fixture.formalCompanion.rosterStatus.players) delete seat.gameRank;
  fixture.formalCompanion.rosterStatus.gameRound = 1;
  assert.match(runtime.rosterStatusMarkup(fixture, viewer), /<section class="panel formal-roster" data-roster-round="1"/);
  const css = readFileSync(new URL('../../dist/css/live-roster.css', import.meta.url), 'utf8');
  assert.match(css, /\.formal-roster:not\(\.has-ranks\) \.formal-roster-rank \{ display:none; \}/);
});

test('a seat whose hero is not known yet keeps the default portrait with its live stats', () => {
  const runtime = rosterRuntime(), fixture = rosterFixture();
  const seat = fixture.formalCompanion.rosterStatus.players.find(item => item.playerId === 'p2');
  delete seat.heroCardId; delete seat.heroPowerDbId;
  const row = rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p2').body;
  assert.match(row, /<div class="formal-roster-avatar is-default"><span class="formal-roster-default-portrait" aria-hidden="true"><\/span><dl class="formal-roster-stats">/);
  assert.match(row, /is-health"><dt>生命<\/dt><dd>29<\/dd>/);
  assert.doesNotMatch(row, /data-roster-hero|formal-roster-frame|is-placeholder/);
  assert.match(rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body, /<div class="formal-roster-avatar" data-roster-hero="HERO_A">/);
});

test('each selected animal is labelled directly below its player hero portrait in every shared perspective', () => {
  const roles = [13, 7, 20, 9, 15, 23, 25, 28], runtime = rosterRuntime();
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const fixture = rosterFixture(); fixture.demo = { mode };
    fixture.current = { picks: Object.fromEntries(players.map((person, index) => [person.id, roles[index]])) };
    const before = clone(fixture);
    const html = runtime.rosterStatusMarkup(fixture, ['judge', 'auto'].includes(mode) ? { isJudge: true } : viewer);
    for (const [index, person] of players.entries()) {
      const body = rosterRow(html, person.id).body, role = animalRoles.find(role => role.id === roles[index]);
      assert.match(body, /<div class="formal-roster-avatar" data-roster-hero="[A-Z_]+"><span class="formal-roster-portrait"[^>]*><\/span><span class="formal-roster-frame" aria-hidden="true"><\/span><dl class="formal-roster-stats">[\s\S]*?<\/dl>(?:<img class="formal-roster-tier"[^>]*>)?<span class="formal-roster-animal"/);
      assert.ok(body.includes(`aria-label="本局动物：${role.name}"`));
      assert.ok(body.includes(`>${role.name}</span></div>`));
    }
    assert.match(rosterRow(html, 'p3').className, /is-eliminated/, 'the animal badge shares its eliminated row style');
    assert.deepEqual(fixture, before);
    fixture.current.picks.p1 = 9;
    assert.match(rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body, /本局动物：兔子/);
    assert.doesNotMatch(rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body, /本局动物：蝮蛇/);
    delete fixture.current.picks.p1;
    assert.doesNotMatch(rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body, /formal-roster-animal/);
    fixture.phase = 'pregame'; fixture.formalCompanion.gameUuid = null; fixture.formalCompanion.rosterStatus = null;
    const waiting = runtime.rosterStatusMarkup(fixture, ['judge', 'auto'].includes(mode) ? { isJudge: true } : viewer);
    assert.equal((waiting.match(/class="formal-roster-default-portrait"/g) || []).length, 8, mode);
    for (const person of players) {
      const body = rosterRow(waiting, person.id).body;
      assert.match(body, /class="formal-roster-avatar is-default"/, mode);
      if (person.id !== 'p1') assert.match(body, /本局动物：/, mode);
      assert.doesNotMatch(body, /formal-roster-frame|formal-roster-stat is-health|formal-roster-stat is-armor|formal-roster-tier/, mode);
    }
    assert.doesNotMatch(html, /formal-roster-default-portrait/, 'observed heroes replace the pregame default portrait');
  }
});

test('formal, tutorial, automatic and test rooms retain registration without the source context panel', () => {
  for (const mode of [null, 'player', 'judge', 'auto', 'test']) {
    for (const perspective of [viewer, { isJudge: true }]) {
      const fixture = room({ requirements: [requirement(23)], ingestV2: { webState: { state: 'in_room' }, context: {
        gameType: 'friendly', localRole: 'player', perspectiveOwner: 'p1', gameState: 'combat'
      }, sources: [{ captureId: 'capture-1', classification: 'normal', role: 'player', coverage: 'self' }], coverage: { state: 'partial' } } });
      fixture.phase = 'playing'; fixture.workflowVersion = 2;
      if (mode) fixture.demo = { mode };
      const before = clone(fixture), app = { innerHTML: '', contains: () => false, querySelectorAll: () => [] };
      const runtime = { app, room: fixture, sessionRestorePending: false, demoRenderer: null, hallView: 'active', lastPhase: null, busy: false,
        session: { name: players[0].name, role: perspective.isJudge ? 'judge' : 'player' },
        identityButton: { setAttribute() {}, dataset: {} }, demoClient: { active: !!mode }, demoModes: {},
        document: { activeElement: null, getElementById: () => null }, identityNeedsBattleTag: () => false,
        myPlayer: () => players.find(player => player.id === perspective.playerId), isJudge: () => !!perspective.isJudge,
        isSeated: player => Number.isInteger(player.seat), escapeHTML: value => String(value),
        roomHeaderMarkup: () => '<header class="room-heading">对局</header>' };
      for (const name of ['roomMembershipMarkup', 'matchPhaseMarkup', 'initialRosterMarkup', 'achievementRegistrationMarkup',
        'godPanelMarkup', 'refereeSeatsMarkup', 'historyMarkup', 'demoToolbarMarkup', 'ownershipRecoveryMarkup',
        'collaborationAlertMarkup', 'roomSidebarMarkup']) runtime[name] = () => '';
      for (const name of ['restoreFormDrafts', 'syncSkillBattleForm', 'syncPufferfishOrder', 'syncRoosterCombatForm',
        'enhancePlayerPickers', 'prepareDemoStageControls']) runtime[name] = () => {};
      runInNewContext(source + '\n' + tournamentDefinition('renderContents'), runtime);
      runtime.renderContents();
      assert.doesNotMatch(app.innerHTML, /ingest-context|INGEST V2|ROOM CONTEXT|来源与采集状态|基础事实覆盖|打开本局信息登记|capture-1/, mode);
      assert.equal((app.innerHTML.match(/id="formal-companion-heading"/g) || []).length, 1, mode);
      assert.match(app.innerHTML, /本局信息登记/);
      assert.match(app.innerHTML, /class="formal-completion-form"/);
      assert.match(app.innerHTML, /data-report-type="owl_battle"/);
      assert.deepEqual(fixture, before, 'hiding the panel does not modify capture or registration state');
    }
  }
});

test('before a match the member list shows the Battlegrounds party; names without #suffix still help players find each other', () => {
  const runtime = rosterRuntime(), fixture = room({ party: { reporterPlayerId: 'p1', observedAt: '2026-10-27T18:00:00.000Z', members: [
    { slot: 1, status: 'joined', readied: false, name: '路人乙', fullTag: false, playerId: null, duosRating: 6200 },
    { slot: 0, status: 'leader', readied: false, name: '测试选手1#1000', fullTag: true, playerId: 'p1', duosRating: null },
    { slot: 2, status: 'joining', readied: false, name: '测试选手2', fullTag: false, playerId: 'p2', duosRating: 8400 },
    { slot: 3, status: 'vacant', name: '不应显示' }] } });
  fixture.phase = 'lobby';
  const judgeView = runtime.rosterStatusMarkup(fixture, { isJudge: true });
  const section = /<section class="formal-party"[\s\S]*?<\/section>/.exec(judgeView)?.[0] ?? '';
  assert.match(section, /游戏内队伍 <small>3\/8 · 由 测试选手1#1000 的伴侣同步<\/small>/);
  const order = [...section.matchAll(/<li class="formal-party-member is-(\w+)"><span class="formal-party-status">([^<]+)<\/span><strong class="formal-party-name"[^>]*>([^<]+)<\/strong>/g)].map(match => match.slice(1));
  assert.deepEqual(order, [['leader', '房主', '测试选手1#1000'], ['joined', '已加入', '路人乙'], ['joining', '正在加入', '测试选手2']]);
  assert.match(section, /双人 6200/); assert.match(section, /双人 8400/);
  assert.match(section, /title="未识别 # 编号，按游戏内显示名查找">路人乙/);
  assert.match(section, /未入座/); assert.match(section, /2 号位/);
  assert.doesNotMatch(section, /不应显示/);
  assert.match(rosterRow(judgeView, 'p1').body, /游戏队伍房主 · 等待进入酒馆对局/);
  assert.match(rosterRow(judgeView, 'p2').body, /游戏队伍正在加入/);
  // Players receive no ratings from the server; the markup never fabricates them.
  for (const item of fixture.formalCompanion.party.members) delete item.duosRating;
  assert.doesNotMatch(runtime.rosterStatusMarkup(fixture, viewer), /双人 \d/);
  // Once the match is entered the panel switches to live game information.
  fixture.formalCompanion.gameUuid = 'observed-game';
  assert.doesNotMatch(runtime.rosterStatusMarkup(fixture, viewer), /formal-party/);
  assert.match(styles, /\.formal-party-list \{[^}]*grid-template-columns/);
});

test('survivors stay above eliminated players in the live roster', () => {
  const runtime = rosterRuntime(), fixture = room({ gameUuid: 'observed-game', rosterStatus: { gameRound: 12, players: [
    { playerId: 'p4', gameRank: 4, eliminated: true, health: 0 }, { playerId: 'p8', gameRank: 8, eliminated: true, health: 0 },
    { playerId: 'p2', gameRank: null, eliminated: false, health: 21 }, { playerId: 'p6', gameRank: null, eliminated: false, health: 9 }] } });
  fixture.phase = 'playing';
  const order = rosterRows(runtime.rosterStatusMarkup(fixture, viewer)).map(row => row.id);
  const firstOut = Math.min(order.indexOf('p4'), order.indexOf('p8'));
  for (const alive of ['p1', 'p2', 'p3', 'p5', 'p6', 'p7']) assert.ok(order.indexOf(alive) < firstOut, `${alive} must be above eliminated players: ${order}`);
  assert.ok(order.indexOf('p4') < order.indexOf('p8'), 'eliminated players follow their final rank');
});

test('unranked survivors follow live health plus armor like the game leaderboard', () => {
  const runtime = rosterRuntime(), fixture = room({ gameUuid: 'observed-game', rosterStatus: { players: [
    { playerId: 'p1', gameRank: null, eliminated: false, health: 30, armor: 9 },
    { playerId: 'p2', gameRank: null, eliminated: false },
    { playerId: 'p4', gameRank: null, eliminated: false, health: 30, armor: 17 },
    { playerId: 'p5', gameRank: null, eliminated: false, health: 25, armor: 0 },
    { playerId: 'p6', gameRank: 8, eliminated: true, health: 0, armor: 0 },
  ] } });
  fixture.phase = 'playing';
  assert.deepEqual(rosterRows(runtime.rosterStatusMarkup(fixture, viewer)).map(row => row.id),
    ['p4', 'p1', 'p5', 'p2', 'p3', 'p7', 'p8', 'p6']);
});

test('live roster shows every hero quest reward dimmed until earned, and the owner sees the quest with its progress', () => {
  const runtime = rosterRuntime({ REWARD_A: { cardId: 'REWARD_A', imageId: 'REWARD_A_ART', name: '偷来的神灯', text: '你只需2个复制即可将随从变为金色。' } });
  const fixture = rosterFixture(), rows = fixture.formalCompanion.rosterStatus.players;
  rows.find(row => row.playerId === 'p1').questRewards = [{ source: 'hero_power', dbId: 95867, cardId: 'REWARD_A', completed: false }];
  rows.find(row => row.playerId === 'p2').questRewards = [{ source: 'quest', dbId: 95867, cardId: 'REWARD_A', completed: true }];
  fixture.formalCompanion.selectionPreviews = { players: [{ playerId: 'p1', category: 'quest', status: 'selected', selected: [{
    cardId: 'BG24_Quest_314', name: '采集指纹', imageId: 'BG24_Quest_314', text: '任务：将45张牌置入你的手牌。',
    quest: { progress: 12, total: 45, completed: false, reward: { cardId: 'REWARD_A', name: '偷来的神灯', text: '你只需2个复制即可将随从变为金色。' } } }] }] };
  const html = runtime.rosterStatusMarkup(fixture, viewer), own = rosterRow(html, 'p1').body, other = rosterRow(html, 'p2').body;
  assert.match(own, /<article class="formal-roster-equipment is-quest" [^>]*aria-label="任务 12\/45：采集指纹"/);
  assert.match(own, /任务：将45张牌置入你的手牌。\n奖励：偷来的神灯\n你只需2个复制/);
  assert.match(own, /<article class="formal-roster-equipment is-quest-reward" [^>]*aria-label="任务奖励 · 未完成：偷来的神灯"/);
  assert.match(other, /<article class="formal-roster-equipment is-quest-reward is-complete" [^>]*aria-label="任务奖励 · 已获得：偷来的神灯"/);
  assert.doesNotMatch(other, /is-quest"/, 'another seat never sees a quest it was not given');
  assert.doesNotMatch(rosterRow(html, 'p3').body, /is-quest/);
  fixture.formalCompanion.selectionPreviews.players[0].selected[0].quest = { progress: 45, total: 45, completed: true, reward: null };
  assert.match(rosterRow(runtime.rosterStatusMarkup(fixture, viewer), 'p1').body, /is-quest is-complete" [^>]*aria-label="任务 · 已完成：采集指纹"/);
});
