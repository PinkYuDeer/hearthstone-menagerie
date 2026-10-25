import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = readTournamentSource();
const begin = source.indexOf('function demoToolbarDescription(');
const end = source.indexOf('function demoModeChooserMarkup(', begin);
assert.ok(begin >= 0 && end > begin);
const context = vm.createContext({
  escapeHTML: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
  drawIsRolling: () => false,
  tutorialVersionLabel: mode => ({ player: 'V2', judge: 'V4' })[mode] || '',
});
vm.runInContext(source.slice(begin, end), context);
const room = (phase, overrides = {}) => ({ phase, roundNumber: 1, players: Array.from({ length: 8 }, (_, i) => ({ id: `p${i}` })), demo: { mode: 'player', ...overrides } });
const describe = (phase, demo, options) => context.demoToolbarDescription(room(phase, demo), options);

test('player toolbar follows every match phase instead of retaining the mode introduction', () => {
  const phases = ['lobby', 'draw', 'ban', 'pick', 'pregame', 'playing', 'postgame', 'settlement', 'finished'];
  const descriptions = phases.map(phase => describe(phase));
  assert.equal(new Set(descriptions).size, phases.length);
  assert.match(descriptions[0], /拉房间.*不要开始游戏/);
  assert.match(descriptions[2], /先选再禁/);
  assert.match(descriptions[4], /被动、局中、局后技能及已发动的赛前技能自动完成准备/);
  assert.match(descriptions[4], /只有未发动的赛前主动技能需要申报，或确认本局不发动/);
  assert.match(descriptions[5], /出局登记/);
  assert.match(descriptions[6], /局后技能/);
  assert.match(descriptions[7], /每条.*记录/);
  assert.match(descriptions[8], /总积分排名/);
  assert.ok(descriptions.every(copy => !copy.includes('学习发动技能与第二局的选角、禁用。同类操作只引导一次')));
});

test('lobby and draw descriptions distinguish filling, room setup, rolling, and revealed identities', () => {
  const empty = room('lobby');
  empty.players = [];
  assert.match(context.demoToolbarDescription(empty), /一键上人/);
  assert.match(describe('lobby', { filling: true }), /陆续入座/);
  assert.match(describe('draw', {}, { drawRolling: true }), /正在随机分配/);
  assert.match(describe('draw'), /身份已随机揭晓/);
});

test('orientation descriptions match the explicit acknowledgement gates', () => {
  assert.match(describe('lobby', { guide: { kind: 'orientation', step: 'start' } }), /右下角.*开始教程/);
  assert.doesNotMatch(describe('lobby', { guide: { kind: 'orientation', step: 'start' } }), /先点击“一键上人”/);
  assert.match(describe('lobby', { guide: { kind: 'orientation', step: 'seats' } }), /选手座位区域.*在此入座.*临时随机/);
  assert.match(describe('lobby', { guide: { kind: 'orientation', step: 'fill' } }), /已入座.*一键上人/);
  assert.match(describe('lobby', { filling: true, guide: { kind: 'orientation', step: 'fill' } }), /陆续入座.*等待裁判开始/);
  assert.match(describe('lobby', { guide: { kind: 'orientation', step: 'room-setup' } }), /等待裁判开始/);
  assert.match(describe('lobby', { guide: { kind: 'orientation', step: 'room-setup' } }), /我已知晓.*抽签/);
  assert.match(describe('draw', { guide: { kind: 'orientation', step: 'draw' } }, { drawRolling: true }), /正在随机分配.*抽签完成后点击“我已知晓”/);
  assert.match(describe('draw', { guide: { kind: 'orientation', step: 'draw' } }), /随机揭晓.*我已知晓/);
  const identities = describe('draw', { guide: { kind: 'orientation', step: 'identities' } });
  assert.match(identities, /身份随机分配/);
  assert.match(identities, /赛前、局中、被动、局后/);
  assert.match(identities, /我已知晓.*赛前准备/);
  const prepared = describe('pregame', { guide: { kind: 'orientation', step: 'pregame-ready' } });
  assert.match(prepared, /全部完成.*走满.*我已知晓.*确认开局/);
  assert.match(describe('playing', { guide: { kind: 'orientation', step: 'playing-start' } }), /匹配中.*正在连接对局.*等待英雄选择.*实时信息.*英雄技能.*饰品.*黑暗之赐.*淡入淡出.*留意技能/);
  assert.match(describe('playing', { guide: { kind: 'orientation', step: 'rabbit-receipts' } }), /技能协作台.*确认情况.*我已知晓.*2 秒.*随机确认/);
  const testSetup = describe('lobby', { mode: 'test', guide: { kind: 'orientation', step: 'room-setup' } });
  assert.match(testSetup, /确认入座，随机动物与序号/);
  assert.doesNotMatch(testSetup, /我已知晓/);
  const testIdentities = describe('draw', { mode: 'test', guide: { kind: 'orientation', step: 'identities' } });
  assert.match(testIdentities, /确认身份，进入赛前准备/);
  assert.doesNotMatch(testIdentities, /我已知晓/);
  const third = describe('ban', { guide: { kind: 'orientation', step: 'round-three' } });
  assert.match(third, /BO3.*自定义/);
  assert.match(third, /第三局仅作流程演示/);
});

