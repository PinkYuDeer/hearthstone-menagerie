import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
function definition(name) {
  const position = source.indexOf(`function ${name}(`);
  assert.ok(position >= 0, `${name} is implemented`);
  const start = source.lastIndexOf('\n', position) + 1;
  const next = source.slice(start + 1).search(/\n(?:(?:async )?function \w+\(|document\.addEventListener\()/);
  return next < 0 ? source.slice(start) : source.slice(start, start + next + 1);
}
const definitions = [
  'canEditSkillDeclaration', 'judgeSkillFields', 'readSkillPayload', 'readSkillRevisionPayload', 'skillChoiceMarkup', 'syncPredictions',
].map(definition).join('\n');

class FormDataFixture {
  constructor(form) { this.entries = form.entries; }
  get(name) { return this.entries.find(([key]) => key === name)?.[1] ?? null; }
  [Symbol.iterator]() { return this.entries[Symbol.iterator](); }
}
class FormFixture {
  constructor(entries, role = 13, groups = []) {
    this.entries = Object.entries(entries);
    this.dataset = { effectiveRole: String(role), originalRole: String(role) };
    this.groups = groups;
    this.elements = {};
  }
  querySelectorAll(selector) { return selector === '[data-poison-hit]' ? this.groups : []; }
}
function fixture({ judge = true } = {}) {
  const room = {
    phase: 'playing', roundNumber: 4,
    players: [{ id: 'p1', name: '一号' }, { id: 'p2', name: '二号' }, { id: 'p3', name: '三号' }],
    current: { skills: [] },
  };
  const scope = {
    room, roles: [{ id: 13, name: '蝮蛇', skill: '毒液' }, { id: 18, name: '黄鼠狼', skill: '毒击' }],
    isJudge: () => judge,
    roleById: id => scope.roles.find(role => role.id === Number(id)),
    isGodSkill: () => false,
    playerName: id => room.players.find(player => player.id === id)?.name || '未指定',
    peacockTribes: payload => payload.tribes || [],
    signed: value => String(value),
    escapeHTML: value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])),
    playerOptions: () => '',
    skillTargetPlayerOptions: (_role, _payload, selected, _exclude, empty) => `<option value="">${empty}</option><option value="p1"${selected === 'p1' ? ' selected' : ''}>一号</option><option value="p2"${selected === 'p2' ? ' selected' : ''}>二号</option><option value="p3"${selected === 'p3' ? ' selected' : ''}>三号</option>`,
    skillFields: () => '<p>generic fields</p>',
  };
  scope.FormData = FormDataFixture; runInContext(definitions, createContext(scope));
  return { scope, room };
}

test('裁判可在对局中编辑自动结算技能的目标，普通玩家与被动技能没有编辑入口', () => {
  const f = fixture();
  const scoreOnly = { id: 'score', status: 'approved', automatic: true, automaticReason: 'score_only', roleId: 18, playerId: 'p1', payload: { targetId: 'p2' } };
  const passive = { id: 'passive', status: 'approved', automatic: true, automaticReason: 'elimination_passive', roleId: 11, playerId: 'p1', payload: { targetId: 'p2' } };
  assert.equal(f.scope.canEditSkillDeclaration(scoreOnly), true);
  assert.match(f.scope.skillChoiceMarkup(scoreOnly), /data-edit-skill="1"/);
  assert.doesNotMatch(f.scope.skillChoiceMarkup(passive), /data-edit-skill/);
  f.scope.isJudge = () => false;
  assert.equal(f.scope.canEditSkillDeclaration(scoreOnly), false);
  assert.doesNotMatch(f.scope.skillChoiceMarkup(scoreOnly), /data-edit-skill/);
});

test('蝮蛇裁判编辑器按组保留回合、名次和实际目标', () => {
  const f = fixture();
  const request = { id: 'viper', status: 'approved', roleId: 13, playerId: 'p1', payload: { hits: [
    { gameRound: 6, targetRank: 3, targetId: 'p2' },
    { gameRound: 9, targetRank: 1, targetId: 'p3' },
  ] } };
  const html = f.scope.judgeSkillFields(request, 13);
  assert.equal((html.match(/data-poison-hit=/g) || []).length, 2);
  assert.match(html, /name="poisonRound0"[^>]+value="6"/);
  assert.match(html, /name="poisonRank1"[^>]+value="1"/);
  assert.match(html, /name="poisonTarget0"[^>]+required/);
  const groups = [{}, {}];
  const form = new FormFixture({ poisonRound0: '7', poisonRank0: '4', poisonTarget0: 'p3', poisonRound1: '10', poisonRank1: '2', poisonTarget1: 'p2' }, 13, groups);
  assert.deepEqual(JSON.parse(JSON.stringify(f.scope.readSkillRevisionPayload(form))), { hits: [
    { gameRound: 7, targetRank: 4, targetId: 'p3' },
    { gameRound: 10, targetRank: 2, targetId: 'p2' },
  ] });
});

test('修订鹦鹉复制技能时只提交实际字段，不覆盖复制身份', () => {
  const f = fixture();
  const form = new FormFixture({ targetId: 'p3', mode: 'use', copiedRoleId: '13', effectiveRound: '8' }, 18);
  form.dataset.originalRole = '7';
  assert.deepEqual(JSON.parse(JSON.stringify(f.scope.readSkillRevisionPayload(form))), { targetId: 'p3', effectiveRound: 8 });
});


test('猴子赛前登记与裁判修订保留八人完整竞猜，去除旧冠亚字段', () => {
  const f = fixture();
  f.room.phase = 'pregame';
  f.room.players = Array.from({length: 8}, (_, i) => ({id: `p${i+1}`, name: `选手${i+1}`}));
  const entries = Object.fromEntries(f.room.players.flatMap((player, i) => [[`predictionPlayer${i}`, player.id], [`predictionRank${i}`, String(8-i)]]));
  const form = new FormFixture(entries, 14);
  const payload = JSON.parse(JSON.stringify(f.scope.readSkillRevisionPayload(form)));
  assert.equal(payload.predictions.length, 8);
  assert.deepEqual(payload.predictions.map(item => item.rank), [8,7,6,5,4,3,2,1]);
  assert.equal(payload.winnerId, undefined); assert.equal(payload.lastId, undefined);
  const request = {id:'monkey', roleId:14, playerId:'p1', status:'approved', automatic:true, automaticReason:'score_only', payload:{...payload, winnerId:'p1', lastId:'p8'}};
  const html = f.scope.skillChoiceMarkup(request);
  for(const item of payload.predictions) assert.ok(html.includes(`${f.scope.playerName(item.playerId)}→第 ${item.rank} 名`));
  assert.match(html, /data-edit-skill="1"/); assert.doesNotMatch(html, /猜吃鸡|猜第八/);
});

test('猴子修订对重复名次阻止保存，释放名次后恢复可选', () => {
  const f = fixture();
  const fields = Array.from({length:8}, (_, i) => ({value:String(i+1), options:Array.from({length:8}, (_, r)=>({value:String(r+1), disabled:false})), setCustomValidity(value){this.error=value;}}));
  const form = {querySelectorAll:()=>fields};
  fields[1].value='1'; f.scope.syncPredictions(form);
  assert.ok(fields[0].error); assert.ok(fields[1].error);
  fields[1].value='2'; f.scope.syncPredictions(form);
  assert.ok(fields.every(field=>!field.error));
  assert.equal(fields[0].options[0].disabled, false);assert.equal(fields[0].options[1].disabled, true);
});
