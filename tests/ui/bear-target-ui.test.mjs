import { readTournamentSource } from '../helpers/tournament-source.mjs';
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
const functions = ['playerOptions', 'skillTargetEffectRound', 'skillTargetPlayerOptions', 'skillTargetAttributes',
  'syncSkillTargetChoices', 'targetField', 'eagleArmorFields', 'demoRabbitRoundBounds', 'skillFields'].map(definition).join('\n');
const values = html => [...html.matchAll(/<option value="([^"]+)"/g)].map(match => match[1]);
const selects = html => [...html.matchAll(/<select\b[^>]*>([\s\S]*?)<\/select>/g)].map(match => match[1]);
const escapeHTML = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
function fixture({ phase = 'pregame', projection = true } = {}) {
  const players = ['self', 'bear', 'copied-bear', 'god-host', 'a', 'b', 'c', 'd'].map(id => ({ id, name: id }));
  const room = { players, phase, roundNumber: 1, workflowVersion: 2, current: {
    picks: Object.fromEntries(players.map(player => [player.id, player.id === 'bear' ? 11 : player.id === 'copied-bear' ? 7 : 19])),
    rankings: [], skills: [], eliminationRounds: {},
    ...(projection ? { skillTargetImmunity: [{ playerId: 'bear', fromRound: 1 }, { playerId: 'copied-bear', fromRound: 1 }, { playerId: 'god-host', fromRound: 9 }] } : {})
  } };
  const enhanced = [], synchronized = [];
  const context = createContext({ room, window: {}, escapeHTML, myPlayer: () => players[0],
    syncWolfTargets: form => synchronized.push(form), enhancePlayerPickers: form => enhanced.push(form) });
  runInContext(functions, context);
  return { room, context, enhanced, synchronized };
}

test('every directed animal target picker excludes native and known copied bears, including before game start', () => {
  for (const phase of ['pregame', 'playing']) {
    const f = fixture({ phase });
    // 狮子只登记发动回合，裁决对象取生效回合最后一个真实出局者（project/docs/product/formal-animal-coverage.md:32；
    // lib/formal-animal-automation.mjs:70 的声明表单只有 gameRound），表单里没有任何目标候选。
    for (const review of [true, false]) assert.equal(selects(f.context.skillFields(1, {}, review, 'self')).length, 0, `lion role 1 has no target picker, review ${review}`);
    for (const roleId of [3, 4, 6, 10, 12, 17, 18, 19, 25]) {
      const fields = selects(f.context.skillFields(roleId, {}, true, 'self'));
      assert.equal(fields.length, roleId === 17 ? 3 : 1, `role ${roleId} actual target fields`);
      for (const field of fields) {
        assert.ok(values(field).includes('a'));
        assert.ok(!values(field).includes('bear'), `role ${roleId} excludes native bear`);
        assert.ok(!values(field).includes('copied-bear'), `role ${roleId} excludes known copied bear`);
      }
    }
    // 毒液补录的是“指定回合当时第几名”这一事实，候选名单保留受到免疫的选手。
    const viper = selects(f.context.skillFields(13, {}, true, 'self'));
    assert.equal(viper.length, phase === 'pregame' ? 0 : 1, 'role 13 actual target fields');
    for (const field of viper) for (const id of ['a', 'bear', 'copied-bear']) assert.ok(values(field).includes(id), `role 13 keeps ${id}`);
  }
});

test('global upgrade effects and automatic turtle/pangolin effects do not offer individual targets', () => {
  const f = fixture();
  for (const roleId of [5, 8, 9, 15, 16]) assert.equal(selects(f.context.skillFields(roleId)).length, 0, `role ${roleId} has no individual target picker`);
});

