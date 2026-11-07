import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readTournamentSource();
function definition(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0);
  const next = source.slice(start + 1).search(/\n(?:async )?function /);
  return source.slice(source.lastIndexOf('\n', start) + 1, next < 0 ? source.length : start + next + 1);
}

test('dog report confirms no Ice Block in the form and persists that fact in the submitted command', async () => {
  const commands = [];
  const scope = {
    room: { current: {} }, roleForRequest: () => 27, escapeHTML: String,
    playerOptions: () => '<option value="p2">对手</option>', isJudge: () => false,
    syncSkillBattleForm() {}, clearFormDraft() {},
    act: async (type, payload) => { commands.push({ type, payload }); return true; },
  };
  runInNewContext(definition('skillBattleFormMarkup') + '\n' + definition('submitSkillBattle'), scope);
  assert.match(scope.skillBattleFormMarkup({ id: 'dog', playerId: 'p1', roleId: 27, payload: {} }), /无寒冰屏障，且处于可被击杀状态/);
  const form = { dataset: { skill: 'dog', effectiveRole: '27' }, reportValidity: () => true,
    elements: { killable: { checked: true }, survived: { checked: true } } };
  await scope.submitSkillBattle(form, new Map([['opponentId', 'p2'], ['gameRound', '10']]));
  assert.deepEqual(JSON.parse(JSON.stringify(commands)), [{ type: 'record_skill_battle', payload: {
    skillRequestId: 'dog', opponentId: 'p2', gameRound: 10, killable: true, survived: true, hasIceBlock: false,
  } }]);
});

test('1107 dog forms register health plus armor and threshold losses', async () => {
  const commands = [];
  const scope = {
    room: { current: { rulesVersion: '1107' } }, escapeHTML: String,
    playerOptions: () => '<option value="p2">对手</option>', isJudge: () => true,
    syncSkillBattleForm() {}, clearFormDraft() {},
    act: async (type, payload) => { commands.push({ type, payload }); return true; },
  };
  runInNewContext(definition('skillBattleFormMarkup') + '\n' + definition('submitSkillBattle'), scope);
  const markup = scope.skillBattleFormMarkup({ id: 'dog', playerId: 'p1', roleId: 27, payload: {} });
  assert.match(markup, /name="healthArmor"[^>]*max="14"/);
  assert.match(markup, /data-metric="threshold_loss"[\s\S]*name="cause"[\s\S]*value="ice_block"/);
  await scope.submitSkillBattle({ dataset: { skill: 'dog', effectiveRole: '27', metric: 'survival' }, reportValidity: () => true,
    elements: { killable: { checked: true }, survived: { checked: true }, healthArmor: {} } },
  new Map([['opponentId', 'p2'], ['gameRound', '10'], ['healthArmor', '12']]));
  await scope.submitSkillBattle({ dataset: { skill: 'dog', effectiveRole: '27', metric: 'threshold_loss' }, reportValidity: () => true,
    elements: { lostThreshold: { checked: true } } },
  new Map([['gameRound', '11'], ['cause', 'ice_block']]));
  assert.deepEqual(JSON.parse(JSON.stringify(commands)).map(command => command.payload), [
    { skillRequestId: 'dog', opponentId: 'p2', gameRound: 10, killable: true, survived: true, hasIceBlock: false, healthArmor: 12 },
    { skillRequestId: 'dog', gameRound: 11, metric: 'threshold_loss', cause: 'ice_block', lostThreshold: true },
  ]);
});