test('judge orientation starts in the tutorial panel and invites eight players without seating the referee', () => {
  const start = describe('lobby', { mode: 'judge', guide: { kind: 'orientation', step: 'start' } });
  assert.match(start, /右下角.*开始教程.*技能确认.*积分结算.*裁判无需入座/);
  assert.doesNotMatch(start, /在此入座|临时随机/);
  const fill = describe('lobby', { mode: 'judge', guide: { kind: 'orientation', step: 'fill' } });
  assert.match(fill, /裁判无需入座.*教程面板.*一键上人.*八名/);
  assert.doesNotMatch(fill, /你已入座|其余模拟/);
});

test('receipt, elimination, and settlement lessons explain the current operation', () => {
  const receipt = describe('pregame', { guide: { kind: 'receipt', sourcePlayerId: 'p7', playerId: 'p0', roleId: 15 } });
  assert.match(receipt, /穿山甲的赛前提醒.*1 号小鹿.*受到影响/);
  assert.match(receipt, /确认收到.*停止声音.*静默确认/);
  assert.doesNotMatch(receipt, /切换|回到穿山甲/);
  assert.match(describe('playing', { guide: { kind: 'elimination' } }), /角色卡区域.*登记出局/);
  assert.match(describe('settlement', { guide: { kind: 'settlement', step: 'details' } }), /每条技能加减分.*都有记录/);
  assert.match(describe('settlement', { mode: 'judge', guide: { kind: 'settlement', step: 'adjustment' } }), /-3.*违规一次.*保存/);
  assert.match(describe('settlement', { mode: 'judge', guide: { kind: 'settlement', step: 'adjustment' } }), /先展开.*裁判修正.*累计修正/);
  assert.match(describe('settlement', { mode: 'judge', guide: { kind: 'settlement', step: 'adjustment-review' } }), /修正已保存.*裁判修正.*总积分榜.*确认结算/);
});

test('judge pregame descriptions follow progress, cards, automatic scoring and manual field-wide notification', () => {
  const guide = (kind, step, roleId) => ({ mode: 'judge', guide: { kind, step, roleId } });
  assert.match(describe('pregame', guide('orientation', 'pregame-progress')), /进度区域.*选手发动.*裁判确认.*确认收到/);
  assert.match(describe('pregame', guide('orientation', 'pregame-players')), /等待发动.*待裁判确认.*小鹿.*穿山甲/);
  assert.match(describe('pregame', guide('review', 'automatic', 4)), /小鹿.*自动确认.*无需批准/);
  assert.match(describe('pregame', guide('review', 'intro', 15)), /穿山甲.*全场配合.*手动确认/);
  assert.match(describe('pregame', guide('review', 'operate', 15)), /确认已提醒全场.*确认收到/);
});

test('second-round skill details explain the animal records and acknowledgement before the third round', () => {
  const view = room('settlement', { guide: { kind: 'settlement', step: 'skill-details' } });
  view.roundNumber = 2;
  const copy = context.demoToolbarDescription(view);
  assert.match(copy, /下方本局技能公开记录.*动物.*详情.*目标.*裁定.*我已知晓.*第三局/);
  assert.doesNotMatch(copy, /违规一次|修正|基础名次/);
});

