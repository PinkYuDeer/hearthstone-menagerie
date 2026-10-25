import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
function definition(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0);
  const tail = source.slice(start), next = tail.slice(1).search(/\n(?:async )?function \w+\(/);
  return next < 0 ? tail : tail.slice(0, next + 1);
}
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const skill = (id, roleId, playerId = 'me', god = false) => ({ id, roleId, playerId, kind: 'use', status: 'approved', visibility: 'full', payload: {}, ...(god ? { actorType: 'god' } : {}) });
const check = (skillRequestId, patch = {}) => ({ skillRequestId, participantId: 'me', playerId: 'me', roleId: 24, kind: 'player', status: 'waiting', required: true, hasTrigger: false, ...patch });
function fixture({ judge = false, phase = 'postgame', checks = [] } = {}) {
  const room = { phase, roundNumber: 2, current: { skills: [skill('native', 24), skill('copy', 7), skill('spider', 18), skill('god', 24, 'host', true)], combatEvents: [], combatReports: [], postgamePreparation: { combatChecks: checks }, rankings: Array(8).fill(null), god: {} } };
  const scope = createContext({ room, escapeHTML, isJudge: () => judge, myPlayer: () => ({ id: 'me' }), isGodSkill: request => request.actorType === 'god',
    playerName: id => ({ me: '雄鸡#1234', other: '存活者#2345', victim: '出局者#3456', host: '共生者#4567' }[id] || id), skillActorName: request => request.actorType === 'god' ? '上帝共生' : request.id,
    pendingSkills: () => [], collaborationMissing: () => [], awaitingTargets: () => [], missingEliminationPlayers: () => [],
  });
  runInContext(['postgameCombatChecksMarkup', 'postgameBlockers', 'postgameAttentionMarkup'].map(definition).join('\n'), scope);
  return { scope, room, html: () => scope.postgameCombatChecksMarkup() };
}

