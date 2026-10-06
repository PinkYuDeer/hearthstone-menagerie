import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { projectRoom } from '../../lib/visibility.mjs';
import { ROLE_SKILL_STAGES, PASSIVE_ROLE_IDS } from '../../lib/skills.mjs';

const source = await readFile(new URL('../../dist/js/tournament.js', import.meta.url), 'utf8');
const stateHelpers = source.slice(source.indexOf('function skillUsage('), source.indexOf('function nextEliminationRank('));
const bindingHelper = source.slice(source.indexOf('function lineupBindingMarkup('), source.indexOf('function lineupMarkup('));
const roles = { 7: { id: 7, name: '鹦鹉' }, 6: { id: 6, name: '黄鼠狼' }, 19: { id: 19, name: '鸳鸯' }, 8: { id: 8, name: '兔子' } };

function fixture(copiedRole = 6) {
  return {
    phase: 'playing', roundNumber: 1, rounds: [],
    players: ['parrot', 'weasel', 'duck', 'partner', 'unrelated'].map(id => ({ id, name: id })),
    current: { picks: { parrot: 7, weasel: 6, duck: 19, partner: 8, unrelated: 1 }, rankings: [],
      skills: [{ id: 'copy', playerId: 'parrot', roleId: 7, kind: 'copy', status: 'approved', payload: { copiedRoleId: copiedRole, targetId: copiedRole === 6 ? 'weasel' : 'duck' } }] },
  };
}

function ui(room, viewer) {
  const view = projectRoom(room, viewer);
  const context = createContext({ room: view, roleById: id => roles[id], isGodSkill: skill => skill.actorType === 'god',
    isJudge: () => !!viewer.isJudge, myPlayer: () => view.players.find(player => player.id === viewer.playerId),
    isPassiveRole: id => PASSIVE_ROLE_IDS.includes(id), skillStages: id => ROLE_SKILL_STAGES[id] ?? [],
    skillPhase: () => ({ pregame: 'pre', playing: 'during', postgame: 'post' })[view.phase] ?? '',
    collaborationAcknowledgementMissing: () => [], requestSummary: request => request.id,
    playerName: id => view.players.find(player => player.id === id)?.name ?? '', escapeHTML: text => String(text),
  });
  runInContext(stateHelpers + bindingHelper, context);
  return context;
}

test('copied weasel is unnecessary during play in the owner, judge and unrelated player card views', () => {
  const room = fixture();
  for (const viewer of [{ playerId: 'parrot' }, { isJudge: true }, { playerId: 'unrelated' }]) {
    const context = ui(room, viewer), state = context.lineupSkillState('parrot', roles[7]);
    assert.equal(state.label, '无需发动');
    assert.equal(state.status === 'idle' || state.status === 'unused', false);
    assert.equal(state.effective.id, viewer.playerId === 'unrelated' ? 7 : 6, 'the copied identity remains private');
  }
});

test('copied weasel remains available after play and distinguishes waiting, pending and used declarations', () => {
  const room = fixture();
  room.phase = 'pregame';
  assert.equal(ui(room, { playerId: 'parrot' }).lineupSkillState('parrot', roles[7]).label, '无需发动');
  room.phase = 'postgame';
  assert.equal(ui(room, { playerId: 'parrot' }).lineupSkillState('parrot', roles[7]).label, '等待发动');
  const use = { id: 'weasel-use', playerId: 'parrot', roleId: 7, kind: 'use', status: 'pending', payload: { copiedRoleId: 6, targetId: 'partner' } };
  room.current.skills.push(use);
  assert.equal(ui(room, { playerId: 'parrot' }).lineupSkillState('parrot', roles[7]).label, '待裁判确认');
  use.status = 'approved';
  assert.equal(ui(room, { playerId: 'parrot' }).lineupSkillState('parrot', roles[7]).label, '已经发动');
});

test('a copied duck shows reciprocal partner badges immediately on use approval, even to a partner with private skill details redacted', () => {
  const room = fixture(19);
  room.phase = 'pregame';
  assert.equal(ui(room, { isJudge: true }).lineupBindingMarkup('parrot'), '', 'copy approval alone does not bind anyone');
  const use = { id: 'duck-use', playerId: 'parrot', roleId: 7, kind: 'use', status: 'pending', payload: { copiedRoleId: 19, targetId: 'partner' } };
  room.current.skills.push(use);
  assert.equal(ui(room, { playerId: 'partner' }).lineupBindingMarkup('partner'), '', 'pending declaration has no badge');
  use.status = 'approved';
  for (const viewer of [{ isJudge: true }, { playerId: 'parrot' }, { playerId: 'partner' }]) {
    const context = ui(room, viewer);
    assert.match(context.lineupBindingMarkup('parrot'), /绑定 · <strong>partner<\/strong>/);
    assert.match(context.lineupBindingMarkup('partner'), /绑定 · <strong>parrot<\/strong>/);
    assert.equal(context.lineupBindingMarkup('duck'), '', 'the copied animal source is not a binding endpoint');
  }
  const partner = ui(room, { playerId: 'partner' });
  assert.equal(partner.room.current.skills.find(request => request.id === use.id).visibility, 'status');
  assert.equal(ui(room, { playerId: 'unrelated' }).lineupBindingMarkup('parrot'), '');
  use.status = 'rejected';
  use.withdrawnAt = '2026-10-05T00:00:00.000Z';
  assert.equal(ui(room, { playerId: 'partner' }).lineupBindingMarkup('partner'), '', 'withdrawal removes both badges immediately');
});
