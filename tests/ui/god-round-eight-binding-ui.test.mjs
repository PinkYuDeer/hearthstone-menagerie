import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readTournamentSource();
function definition(name) {
  const start = source.search(new RegExp(`function ${name}\\(`));
  assert.ok(start >= 0);
  const next = source.slice(start + 1).search(/\nfunction \w+\(/);
  return next < 0 ? source.slice(start) : source.slice(start, start + next + 1);
}
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
function fixture({ judge = true, formalCompanion, roundNumber = 1 } = {}) {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}`, number: index + 1 }));
  const role = { id: 12, name: '臭鼬', skill: '反弹', brief: '动物技能分反向' };
  const room = { phase: 'playing', roundNumber, players, god: { id: 'god', name: '裁判' }, formalCompanion,
    current: { god: { borrowedRoleId: 12, boundPlayerId: null }, picks: Object.fromEntries(players.map(player => [player.id, 2])),
      rankings: [null, null, null, null, null, null, null, 'p8'], eliminationRounds: { p8: 6 }, combatEvents: [], skills: [] } };
  const scope = { room, escapeHTML, godPanelAvailable: () => true, isJudge: () => judge, settlementRevealed: () => false,
    roleById: () => role, godEffectiveRole: () => role, godRequests: () => [], skillUsage: () => ({}),
    availableGodRoles: () => [], godSkillAllowed: () => false, isPassiveRole: () => false,
    pregameCueClass: () => '', postgameCueClass: () => '', godEffectStartRound: () => 9,
    skillDescriptionMarkup: () => '<p>反弹规则</p>', playerName: id => players.find(player => player.id === id)?.name || id,
    pendingSkills: () => [], collaborationMissing: () => [], awaitingTargets: () => [], missingEliminationPlayers: () => [] };
  runInNewContext([definition('playerOptions'), definition('godPanelMarkup'), definition('postgameBlockers')].join('\n'), scope);
  return { room, render: scope.godPanelMarkup, blockers: scope.postgameBlockers };
}

test('missing evidence offers all eight fallback options including players eliminated before turn eight', () => {
  for (const formalCompanion of [undefined, { enabled: true, acceptedSources: 0 }, { enabled: true, simulated: true, acceptedSources: 1 }]) {
    const f = fixture({ formalCompanion }), html = f.render();
    const form = html.match(/<form id="god-bind-form"[\s\S]*?<\/form>/)?.[0];
    assert.ok(form);
    assert.match(form, /完整八人排名的最后一名.*已淘汰/s);
    assert.match(form, /<option value="p8"[^>]*>选手8<\/option>/);
    assert.equal((form.match(/<option value="p\d"/g) || []).length, 8);
    assert.match(form, />补录共生者<\/button>/);
    assert.doesNotMatch(html, /god-binding-automatic|仍在场的最后一名|场上末位/);
    assert.match(html, /第 9 回合起生效/);
  }
});

test('captured room waits for automatic binding and keeps a collapsed evidence-gap fallback', () => {
  const f = fixture({ formalCompanion: { enabled: true, acceptedSources: 1 } }), html = f.render();
  assert.match(html, /god-binding-automatic[\s\S]*服务器将根据首局第 8 回合开始时的完整八人排名自动绑定.*包含已淘汰选手，无需主动确认/);
  assert.match(html, /<details class="god-binding-fallback"><summary>采集证据不足时由裁判补录<\/summary><form id="god-bind-form"/);
  assert.doesNotMatch(html, /<details class="god-binding-fallback"[^>]*\bopen/);
  assert.match(f.blockers().join(' '), /等待服务器.*完整八人排名自动绑定共生者.*证据不足时可由裁判补录/);
  f.room.current.god.bindingNotRequired = true;
  assert.doesNotMatch(f.render(), /god-bind-form|god-binding-automatic/);
  assert.match(f.render(), /本局提前结束，无需绑定/);
  assert.doesNotMatch(f.blockers().join(' '), /绑定共生者/);
  delete f.room.current.god.bindingNotRequired;
  f.room.current.god.boundPlayerId = 'p8';
  const bound = f.render();
  assert.match(bound, /本局共生者<\/span><strong>选手8<\/strong>/);
  assert.doesNotMatch(bound, /god-bind-form|god-binding-automatic/);
});

test('player perspective keeps the unrevealed binding private and later rounds omit turn-eight controls', () => {
  const player = fixture({ judge: false }).render();
  assert.match(player, /进入本局结算后揭晓/);
  assert.doesNotMatch(player, /选手8|god-bind-form|完整八人末位/);
  const later = fixture({ roundNumber: 2 }).render();
  assert.match(later, /第二局起赛前自动绑定累计总积分末位/);
  assert.doesNotMatch(later, /god-bind-form|god-binding-automatic/);
});

test('homepage, manual and the God catalog seed agree on automatic complete-roster binding', () => {
  for (const file of ['index.html', 'manual.html', 'js/roles.js']) {
    const text = readFileSync(new URL('../../dist/' + file, import.meta.url), 'utf8');
    assert.match(text, /第 8 回合开始时，服务器根据完整八人排名自动绑定最后一名，包含此前已淘汰的选手，无需主动确认/);
    assert.match(text, /缺少可靠采集证据时由裁判补录/);
    assert.match(text, /第 9 回合起/);
    assert.doesNotMatch(text, /按仍在场的即时排名绑定|裁判只登记仍在场的末位选手/);
  }
});