test('judge viper descriptions require live target selection instead of implying the effect is automatic', () => {
  assert.match(describe('pregame', { mode: 'judge', guide: { kind: 'review', step: 'viper-live', roleId: 13 } }), /完整回合开始榜位.*自动补全目标.*本演示没有真实采集.*实时名次填写/);
  assert.match(describe('playing', { mode: 'judge', automation: { manual: true, kind: 'judge', payload: { type: 'confirm_viper_target' } } }), /回合开始.*场上名次.*确认毒液目标.*实际情况/);
});

test('toolbar receipt descriptions follow automatic completion and preserve screenshot execution review', () => {
  for (const autoComplete of [false, true]) {
    const state = room('playing', { mode: 'judge', guide: { kind: 'orientation', step: 'rabbit-receipts', requestId: 'rabbit' } });
    state.current = { skills: [{ id: 'rabbit', collaboration: { autoCompleteOnAcknowledgement: autoComplete } }] };
    let copy = context.demoToolbarDescription(state);
    assert.match(copy, autoComplete ? /全部确认收到后自动完成/ : /实际生效后由裁判确认完成/);
    state.demo.guide.kind = 'review';
    copy = context.demoToolbarDescription(state);
    assert.match(copy, autoComplete ? /确认名单.*全部确认收到后自动完成/ : /技能实际生效后再确认完成/);
    if (autoComplete) assert.doesNotMatch(copy, /实际生效后再确认完成/);
  }
});

test('silent operations keep describing waiting instead of asking the viewer to switch actors', () => {
  const demo = { automation: { silent: true }, guide: { kind: 'player', step: 'operate', playerId: 'p7', actionType: 'request_skill' } };
  assert.match(describe('pregame', demo), /静默完成.*等待进度条走满/);
  assert.match(describe('playing', demo), /静默完成，保持当前视角/);
  assert.match(describe('postgame', demo), /静默完成局后技能/);
  assert.doesNotMatch(describe('playing', demo), /现在发动技能/);
});

test('manual skill and progress lessons have specific descriptions', () => {
  assert.match(describe('playing', { guide: { kind: 'player', step: 'operate', actionType: 'request_skill' } }), /现在发动技能.*裁判会自动确认/);
  assert.match(describe('playing', { guide: { kind: 'player', step: 'operate', actionType: 'record_skill_battle' } }), /登记实际回合、作用人和结果/);
  assert.match(describe('pregame', { guide: { kind: 'progress' } }), /技能已提交并确认.*走满/);
  assert.match(describe('ban', { guide: { kind: 'draft', actionType: 'stage_draft' } }), /左键禁用、右键选择/);
  assert.match(describe('playing', { guide: { kind: 'player', step: 'operate', number: 2, roleId: 9, actionType: 'request_skill' } }), /切换到 2 号选手.*兔子.*确认进度/);
});

test('judge, automatic, and test view descriptions track their current responsibilities', () => {
  assert.match(describe('pregame', { mode: 'judge' }), /核对赛前技能申报/);
  assert.match(describe('playing', { mode: 'judge' }), /技能的实际生效.*登记选手出局/);
  assert.match(describe('settlement', { mode: 'judge' }), /再点击确认结算/);
  assert.match(describe('playing', { mode: 'auto', observer: { view: 'judge' } }), /辅助裁判视角.*游戏进行/);
  assert.match(describe('playing', { mode: 'test', observer: { view: 'judge' } }), /切换观察视角.*步骤或页面前后查看/);
});

test('observer toolbar leaves simulation controls in the persistent viewpoint panel', () => {
  for (const mode of ['auto', 'test']) {
    for (const phase of ['lobby', 'draw', 'playing', 'finished']) {
      context.room = room(phase, { mode, observer: { view: 'judge' } });
      const markup = context.demoToolbarMarkup();
      assert.match(markup, /data-action="demo_exit"[^>]*>结束模拟/);
      assert.doesNotMatch(markup, /data-action="(?:demo_fill|demo_pause|demo_resume|create-demo)"/);
      assert.doesNotMatch(markup, /我已知晓|高亮|教学/);
    }
  }
});

test('third round and finished descriptions do not leave viewers on an earlier lesson', () => {
  const third = room('playing');
  third.roundNumber = 3;
  assert.match(context.demoToolbarDescription(third), /第三局以流程演示为主/);
  assert.match(describe('finished', { guide: { kind: 'player', step: 'operate' } }), /演示已完赛/);
});

