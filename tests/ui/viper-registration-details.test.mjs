import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { projectRoom } from '../../lib/visibility.mjs';

const source = readTournamentSource();
const summary = source.slice(source.indexOf('function requestSummary('), source.indexOf('function openSkunkTargetDialog('));
const request = { id: 'poison', playerId: 'p1', roleId: 13, status: 'approved', kind: 'use',
  executionStatus: 'confirmed', summary: '已自动录入', payload: { hits: [
    { gameRound: 6, targetRank: 3, targetId: 'p3' }, { gameRound: 8, targetRank: 2, targetId: 'p4' },
  ] } };
const room = { id: 'fixture', workflowVersion: 2, phase: 'playing', roundNumber: 1,
  players: Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, seat: i + 1 })),
  rounds: [], current: { picks: { p1: 13 }, skills: [request], rankings: Array(8).fill(null),
    combatEvents: [], combatReports: [], battleReports: [], damageReports: [], god: {} } };

test('own Viper skill summary includes each actual target across shared live and demo views', () => {
  for (const mode of [null, 'player', 'judge', 'automatic', 'test']) {
    const state = structuredClone(room); if (mode) state.demo = { mode };
    const projected = projectRoom(state, mode === 'judge' ? { isJudge: true } : { playerId: 'p1' });
    const scope = { playerName: id => state.players.find(p => p.id === id)?.name, roleById: () => ({ name: '蝮蛇', skill: '毒液' }) };
    runInNewContext(summary, scope);
    const result = scope.requestSummary(projected.current.skills[0]);
    assert.match(result, /第 6 回合 · 当时第 3 名 · 毒液目标：选手3/);
    assert.match(result, /第 8 回合 · 当时第 2 名 · 毒液目标：选手4/);
    assert.doesNotMatch(result, /已自动录入/);
  }
});

test('private Viper targets are absent from other participants actual room projection', () => {
  const projected = projectRoom(room, { playerId: 'p2' });
  assert.equal(projected.current.skills[0].payload, undefined);
  assert.equal(projected.current.skills[0].summary, undefined);
});
