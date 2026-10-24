import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { projectRoom } from '../../lib/visibility.mjs';
import { ROLE_SKILL_STAGES, PASSIVE_ROLE_IDS } from '../../lib/skills.mjs';

const source = readTournamentSource();
const stateHelpers = source.slice(source.indexOf('function skillUsage('), source.indexOf('function nextEliminationRank('));
const bindingHelper = source.slice(source.indexOf('function lineupBindingMarkup('), source.indexOf('function lineupMarkup('));
const historyHelper = source.slice(source.indexOf('function roundAnimalInfo('), source.indexOf('function animalHistoryMarkup('));
const lineupHelper = source.slice(source.indexOf('function lineupMarkup('), source.indexOf('function draftAnimalMarkup('));
const rolesScope = { window: {} };
runInContext(await readFile(new URL('../../dist/js/roles.js', import.meta.url), 'utf8'), createContext(rolesScope));
const roles = Object.fromEntries(rolesScope.window.ZOO_ROLES.map(role => [role.id, role]));

function fixture(copiedRole = 6) {
  return {
    phase: 'playing', roundNumber: 1, rounds: [],
    players: ['parrot', 'weasel', 'duck', 'partner', 'unrelated'].map((id, index) => ({ id, name: id, number: index + 1 })),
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
    isGodId: () => false, settlementRevealed: () => view.phase === 'settlement',
    nextEliminationRank: () => 8, canRecordElimination: () => false,
    arenaPinnedFlips: new Set(), arenaHoveredFlips: new Set(), eliminationRecording: null,
    playerNameMarkup: player => `<strong>${player.name}</strong>`, pregameCueClass: () => '',
  });
  runInContext(stateHelpers + bindingHelper + historyHelper + lineupHelper, context);
  return context;
}

test('copied weasel is unnecessary during play in the owner, judge and unrelated player card views', () => {
  const room = fixture();
  for (const viewer of [{ playerId: 'parrot' }, { isJudge: true }, { playerId: 'unrelated' }]) {
    const context = ui(room, viewer), state = context.lineupSkillState('parrot', roles[7]);
    assert.equal(state.label, '无需发动');
    assert.equal(state.status === 'idle' || state.status === 'unused', false);
    assert.equal(state.effective.id, 6, 'the copied animal is public independently of its use declaration');
  }
});

test('a public copied animal appears on both lineup faces and in current-round history without revealing its declaration', () => {
  const room = fixture(25);
  room.current.skills.push({ id: 'use', playerId: 'parrot', roleId: 7, kind: 'use', status: 'approved',
    payload: { copiedRoleId: 25, targetId: 'SECRET_TARGET' }, summary: 'SECRET_DECLARATION', judgeNote: 'SECRET_NOTE' });
  for (const viewer of [{}, { playerId: 'unrelated' }]) {
    const context = ui(room, viewer);
    const state = context.lineupSkillState('parrot', roles[7]);
    assert.equal(state.effective.name, '火烈鸟');
    const html = context.lineupMarkup().match(/<article\b[\s\S]*?<\/article>/)[0];
    assert.match(html, /lineup-animal-name">鹦鹉/);
    assert.match(html, /复制 火烈鸟/);
    assert.match(html, /火烈鸟 · 操纵/);
    assert.match(html, /秘密指定一名其他玩家/);
    assert.doesNotMatch(html, /SECRET_TARGET|SECRET_DECLARATION|SECRET_NOTE/);
    const info = context.roundAnimalInfo({ ...context.room.current, current: true }, 'parrot');
    assert.equal(info.label, '鹦鹉 → 火烈鸟');
    assert.equal(info.title, '鹦鹉复制 火烈鸟 · 操纵');
    const publicCopy = context.room.current.skills.find(request => request.id === 'copy');
    assert.equal(publicCopy.visibility, 'status');
    assert.equal(publicCopy.copiedRoleId, 25);
    assert.equal(publicCopy.payload, undefined);
  }
});

test('pending and withdrawn copies keep the card and animal history unconfirmed', () => {
  for (const status of ['pending', 'rejected']) {
    const room = fixture(25);
    room.current.skills[0].status = status;
    const context = ui(room, { playerId: 'unrelated' });
    assert.equal(context.lineupSkillState('parrot', roles[7]).effective.id, 7);
    assert.equal(context.roundAnimalInfo({ ...context.room.current, current: true }, 'parrot').label, '鹦鹉 · 未复制');
    assert.doesNotMatch(context.lineupMarkup(), /火烈鸟/);
  }
});

test('an approved historical copy still reads the original full audit payload', () => {
  const context = ui(fixture(19), {});
  const historical = { picks: { parrot: 7 }, skills: [{ playerId: 'parrot', roleId: 7, kind: 'copy', status: 'approved', payload: { copiedRoleId: 19 } }] };
  assert.equal(context.roundAnimalInfo(historical, 'parrot').label, '鹦鹉 → 鸳鸯');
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
