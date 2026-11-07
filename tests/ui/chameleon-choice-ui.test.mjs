import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';

const source = readTournamentSource();
function definition(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, name);
  const next = source.slice(start + 1).search(/\n(?:async )?function /);
  return source.slice(source.lastIndexOf('\n', start) + 1, next < 0 ? source.length : start + next + 1);
}

const roles = { 3: { id: 3, name: '鼠鼠', skill: '交换', brief: '交换名次积分' }, 5: { id: 5, name: '乌龟', skill: '玄甲', brief: '减半' },
  24: { id: 24, name: '雄鸡', skill: '五德', brief: '五德' }, 34: { id: 34, name: '变色龙', skill: '伪装', brief: '伪装' } };

function scope({ judge = false, me = 'p1', chameleon }) {
  const commands = [];
  const value = {
    room: { phase: 'pregame', roundNumber: 2, god: { id: 'god-seat', name: '上帝' }, current: { picks: { p1: 34, p2: 3 }, chameleon } },
    busy: false, isJudge: () => judge, myPlayer: () => (me ? { id: me } : null), roleById: id => roles[id], escapeHTML: String,
    playerName: id => `选手${id.slice(1)}`, animalKeyForRole: id => ({ 3: 'mouse', 5: 'turtle', 24: 'rooster', 34: 'chameleon' })[Number(id)] ?? null,
    act: async (type, payload, message) => { commands.push({ type, payload, message }); return true; },
  };
  runInNewContext(['chameleonForm', 'abilityRoleId', 'disguisedRole', 'chameleonPanelMarkup', 'chooseChameleonForm'].map(definition).join('\n'), value);
  return { value, commands };
}

const drawn = { p1: { ownerId: 'p1', actorType: 'player', options: [24, 3, 5], chosenRoleId: null, status: 'drawn' } };

test('the holder chooses one of the three locked options; other players see nothing', async () => {
  const { value, commands } = scope({ chameleon: drawn });
  const markup = value.chameleonPanelMarkup();
  assert.equal((markup.match(/data-action="choose-chameleon"/g) || []).length, 3);
  assert.match(markup, /雄鸡 · 五德[\s\S]*鼠鼠 · 交换[\s\S]*乌龟 · 玄甲/);
  assert.match(markup, /刷新、重连不会重投/);
  assert.doesNotMatch(markup, / disabled>/);
  await value.chooseChameleonForm({ dataset: { owner: 'p1', role: '24' } });
  assert.deepEqual(JSON.parse(JSON.stringify(commands)), [{ type: 'choose_chameleon_form', payload: { roleId: 24 }, message: '已提交伪装选择，等待裁判确认' }]);
  assert.equal(scope({ me: 'p2', chameleon: {} }).value.chameleonPanelMarkup(), '');
  assert.equal(value.abilityRoleId('p1'), 34, 'undecided chameleon has no form yet');
});

test('the judge sees every draw, confirms a pending choice or picks on the holder\'s behalf, including God\'s', async () => {
  const chameleon = { p1: { ...drawn.p1, chosenRoleId: 3, status: 'pending' },
    'god-seat': { ownerId: 'god-seat', actorType: 'god', options: [5, 24, 3], chosenRoleId: null, status: 'drawn' } };
  const { value, commands } = scope({ judge: true, me: null, chameleon });
  const markup = value.chameleonPanelMarkup();
  assert.match(markup, /选手1 · 变色龙「伪装」[\s\S]*已选择 鼠鼠，等待裁判确认/);
  assert.match(markup, /确认此选择/);
  assert.match(markup, /上帝 · 上帝 · 变色龙「伪装」/);
  assert.match(markup, /data-owner="god-seat" data-role="5" data-god="true"/);
  await value.chooseChameleonForm({ dataset: { owner: 'p1', role: '3' } });
  await value.chooseChameleonForm({ dataset: { owner: 'god-seat', role: '24', god: 'true' } });
  assert.deepEqual(JSON.parse(JSON.stringify(commands)).map(command => command.payload), [{ playerId: 'p1', roleId: 3 }, { god: true, roleId: 24 }]);
});

test('a confirmed disguise locks the holder\'s buttons and resolves the acting role', () => {
  const chameleon = { p1: { ...drawn.p1, chosenRoleId: 24, status: 'confirmed' } };
  const { value } = scope({ chameleon });
  const markup = value.chameleonPanelMarkup();
  assert.match(markup, /已确认伪装为 雄鸡/);
  assert.equal((markup.match(/ disabled>/g) || []).length, 3);
  assert.equal(value.abilityRoleId('p1'), 24);
  assert.equal(value.disguisedRole('p1', roles[34]).name, '雄鸡');
  assert.equal(value.disguisedRole('p2', roles[3]).name, '鼠鼠');
  value.room.phase = 'playing';
  assert.equal(value.chameleonPanelMarkup(), '', 'the choice closes when play starts');
});
