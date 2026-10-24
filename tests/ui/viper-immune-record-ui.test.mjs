import { readTournamentSource } from '../helpers/tournament-source.mjs';
/**
 * 毒蛇（蝮蛇 · 毒液，roleId 13）补录链路的前端验证。
 *
 * 线上缺陷「毒蛇选单中只有7个人」：裁判确认毒液目标的候选名单把持有「熊」
 * （roleId 11，巨型免疫）的选手过滤掉了，于是毒到熊的那一击根本无法登记。
 * 产品口径：裁判必须能把熊如实补录进来并生成结算事件，只是这一击扣 0 分。
 *
 * 本文件直接加载 dist/js/tournament.js 的真实函数（node:vm + createContext），
 * 断言以下事实；若有人把免疫过滤重新加回 roleId 13，第 1/2/3/7 组断言会立刻失败。
 *
 * 夹具取自真实上报房间 2920b45a-cc85-4d1a-8bb9-739107b2683a：
 * 8 名选手，vma 持有熊（11），唛唛唛朴#5320 是蝮蛇（13），
 * 已批准 payload 为 { hits: [{ gameRound: 6, targetRank: 3 }], gameRound: 6, targetRank: 3 }。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
function definition(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists in the frontend`);
  const next = source.slice(start + 1).search(/\n(?:async )?function \w+\(/);
  return next < 0 ? source.slice(start) : source.slice(start, start + next + 1);
}
const values = html => [...html.matchAll(/<option value="([^"]+)"/g)].map(match => match[1]);
const selects = html => [...html.matchAll(/<select\b[^>]*>([\s\S]*?)<\/select>/g)].map(match => match[1]);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 真实房间的八名选手（id 简写，名字与座次保持线上原样）。
const SEATS = [
  { id: 'vma', name: 'vma', seat: 1, number: 4, pick: 11 }, // 熊 · 巨型免疫
  { id: 'mmm', name: 'MMM#5212', seat: 2, number: 3, pick: 19 },
  { id: 'muyi', name: '木意', seat: 3, number: 8, pick: 22 },
  { id: 'dadu', name: '大嘟丨落叶#5558', seat: 4, number: 5, pick: 12 },
  { id: 'xiaolu', name: '小鹿', seat: 5, number: 6, pick: 6 },
  { id: 'viper', name: '唛唛唛朴#5320', seat: 6, number: 1, pick: 13 }, // 蝮蛇 · 毒液
  { id: 'weini', name: '维尼', seat: 7, number: 2, pick: 20 },
  { id: 'mubuzhuanjing', name: '目不转睛啊', seat: 8, number: 7, pick: 16 }
];
const ALL_IDS = SEATS.map(seat => seat.id);
// 线上房间真实的毒液申报：第 6 回合当时第 3 名。
const REPORTED_PAYLOAD = { hits: [{ gameRound: 6, targetRank: 3 }], gameRound: 6, targetRank: 3 };
const REPORTED_REQUEST_ID = '67d612a2-1f42-4222-b8e4-aaafc1f20682';

/**
 * copiedBear=true 时小鹿改拿鹦鹉（7）并复制了熊，服务端把两条免疫窗口都投影给前端。
 * projection=false 模拟旧数据：没有 skillTargetImmunity，前端只能从公开的 picks 推断熊。
 */
function fixture({ phase = 'playing', copiedBear = false, projection = true } = {}) {
  const seats = copiedBear ? SEATS.map(seat => (seat.id === 'xiaolu' ? { ...seat, pick: 7 } : seat)) : SEATS;
  const players = seats.map(({ id, name, seat, number }) => ({ id, name, seat, number }));
  const picks = Object.fromEntries(seats.map(seat => [seat.id, seat.pick]));
  const skills = [{ id: REPORTED_REQUEST_ID, playerId: 'viper', roleId: 13, kind: 'use', status: 'approved', executionStatus: 'awaiting_target', payload: REPORTED_PAYLOAD }];
  if (copiedBear) skills.push({ id: 'copy-1', playerId: 'xiaolu', roleId: 7, kind: 'copy', status: 'approved', payload: { mode: 'copy', copiedRoleId: 11 } });
  const windows = projection
    ? [{ playerId: 'vma', fromRound: 1 }, ...(copiedBear ? [{ playerId: 'xiaolu', fromRound: 1 }] : [])]
    : undefined;
  const room = {
    id: '2920b45a-cc85-4d1a-8bb9-739107b2683a', title: '动物园大乱斗 10月8日 晚间场', phase, roundNumber: 1,
    plannedRounds: 3, workflowVersion: 2, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], revision: 99,
    judgeName: '念你一代宗师#51999', judges: [{ id: 'judge-1', name: '念你一代宗师#51999' }],
    god: { id: 'god-1', name: '念你一代宗师#51999', roleId: 24 },
    players, totals: {},
    current: { picks, rankings: [null, null, null, null, null, 'vma', 'dadu', 'weini'], adjustments: {}, skills,
      eliminationRounds: {}, combatEvents: [], combatReports: [], battleReports: [], damageReports: [], notes: {},
      ...(windows ? { skillTargetImmunity: windows } : {}) }
  };
  const enhanced = [];
  const context = createContext({ room, window: {}, escapeHTML, Event, myPlayer: () => players.find(player => player.id === 'viper'),
    syncWolfTargets: () => {}, enhancePlayerPickers: form => enhanced.push(form), toast: () => {} });
  runInContext(['playerOptions', 'skillTargetEffectRound', 'skillTargetPlayerOptions', 'skillTargetAttributes',
    'syncSkillTargetChoices', 'targetField', 'demoRabbitRoundBounds', 'skillFields'].map(definition).join('\n'), context);
  return { room, context, enhanced };
}

