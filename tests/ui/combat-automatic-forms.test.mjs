import test from 'node:test';
import assert from 'node:assert/strict';
import { ui, actions } from '../../dist/js/tournament/runtime.js';
import { legacyRoleIdForAnimal } from '../../dist/js/tournament/animal-identity.js';
import { skillBattleFormMarkup, roosterCombatFormMarkup, roosterBattleFormMarkup, skunkDamageMarkup } from '../../dist/js/tournament/combat-skills.js';
import { playerCombatFormMarkup, flamingoCombatFormMarkup } from '../../dist/js/tournament/combat-registration.js';

Object.assign(actions, { legacyRoleIdForAnimal, escapeHTML: value => String(value ?? ''),
  isJudge: () => false, playerOptions: () => '<option value="opponent">真实对手</option>',
  playerName: value => value, isGodSkill: () => false, myPlayer: () => ({ id: 'owner' }),
  isArmorRequest: () => true, mergedArmorReports: values => values, armorReportSkillId: value => value.skillRequestId,
  skunkRoundKey: () => 'scope' });

for (const animal of ['dog', 'owl']) test(`${animal} closes its complete automated scope without a duplicate manual form`, () => {
  const skill = { id: 'copied-use', roleId: legacyRoleIdForAnimal('parrot'),
    playerId: 'owner', payload: { copiedRoleId: legacyRoleIdForAnimal(animal), gameRound: 5 } };
  const registration = { type: 'ingest_domain_registration', payload: { requestId: skill.id,
    metric: animal === 'dog' ? 'survival' : 'battles', windowClosed: true, verdict: 'satisfied' } };
  ui.room = { phase: 'postgame', current: { battleReports: [] }, formalCompanion: { registrations: [registration] } };
  for (const verdict of ['satisfied', 'no_trigger', 'not_applicable']) {
    registration.payload.verdict = verdict;
    const html = skillBattleFormMarkup(skill);
    assert.doesNotMatch(html, /<form|name="killable"|name="gameRound"/);
    assert.match(html, /已核对/);
  }
  for (const verdict of ['pending_evidence', 'conflict']) {
    registration.payload.verdict = verdict;
    assert.match(skillBattleFormMarkup(skill), /<form/, 'missing or disputed evidence retains real manual supplementation');
  }
  registration.payload.verdict = 'satisfied'; registration.payload.windowClosed = false;
  assert.match(skillBattleFormMarkup(skill), /<form/, 'one completed battle cannot close future rounds');
  registration.payload.windowClosed = true; registration.payload.requestId = 'native-use';
  assert.match(skillBattleFormMarkup(skill), /<form/, 'native completion never closes a copied declaration');
});

for (const [animal, metric, render] of [
  ['white-wolf', 'kills', playerCombatFormMarkup], ['spider', 'kills', playerCombatFormMarkup],
  ['flamingo', 'kills', flamingoCombatFormMarkup], ['rooster', 'ren', roosterCombatFormMarkup],
  ['rooster', 'courage', skill => roosterBattleFormMarkup(skill, [{ metric: 'armored_win', armor: 0, status: 'approved' }])],
  ['hedgehog', 'damage', () => skunkDamageMarkup()],
]) test(`${animal} ${metric} shows automatic completion while preserving missing-fact supplementation`, () => {
  const skill = { id: 'use', playerId: 'owner', roleId: legacyRoleIdForAnimal(animal), status: 'approved',
    payload: { targetId: 'target', targetIds: ['target'] } };
  const row = { type: 'ingest_domain_registration', payload: { requestId: skill.id, metric,
    windowClosed: true, verdict: 'satisfied' } };
  ui.skunkRoundCounts = new Map(); ui.room = { id: 'room', phase: 'postgame', roundNumber: 2,
    formalCompanion: { registrations: [row] }, players: [],
    current: { skills: [skill], rankings: ['owner'], battleReports: [], damageReports: [] } };
  for (const verdict of ['satisfied', 'no_trigger', 'not_applicable']) {
    row.payload.verdict = verdict;
    assert.doesNotMatch(render(skill), /<form/);
  }
  for (const verdict of ['pending_evidence', 'conflict']) {
    row.payload.verdict = verdict;
    assert.match(render(skill), /<form/);
  }
  row.payload.verdict = 'satisfied'; row.payload.windowClosed = false;
  assert.match(render(skill), /<form/);
});