test('rendered toolbar uses the current stage description and escapes errors', () => {
  context.room = room('playing');
  context.room.demo.error = '<retry>';
  const markup = context.demoToolbarMarkup();
  assert.match(markup, /<h2>选手教程 V2<\/h2>/);
  assert.match(markup, /data-demo-stage-description>按技能时机/);
  assert.match(markup, /&lt;retry&gt;/);
  assert.doesNotMatch(markup, /学习发动技能与第二局的选角、禁用。同类操作只引导一次/);
});

test('finished toolbar ends the demonstration instead of pausing or resuming it', () => {
  for (const paused of [false, true]) {
    context.room = room('finished', { paused });
    const markup = context.demoToolbarMarkup();
    assert.match(markup, /<h2>演示已完赛<\/h2>/);
    assert.match(markup, /data-action="demo_exit"[^>]*>结束模拟/);
    assert.doesNotMatch(markup, /demo_pause|demo_resume|暂停模拟|继续模拟/);
  }
  context.room = room('playing');
  assert.match(context.demoToolbarMarkup(), /data-action="demo_pause"[^>]*>暂停模拟/);
  context.room.demo.paused = true;
  assert.match(context.demoToolbarMarkup(), /data-action="demo_resume"[^>]*>继续模拟/);
});

test('tutorial fill control is exclusive to the guide instead of the native seats or toolbar', () => {
  const seatBegin = source.indexOf('function seatPhaseMarkup(');
  const seatEnd = source.indexOf('function drawProgressMarkup(', seatBegin);
  const seatContext = vm.createContext({
    escapeHTML: context.escapeHTML, drawIsRolling: () => false, sequentialDraft: () => true,
    tutorialVersionLabel: context.tutorialVersionLabel,
    legacySeatPhaseMarkup: () => '<section class="seat-phase"><div class="panel-heading"><div><h2>八个座位，一场好局。</h2></div></div><div class="seat-grid"></div></section>',
  });
  vm.runInContext(source.slice(begin, end) + source.slice(seatBegin, seatEnd), seatContext);
  seatContext.room = room('lobby', { guide: { kind: 'orientation', step: 'start' } });
  seatContext.room.players = [];
  assert.doesNotMatch(seatContext.demoToolbarMarkup(), /data-action="demo_fill"/);
  assert.doesNotMatch(seatContext.seatPhaseMarkup(), /data-action="demo_fill"/);
  seatContext.room.demo.guide.step = 'seats';
  assert.doesNotMatch(seatContext.seatPhaseMarkup(), /data-action="demo_fill"/);
  assert.doesNotMatch(seatContext.demoToolbarMarkup(), /data-action="demo_fill"/);
  seatContext.room.demo.filling = true;
  assert.doesNotMatch(seatContext.seatPhaseMarkup(), /data-action="demo_fill"/);
  seatContext.room.demo.filling = false;
  seatContext.room.players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}` }));
  assert.doesNotMatch(seatContext.seatPhaseMarkup(), /data-action="demo_fill"/);
  seatContext.room.demo.mode = 'judge';
  assert.doesNotMatch(seatContext.seatPhaseMarkup(), /data-action="demo_fill"/);
  assert.doesNotMatch(seatContext.demoToolbarMarkup(), /data-action="demo_fill"/);
  seatContext.room.players = [];
  for (const step of ['start', 'fill']) {
    seatContext.room.demo.guide.step = step;
    assert.doesNotMatch(seatContext.demoToolbarMarkup(), /data-action="demo_fill"/);
    assert.doesNotMatch(seatContext.seatPhaseMarkup(), /data-action="demo_fill"/);
  }
});


test('companion-backed elimination explanations use the live information area in all four perspectives', async () => {
  vm.runInContext(await readFile(new URL('../../dist/js/formal-companion.js', import.meta.url), 'utf8'), context);
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const fixture = room('playing', { mode, guide: { kind: 'elimination' } });
    fixture.players.forEach((person, index) => { person.seat = index + 1; });
    fixture.formalCompanion = { enabled: true, connections: [{ playerId: 'p0', connected: true, verified: true }] };
    assert.match(context.demoToolbarDescription(fixture), /实时信息区域/);
    assert.doesNotMatch(context.demoToolbarDescription(fixture), /角色卡区域/);
    fixture.formalCompanion.connections[0].connected = false;
    assert.match(context.demoToolbarDescription(fixture), /实时信息区域/);
    fixture.formalCompanion.enabled = false;
    assert.match(context.demoToolbarDescription(fixture), /角色卡区域/);
  }
});
