import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { projectRoom } from '../../lib/visibility.mjs';

const source = readTournamentSource();
const rolesScope = { window: {} };
runInContext(readFileSync(new URL('../../dist/js/roles.js', import.meta.url), 'utf8'), createContext(rolesScope));
const roles = rolesScope.window.ZOO_ROLES;
const helpers = source.slice(source.indexOf('function skillUsage('), source.indexOf('function nextEliminationRank('))
  + source.slice(source.indexOf('function isPassiveRole('), source.indexOf('function pendingSkills('));

function ui({ rank = 0, copied = false, viewer = { playerId: 'p1' } } = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}` }));
  const room = { phase: 'playing', roundNumber: 2, rounds: [], players,
    current: { picks: { p1: copied ? 7 : 2, p2: 2 }, rankings: Array(8).fill(null), skills: [] } };
  if (rank) room.current.rankings[rank - 1] = 'p1';
  if (copied) room.current.skills.push({ id: 'copy', playerId: 'p1', roleId: 7, kind: 'copy', status: 'approved', payload: { copiedRoleId: 2, targetId: 'p2' } });
  room.current.skills.push({ id: 'automatic', playerId: 'p1', roleId: copied ? 7 : 2, kind: 'use', status: 'approved', automatic: true, payload: copied ? { mode: 'use', copiedRoleId: 2 } : {} });
  const scope = { room: projectRoom(room, viewer), serverInfo: {},
    roleById: id => roles.find(role => role.id === Number(id)), isGodSkill: request => request.actorType === 'god',
    myPlayer: () => players.find(player => player.id === viewer.playerId), isJudge: () => !!viewer.isJudge,
    requestSummary: request => request.summary || '', collaborationAcknowledgementMissing: () => [] };
  runInContext(helpers, createContext(scope));
  return scope;
}

test('native and copied elephant cards show the actual automatic trigger without a manual use stage', () => {
  for (const copied of [false, true]) for (const viewer of [{ playerId: 'p1' }, { isJudge: true }]) {
    assert.equal(ui({ copied, viewer }).lineupSkillState('p1', roles.find(role => role.id === (copied ? 7 : 2))).label, '淘汰时自动生效');
    for (const rank of [3, 8]) {
      const context = ui({ rank, copied, viewer });
      assert.equal(context.lineupSkillState('p1', context.roleById(copied ? 7 : 2)).label, rank === 3 ? '前 3 名不生效' : '已生效');
      assert.equal(context.isPassiveRole(2), true);
      assert.equal(context.skillStages(2).length, 0);
    }
  }
});

test('elephant catalog and timing guide describe automatic elimination without an application or approval', () => {
  const elephant = roles.find(role => role.id === 2);
  assert.equal(elephant.when, '淘汰时自动生效');
  assert.match(elephant.rules, /无需选手申请或裁判确认/);
  assert.equal(rolesScope.window.ZOO_TIMINGS.find(group => group.ids.includes(2)).title, '淘汰时自动生效');
});
