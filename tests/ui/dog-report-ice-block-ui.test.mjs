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