test('Ren final check displays the full-round surviving roster and uses the independent copied skill ID', () => {
  const f = fixture({ checks: [check('copy', { hasTrigger: true, trigger: { gameRound: 10, killerId: 'me', victimId: 'victim', alivePlayerIds: ['me', 'other'] } })] });
  const html = f.html();
  assert.match(html, /第 10 回合 · 雄鸡#1234 击杀 出局者#3456/);
  assert.match(html, /该回合结束后仍存活：雄鸡#1234、存活者#2345/);
  assert.match(html, /data-action="submit-postgame-combat-check" data-request="copy" data-no-trigger="false"/);
  assert.doesNotMatch(html, /data-action="open-skill"/);
});

test('spider no-trigger submission and its pending confirmation are explicit', () => {
  const own = check('spider', { roleId: 18 }), f = fixture({ checks: [own] });
  assert.match(f.html(), /蜘蛛 · 投毒/);
  assert.match(f.html(), /data-no-trigger="true"/);
  assert.match(f.html(), /本局未触发，提交确认/);
  own.status = 'pending'; own.noTrigger = true;
  assert.match(f.html(), /本局未触发。/);
  assert.doesNotMatch(f.html(), /data-action="approve-postgame-combat-check"/);
  const referee = fixture({ judge: true, checks: [own] }).html();
  assert.match(referee, /data-action="approve-postgame-combat-check"/);
  assert.match(referee, /确认未触发/);
  assert.match(referee, /退回重填/);
});

test('pending kill facts disable final submission and obsolete final checks ask for a new review', () => {
  const f = fixture({ checks: [check('native', { hasPendingCombat: true, stale: true })] });
  const html = f.html();
  assert.match(html, /data-no-trigger="true" data-submit disabled/);
  assert.match(html, /击杀登记等待裁判确认/);
  assert.match(html, /登记或目标已修改，请重新核对/);
});

test('private final checks remain limited to their owner and judges, including legacy settlement repair', () => {
  const checks = [check('native'), check('spider', { playerId: 'other', participantId: 'other', roleId: 18 }), check('god', { kind: 'god', playerId: 'host', participantId: 'god' })];
  const own = fixture({ phase: 'settlement', checks }).html();
  assert.match(own, /postgame-combat-native/);
  assert.doesNotMatch(own, /postgame-combat-spider|postgame-combat-god|上帝共生/);
  const referee = fixture({ judge: true, phase: 'settlement', checks }).html();
  assert.match(referee, /postgame-combat-god/);
  assert.match(referee, /确认本局未触发/);
  assert.equal(fixture({ phase: 'playing', checks }).html(), '');
});

test('unregistered or pending final checks block the ordinary skip path in the referee UI', () => {
  const f = fixture({ judge: true, checks: [check('native'), check('spider', { status: 'pending' })] });
  f.room.current.rankings = Array.from({ length: 8 }, (_, i) => `p${i}`);
  assert.deepEqual(Array.from(f.scope.postgameBlockers()), ['1 项局后击杀结果尚未登记', '1 项局后击杀结果等待裁判确认']);
  f.scope.postgameAttention = () => ({ id: 'me', kind: 'player', status: 'waiting', required: true });
  assert.match(f.scope.postgameAttentionMarkup(), /前往登记结果/);
  assert.match(f.scope.postgameAttentionMarkup(), /data-action="view-postgame-combat"/);
});

test('armor declaration keeps the champion waiting after Ren is confirmed and points to the armor form', () => {
  const f = fixture({ checks: [check('native', { status: 'approved' })] });
  f.room.current.rankings = Array.from({ length: 8 }, (_, i) => `p${i}`);
  f.room.current.postgamePreparation.armorChecks = [{ skillRequestId: 'native', participantId: 'me', playerId: 'me', kind: 'player', required: true, status: 'waiting' }];
  assert.deepEqual(Array.from(f.scope.postgameBlockers()), ['1 项夺冠护甲状态尚未登记']);
  f.scope.postgameAttention = () => ({ id: 'me', kind: 'player', status: 'waiting', required: true });
  assert.match(f.scope.postgameAttentionMarkup(), /有甲或无甲/);
  assert.match(f.scope.postgameAttentionMarkup(), /data-action="view-postgame-armor"/);
});

test('final-check controls send the declared result and judge decision to their own skill', async () => {
  const calls = [], scope = createContext({ isJudge: () => false, async act(type, payload) { calls.push({ type, payload: JSON.parse(JSON.stringify(payload)) }); } });
  const start = source.indexOf("  if(action==='submit-postgame-combat-check')"), end = source.indexOf("  if(action==='demo_exit')", start);
  assert.ok(start > 0 && end > start);
  runInContext(`async function click(button){const action=button.dataset.action;${source.slice(start, end)}}`, scope);
  await scope.click({ dataset: { action: 'submit-postgame-combat-check', request: 'copy', noTrigger: 'false' } });
  await scope.click({ dataset: { action: 'submit-postgame-combat-check', request: 'spider', noTrigger: 'true' } });
  await scope.click({ dataset: { action: 'approve-postgame-combat-check', request: 'spider' } });
  await scope.click({ dataset: { action: 'reject-postgame-combat-check', request: 'copy' } });
  assert.deepEqual(calls.slice(0, 2), [
    { type: 'submit_postgame_combat_check', payload: { skillRequestId: 'copy', noTrigger: false } },
    { type: 'submit_postgame_combat_check', payload: { skillRequestId: 'spider', noTrigger: true } },
  ]);
  assert.equal(calls[2].type, 'resolve_postgame_combat_check'); assert.equal(calls[2].payload.approved, true);
  assert.equal(calls[3].payload.skillRequestId, 'copy'); assert.equal(calls[3].payload.approved, false);
});

test('the shared role descriptions specify postgame confirmation and round-end survivors', () => {
  const scope = createContext({ window: {} });
  runInContext(readFileSync(new URL('../../dist/js/roles.js', import.meta.url), 'utf8'), scope);
  const roles = scope.window.ZOO_ROLES, rooster = roles.find(role => role.id === 24), spider = roles.find(role => role.id === 18);
  assert.match(rooster.rules, /首次淘汰对手的回合结束后.*同回合出局者不计/);
  assert.match(rooster.note, /局后技能阶段登记/);
  assert.match(spider.note, /局后技能阶段登记/);
  assert.match(spider.interactions.join(' '), /鹦鹉「复制」取得投毒时，也需单独登记确认/);
});

test('judges can retract poison kills and all deaths affecting Ren survivors during settlement repair', () => {
  const f = fixture({ judge: true, phase: 'settlement' });
  f.room.current.skills = [skill('poison', 18)];
  f.room.current.skills[0].payload.targetId = 'victim';
  f.room.current.combatEvents = [
    { id: 'poisoned', killerId: 'other', victimId: 'victim', gameRound: 10 },
    { id: 'other-death', killerId: 'other', victimId: 'host', gameRound: 10 },
  ];
  f.scope.playerCombatFormMarkup = request => `<form data-skill="${request.id}"></form>`;
  f.scope.playerOptions = () => '';
  runInContext(definition('combatMarkup'), f.scope);
  const poisonOnly = f.scope.combatMarkup();
  assert.match(poisonOnly, /data-action="remove-combat" data-event="poisoned"/);
  assert.doesNotMatch(poisonOnly, /data-action="remove-combat" data-event="other-death"/);
  f.room.current.skills.push(skill('rooster', 24));
  const rooster = f.scope.combatMarkup();
  assert.match(rooster, /data-action="remove-combat" data-event="other-death"/);
  assert.match(rooster, /id="combat-form"/, 'judge can correct deaths by other players that change the round-end roster');
  f.room.current.skills = [];
  assert.doesNotMatch(f.scope.combatMarkup(), /data-action="remove-combat"/);
});
