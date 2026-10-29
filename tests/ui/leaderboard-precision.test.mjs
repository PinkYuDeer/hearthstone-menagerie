import test from 'node:test';
import assert from 'node:assert/strict';
import { composeTournament } from '../../dist/js/tournament/composition.js';
import { ui, actions } from '../../dist/js/tournament/runtime.js';
import { formatStandingScore } from '../../dist/js/tournament/standings.js';

test('standing scores show at most two decimals without trailing zeros or negative zero', () => {
  for (const [value, expected] of [[8, '8'], [8.5, '8.5'], [8 / 3, '2.67'], [-8 / 3, '-2.67'],
    [1.005, '1.01'], [-1.005, '-1.01'], [0.1 + 0.2, '0.3'], [-0.004, '0'], [-0, '0'],
    [1000.125, '1000.13'], [null, '—'], [undefined, '—']]) {
    assert.equal(formatStandingScore(value), expected, String(value));
  }
});

function fixture() {
  composeTournament();
  ui.session = { name:'选手甲', role:'player' };
  ui.room = {
    id:'precision', phase:'finished', roundNumber:2, plannedRounds:2,
    players:[{ id:'a', name:'选手甲', number:1 }, { id:'b', name:'选手乙', number:2 }],
    baseScores:[9, 7, 6, 5, 4, 3, 2, 1], winnerIds:['a'], totals:{ a:8 / 3, b:2.666 },
    rounds:[{ number:1, results:[{ playerId:'a', rank:1, finalScore:8 / 3 }, { playerId:'b', rank:2, finalScore:2.666 }] }],
    current:{ rankings:['a', 'b'], skillResults:[{ playerId:'a', skillScore:8 / 3 - 9 }, { playerId:'b', skillScore:2.666 - 7 }], adjustments:{}, notes:{} },
  };
  ui.auditRoundNumber = 0;
  Object.assign(actions, {
    competitivePeople:()=>ui.room.players, profileNameMarkup:value=>value,
    playerName:id=>ui.room.players.find(player=>player.id===id)?.name||id,
    isJudge:()=>false, isSeated:()=>true, myPlayer:()=>null, animalHistoryMarkup:()=>'',
    godPanelAvailable:()=>false, roundAnimalInfo:()=>null, settlementProgressMarkup:()=>'',
    pendingSkills:()=>[], skillCenterMarkup:()=>'', combatMarkup:()=>'', traceMarkup:()=>'',
  });
  return ui.room;
}

test('live, archived and final score displays share two-decimal formatting while sorting uses full precision', () => {
  const room = fixture(), before = structuredClone(room);
  for (const mode of [null, 'player', 'judge', 'auto', 'test']) {
    if (mode) room.demo = { mode }; else delete room.demo;
    const leaderboard = actions.leaderboardMarkup();
    assert.match(leaderboard, /最高 2\.67 · 末局 2\.67/);
    assert.equal((leaderboard.match(/<b>2\.67<\/b>/g)||[]).length, 2);
    assert.ok(leaderboard.indexOf('<strong>选手甲</strong>') < leaderboard.indexOf('<strong>选手乙</strong>'));
    assert.equal(actions.competitionTied(room.players[0]), false, 'equal rounded text does not create a tie');
    assert.equal(actions.competitionPlace(room.players[1]), 2);
    const history = actions.finishedScoreDetailsMarkup();
    assert.equal((history.match(/history-round-score">2\.67</g)||[]).length, 2);
    assert.equal((history.match(/class="score-total">2\.67</g)||[]).length, 2);
    assert.match(actions.finishedMarkup(), /champion-score">2\.67<span>/);
    room.phase = 'settlement';
    assert.equal((actions.legacySettlementMarkup().match(/score-total-value">2\.67</g)||[]).length, 2);
    room.phase = 'finished';
  }
  delete room.demo;
  assert.deepEqual(room, before, 'formatting never writes rounded scores into room state');
  assert.equal(actions.standingStats('a', false).total, 8 / 3);
});

test('signed skill and adjustment deltas also show at most two decimals', async () => {
  const { signed } = await import('../../dist/js/tournament/utils.js');
  assert.deepEqual([8 / 3, -8 / 3, 0.5, 2, 0, -0.001, null].map(signed), ['+2.67', '-2.67', '+0.5', '+2', '0', '0', '0']);
});