test('first-game God bear protects from round nine without blocking an earlier effect', () => {
  const f = fixture();
  for (const roleId of [10]) {
    assert.ok(values(f.context.skillTargetPlayerOptions(roleId, { effectiveRound: 8 })).includes('god-host'));
    assert.ok(!values(f.context.skillTargetPlayerOptions(roleId, { effectiveRound: 9 })).includes('god-host'));
    // 狐狸把实际对手交给生效轮自动绑定（lib/formal-animal-automation.mjs:80 的声明表单只有两个回合字段），
    // 本人表单不渲染目标候选；裁判核对视角才出现目标下拉，其默认生效回合为第 9 回合。
    assert.equal(selects(f.context.skillFields(roleId)).length, 0, 'the player form declares only the effective round');
    const review = f.context.skillFields(roleId, {}, true, 'self');
    assert.equal(review.match(/name="effectiveRound"[^>]*value="(\d+)"/)[1], '9', 'the review form displays round nine by default');
    assert.ok(!values(selects(review)[0]).includes('god-host'), 'the rendered candidates match the displayed round');
  }
  for (const roleId of [1, 16, 17, 18]) {
    assert.ok(values(f.context.skillTargetPlayerOptions(roleId, { gameRound: 8 })).includes('god-host'));
    assert.ok(!values(f.context.skillTargetPlayerOptions(roleId, { gameRound: 9 })).includes('god-host'));
  }
  // 毒液只按名次补录事实，免疫窗口不能把候选人删掉。
  for (const gameRound of [8, 9]) assert.ok(values(f.context.skillTargetPlayerOptions(13, { gameRound })).includes('god-host'), `viper keeps the protected player at round ${gameRound}`);
  for (const roleId of [3, 4, 6, 19]) assert.ok(!values(f.context.skillTargetPlayerOptions(roleId)).includes('god-host'));
});

test('viper target confirmation offers every seated player so the judge can record the real rank holder', () => {
  const f = fixture({ phase: 'playing' });
  const all = ['self', 'bear', 'copied-bear', 'god-host', 'a', 'b', 'c', 'd'];
  for (const gameRound of [1, 8, 9, 12]) assert.deepEqual(values(f.context.skillTargetPlayerOptions(13, { gameRound })), all, `round ${gameRound} keeps every player`);
  assert.deepEqual(values(selects(f.context.skillFields(13, {}, true))[0]), all, 'the judge review picker keeps every player');
  const dialog = definition('openViperTargetDialog');
  assert.match(dialog, /skillTargetPlayerOptions\(13,hit,/);
  assert.match(dialog, /候选名单包含全部在场选手/);
});

test('parrot copying, monkey predictions and generic fact recording retain bear choices', () => {
  const f = fixture();
  assert.ok(values(selects(f.context.skillFields(7))[0]).includes('bear'));
  const monkey = f.context.skillFields(14);
  const ids = [...monkey.matchAll(/<input\b[^>]*name="predictionPlayer\d+"[^>]*value="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, 8);
  for (const id of ['bear', 'copied-bear', 'god-host']) assert.ok(ids.includes(id));
  for (const id of ['bear', 'copied-bear', 'god-host']) assert.ok(values(f.context.playerOptions()).includes(id));
});

test('legacy projections only infer public native bear immunity and never private copied abilities', () => {
  const f = fixture({ projection: false });
  const candidates = values(f.context.skillTargetPlayerOptions(19));
  assert.ok(!candidates.includes('bear'));
  assert.ok(candidates.includes('copied-bear'));
  assert.ok(candidates.includes('god-host'));
});

test('changing the effect round rebuilds candidates and clears a now-immune choice before random selection', () => {
  const f = fixture();
  const field = { dataset: { skillTargetRole: '10', targetExclude: 'self', targetPlaceholder: '选择技能目标', targetEffectiveRound: '8' }, value: 'god-host', options: [] };
  Object.defineProperty(field, 'innerHTML', { set(html) { this.options = values(html).map(value => ({ value })); } });
  const round = { value: '8' }, form = {
    elements: { namedItem(name) { return name === 'effectiveRound' ? round : null; } },
    querySelectorAll(selector) { assert.equal(selector, '[data-skill-target-role]'); return [field]; }
  };
  f.context.syncSkillTargetChoices(form);
  assert.equal(field.value, 'god-host');
  round.value = '9'; f.context.syncSkillTargetChoices(form);
  assert.equal(field.value, '');
  assert.ok(!field.options.some(option => ['bear', 'copied-bear', 'god-host', 'self'].includes(option.value)));
  round.value = '8'; f.context.syncSkillTargetChoices(form);
  assert.ok(field.options.some(option => option.value === 'god-host'));
  assert.equal(field.value, '');
  assert.equal(f.enhanced.length, 3);
  assert.equal(f.synchronized.length, 3);
});

test('wolf random controls sample only the filtered target options', () => {
  const f = fixture();
  runInContext(readFileSync(new URL('../../dist/js/random-player-selection.js', import.meta.url), 'utf8'), f.context);
  const candidates = selects(f.context.skillFields(17, {}, false, 'self')).map(values);
  const selected = Array.from(f.context.window.ZooPlayerRandom.distinct(candidates));
  assert.equal(new Set(selected).size, 3);
  assert.ok(selected.every(id => !['self', 'bear', 'copied-bear'].includes(id)));
});