test('role 13 offers every seated player, including the native and copied bear, for any declared round', () => {
  for (const copiedBear of [false, true]) {
    const f = fixture({ copiedBear });
    const bears = copiedBear ? ['vma', 'xiaolu'] : ['vma'];
    // 声明的回合不能缩小候选名单：第 1/6/8/9/12 回合、以及线上真实的 hits 形状都保留全部 8 人。
    const payloads = [{ gameRound: 1 }, { gameRound: 6 }, { gameRound: 8 }, { gameRound: 9 }, { gameRound: 12 },
      REPORTED_PAYLOAD, { hits: [{ gameRound: 6, targetRank: 3 }] }, { hits: [{ gameRound: 6, targetRank: 3 }, { gameRound: 9, targetRank: 2 }] }];
    for (const payload of payloads) {
      assert.deepEqual(values(f.context.skillTargetPlayerOptions(13, payload)), ALL_IDS,
        `毒液候选名单必须保留全部在场选手（copiedBear=${copiedBear}, payload=${JSON.stringify(payload)}）`);
      assert.equal(f.context.skillTargetEffectRound(13, payload), Number(payload.gameRound ?? payload.hits?.[0]?.gameRound ?? 1));
    }
    for (const bear of bears) assert.ok(values(f.context.skillTargetPlayerOptions(13, REPORTED_PAYLOAD)).includes(bear), `毒液保留 ${bear}`);
    // 反例：同一夹具下其它指向性技能仍然把熊挡在候选名单外——证明过滤本身还在，测试不是空转。
    for (const roleId of [10, 12, 19]) {
      const candidates = values(f.context.skillTargetPlayerOptions(roleId, { gameRound: 6, effectiveRound: 6 }));
      assert.ok(candidates.includes('mmm'), `role ${roleId} 仍然给出普通候选人`);
      for (const bear of bears) assert.ok(!candidates.includes(bear), `role ${roleId} 依旧排除免疫的熊（${bear}）`);
    }
  }
});

test('legacy projection still keeps every role 13 candidate while inferring the public native bear', () => {
  const f = fixture({ projection: false });
  assert.deepEqual(values(f.context.skillTargetPlayerOptions(13, REPORTED_PAYLOAD)), ALL_IDS, '没有免疫投影时毒液名单依旧完整');
  const others = values(f.context.skillTargetPlayerOptions(19, { gameRound: 6 }));
  assert.ok(!others.includes('vma'), '旧数据下前端仍从公开 picks 推断出熊并过滤其它技能');
});

test('the shipped viper confirmation dialog renders all eight players for the reported room', () => {
  const dialog = definition('openViperTargetDialog');
  assert.match(dialog, /skillTargetPlayerOptions\(13,hit,/, '弹窗必须用 roleId 13 生成候选名单');
  assert.match(dialog, /候选名单包含全部在场选手：巨型免疫的选手也可以如实补录，命中时本次毒液不产生分数变化。/, '弹窗必须写明免疫选手可补录且本次不产生分数变化');

  const f = fixture();
  const opened = [];
  const stub = { innerHTML: '', showModal: () => opened.push('showModal') };
  f.context.document = { getElementById: id => (id === 'skill-dialog' ? stub : null) };
  runInContext(dialog, f.context);
  f.context.openViperTargetDialog(REPORTED_REQUEST_ID);

  assert.deepEqual(opened, ['showModal'], '确认毒液目标的弹窗被打开');
  assert.match(stub.innerHTML, /id="viper-target-form" data-request="67d612a2-1f42-4222-b8e4-aaafc1f20682"/);
  assert.match(stub.innerHTML, /第 6 回合 · 当时第 3 名/, '按申报的回合/名次给出提示');
  assert.match(stub.innerHTML, /候选名单包含全部在场选手：巨型免疫的选手也可以如实补录，命中时本次毒液不产生分数变化。/, '弹窗说明候选名单口径');
  const fields = selects(stub.innerHTML);
  assert.equal(fields.length, 1, '一组毒液数字对应一个选择框');
  const candidates = values(fields[0]);
  assert.deepEqual(candidates, ALL_IDS, '下拉框必须列出全部 8 名选手（包含持有熊的 vma）');
  assert.match(fields[0], /<option value="" data-player-option>选择当时对应的玩家<\/option>/, '占位项带 data-player-option，随机控件才会挂到这个下拉框上');
  assert.equal(f.context.skillFields(13, {}, true, 'viper').includes('不列为技能作用目标'), false, 'role 13 不再显示“不列为技能作用目标”');
  assert.match(f.context.skillFields(13, {}, true, 'viper'), /可包含巨型免疫的选手，命中时本次毒液不产生分数变化。/, 'role 13 表单帮助文案说明免疫选手可补录');
  assert.match(f.context.skillFields(19, {}, true, 'mmm'), /受到巨型免疫保护的选手不列为技能作用目标。/, '其它指向性技能保留原有提示');
});

test('the viper review picker in skillFields keeps all eight players', () => {
  const f = fixture();
  const viper = selects(f.context.skillFields(13, { gameRound: 6, targetRank: 3 }, true, 'viper'));
  assert.equal(viper.length, 1, '裁判核对表单给出一个目标选择框');
  assert.deepEqual(values(viper[0]), ALL_IDS, '裁判核对表单同样保留全部 8 人');
  const judgePicker = selects(f.context.skillFields(13, { gameRound: 6, targetRank: 3 }, false, 'viper'));
  assert.equal(judgePicker.length, 1, '局中表单也提供目标选择框');
  assert.deepEqual(values(judgePicker[0]), ALL_IDS, '局中表单同样保留全部 8 人');
  // 赛前只申报回合与名次（workflowVersion 2），到回合后由裁判补录目标。
  assert.equal(selects(fixture({ phase: 'pregame' }).context.skillFields(13, { gameRound: 6, targetRank: 3 }, false, 'viper')).length, 0, '赛前不给目标框');
  assert.deepEqual(values(fixture({ phase: 'pregame' }).context.skillTargetPlayerOptions(13, { gameRound: 6 })), ALL_IDS, '赛前补录接口依然保留全部 8 人');
});

test('the settlement scoreboard renders the immune 毒液 entry instead of hiding it as a zero-delta row', () => {
  const immuneEntry = { playerId: 'vma', sourceId: 'viper', requestId: REPORTED_REQUEST_ID, roleId: 13, effectRound: 6,
    label: '蝮蛇·毒液：裁判确认第 6 回合当时第 3 名（巨型免疫，原变化 -2）', delta: 0, immune: true, attemptedDelta: -2 };
  const dailyEntry = { playerId: 'vma', sourceId: 'muyi', requestId: 'daily-1', roleId: 23, effectRound: 8, label: '猫头鹰·昼夜：黄昏不触发', delta: 0 };
  const f = fixture();
  f.room.current.skillResults = ALL_IDS.map(id => ({ playerId: id, skillScore: id === 'vma' ? 0 : 0, trace: id === 'vma' ? [immuneEntry, dailyEntry] : [] }));
  f.context.playerName = id => f.room.players.find(player => player.id === id)?.name || '未指定';
  f.context.signed = n => (Number(n) > 0 ? `+${n}` : String(n || 0));
  runInContext([definition('currentResults'), definition('traceMarkup')].join('\n'), f.context);

  const result = f.context.currentResults().find(entry => entry.playerId === 'vma');
  assert.equal(result.rank, 6, '夹具中 vma 是第 6 名');
  assert.equal(result.skillScore, 0, '免疫命中不产生分数变化');
  const markup = f.context.traceMarkup(result, true, f.room.current);
  assert.match(markup, /<details class="score-trace" open>/, '结算明细展开渲染免疫的那一条');
  assert.match(markup, /技能明细 · 1 项/, '免疫的毒液条目计入明细，role 23 的零分条目仍被过滤');
  assert.match(markup, /蝮蛇·毒液：裁判确认第 6 回合当时第 3 名（巨型免疫，原变化 -2）/, '明细里能看到毒液命中熊的原因');
  assert.match(markup, /<b class="delta ">0<\/b>/, '这一条的分数是 0');
  assert.equal(markup.includes('猫头鹰·昼夜'), false, 'role 23 零分条目按既有规则不展示');
  // 分数为零不等于“无技能加减分”：裁判必须看到毒液确实命中过。
  assert.equal(markup.includes('无技能加减分'), false, '毒液命中后不能再显示“无技能加减分”');
});

test('only role 23 zero-delta entries are removed from the score trace', () => {
  const filter = source.match(/const trace=\(r\.trace\|\|\[\]\)\.filter\(([^\n]*)\);/);
  assert.ok(filter, 'traceMarkup 的过滤表达式存在于 dist/js/tournament.js');
  assert.match(filter[1], /Number\(t\.roleId\)!==23/, '过滤只针对 role 23');
  assert.equal(/13/.test(filter[1]), false, '过滤表达式不得涉及 role 13（毒液）');
  assert.match(filter[1], /Number\(t\.delta\?\?t\.score\?\?0\)!==0/, '只过滤零分条目');

  const f = fixture();
  f.context.playerName = id => f.room.players.find(player => player.id === id)?.name || '未指定';
  f.context.signed = n => (Number(n) > 0 ? `+${n}` : String(n || 0));
  runInContext(definition('traceMarkup'), f.context);
  const render = trace => f.context.traceMarkup({ playerId: 'vma', trace }, true, f.room.current);
  assert.match(render([{ roleId: 13, delta: 0, immune: true, label: '毒液' }]), /毒液/, 'role 13 零分条目保留');
  assert.match(render([{ roleId: 23, delta: 0.5, label: '昼夜' }]), /昼夜/, 'role 23 非零条目保留');
  assert.equal(render([{ roleId: 23, delta: 0, label: '昼夜' }]).includes('昼夜'), false, 'role 23 零分条目过滤');
  assert.match(render([]), /无技能加减分/, '空明细给出占位文案');
});

test('the 随机 control can pick the immune bear holder because it samples the real select options', () => {
  const f = fixture({ copiedBear: true });
  runInContext(readFileSync(new URL('../../dist/js/random-player-selection.js', import.meta.url), 'utf8'), f.context);
  runInContext(['playerPickerValues', 'randomPlayerFeedback', 'randomizePlayerControl'].map(definition).join('\n'), f.context);
  f.context.busy = false;
  runInContext('Math.random = () => window.__draw;', f.context);

  // 用真实弹窗渲染出的下拉框做 DOM 替身，选项完全来自 skillTargetPlayerOptions。
  const stub = { innerHTML: '', showModal: () => {} };
  f.context.document = { getElementById: id => (id === 'skill-dialog' ? stub : null) };
  runInContext(definition('openViperTargetDialog'), f.context);
  f.context.openViperTargetDialog(REPORTED_REQUEST_ID);
  const [html] = selects(stub.innerHTML);
  assert.ok(html, 'viper 弹窗渲染出了目标下拉框');

  const options = [...html.matchAll(/<option value="([^"]*)"([^>]*)>/g)].map(([, value, attrs]) => ({ value, disabled: false, closest: () => undefined, attrs }));
  const select = { options, matches: () => false, isConnected: false, value: '',
    closest: selector => (selector === '.player-select-control' ? { querySelector: () => select } : null),
    dispatchEvent: event => (f.context.__changes.push(event.type), true) };
  const button = { dataset: { action: 'random-player' }, closest: selector => (selector === '.player-select-control' ? { querySelector: () => select } : null) };
  f.context.__changes = [];

  assert.deepEqual([...f.context.playerPickerValues(select)], ALL_IDS, '随机控件的候选池就是下拉框里的 8 个人（含熊）');
  const picked = [];
  for (let index = 0; index < ALL_IDS.length; index++) {
    f.context.window.__draw = (index + 0.5) / ALL_IDS.length; // 均匀覆盖每一个候选位置
    select.value = '';
    f.context.randomizePlayerControl(button);
    picked.push(select.value);
  }
  assert.deepEqual([...new Set(picked)], ALL_IDS, '随机能把免疫的熊选中，也不会漏掉任何人');
  assert.ok(picked.includes('vma'), '随机结果可以是持有熊的 vma');
  assert.equal(f.context.__changes.length, ALL_IDS.length, '每次随机都通知页面刷新');
});
