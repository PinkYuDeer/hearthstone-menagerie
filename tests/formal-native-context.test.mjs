import { readTournamentSource } from './helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { formalNativeContext, formalNativeStandings, pendingOwnFormalInformation, canConfirmAfterElimination } from '../lib/formal-native-context.mjs';

const players = () => Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}`, number: index + 1 }));
const fixture = () => ({ players: players(), god: { id: 'god', name: '裁判' }, roundNumber: 2,
  phase: 'playing', totals: { p1: 10, p2: 10, god: 10 },
  rounds: [{ number: 1, results: [{ playerId: 'p1', finalScore: 10 }, { playerId: 'p2', finalScore: 10 }],
    godResult: { playerId: 'god', finalScore: 10 } }],
  current: { rankings: Array(8).fill(null), picks: { p1: 23, p2: 25 }, skills: [], combatEvents: [], eliminationRounds: {} } });

test('elimination only closes whole-game observations that end with that player', () => {
  const room = fixture();
  const requirement = roleId => ({ roleId, playerId: 'p1', kind: 'manual_completion' });
  for (const roleId of [23, 27]) assert.equal(canConfirmAfterElimination(room, requirement(roleId)), false);
  room.current.rankings[7] = 'p1';
  for (const roleId of [23, 27]) assert.equal(canConfirmAfterElimination(room, requirement(roleId)), true);
  for (const roleId of [17, 25, 26, 28]) assert.equal(canConfirmAfterElimination(room, requirement(roleId)), false);
  assert.equal(canConfirmAfterElimination(room, { ...requirement(23), playerId: 'p2' }), false);
  room.current.rankings[7] = null; room.current.rankings[0] = 'p1';
  assert.equal(canConfirmAfterElimination(room, requirement(23)), false);
});

test('only authoritative eliminated placements or confirmed elimination facts change the playing lifecycle', () => {
  const room = fixture(), context = () => formalNativeContext({ room, playerId: 'p1' });
  assert.equal(context().lifecycleState, 'playing');
  room.current.playerSnapshots = [{ playerId: 'p1', placement: 8, health: 0 }];
  assert.equal(context().lifecycleState, 'playing', 'a current lobby position or zero-health guess is not a final placement');
  room.current.rankings[0] = 'p1';
  assert.equal(context().ownPlacement, 1);
  assert.equal(context().lifecycleState, 'playing', 'a confirmed winner has not been eliminated');
  room.current.rankings[0] = null; room.current.rankings[7] = 'p1';
  assert.equal(context().ownPlacement, 8);
  assert.equal(context().lifecycleState, 'waiting_players');
  room.current.rankings[7] = null;
  room.current.combatEvents = [{ victimId: 'p1', killerId: 'p2', gameRound: 7, lethal: false }];
  assert.equal(context().lifecycleState, 'playing');
  room.current.combatEvents[0].lethal = true;
  assert.equal(context().lifecycleState, 'waiting_players');
  assert.equal(context().ownPlacement, null, 'a lethal fact proves elimination without inventing a final rank');
  room.current.combatEvents = []; room.current.eliminationRounds.p1 = 7;
  assert.equal(context().lifecycleState, 'waiting_players');
  room.current.eliminationRounds.p1 = -1;
  assert.equal(context().lifecycleState, 'playing', 'invalid saved facts are not guessed');
});

test('pending own information excludes shared places, optional declarations and other owners', () => {
  const room = fixture(); room.current.rankings[7] = 'p1';
  const requirements = [
    { key: 'viper', playerId: 'p1', kind: 'manual_evidence' },
    { key: 'lion-round', playerId: 'p1', kind: 'elimination_timing' },
    { key: 'battles', playerId: 'p1', kind: 'manual_completion' },
    { key: 'damage', playerId: 'p1', kind: 'manual_completion' },
    { key: 'damage', playerId: 'p1', kind: 'manual_completion' },
    { key: 'places', playerId: 'p1', kind: 'final_placements', shared: true },
    { key: 'optional', playerId: 'p1', kind: 'declaration' },
    { key: 'other-secret', playerId: 'p2', kind: 'manual_completion', roleId: 25 },
  ];
  assert.equal(pendingOwnFormalInformation(requirements, 'p1'), 4);
  const pending = formalNativeContext({ room, playerId: 'p1', requirements });
  assert.equal(pending.lifecycleState, 'eliminated_needs_info');
  assert.equal(pending.pendingOwnInformationCount, 4);
  assert.equal(JSON.stringify(pending).includes('other-secret'), false);
  assert.equal('picks' in pending, false);
  assert.equal(formalNativeContext({ room, playerId: 'p1', requirements: requirements.slice(5) }).lifecycleState, 'waiting_players');
  for (const phase of ['postgame', 'settlement', 'finished', 'pick']) {
    room.phase = phase;
    assert.equal(formalNativeContext({ room, playerId: 'p1', requirements }).lifecycleState, phase);
  }
  room.phase = 'finished';
  assert.equal(formalNativeContext({ room, playerId: 'p1', requirements }).pendingOwnInformationCount, 0);
});

test('native standings match the formal browser standings including preview, god, ties and archived confirmation', () => {
  const ui = readTournamentSource();
  const helpers = ui.slice(ui.indexOf('function standingStats('), ui.indexOf('const settlementRevealed'));
  const room = fixture();
  const results = [{ playerId: 'p1', finalScore: 4 }, { playerId: 'p2', finalScore: 6 }, { playerId: 'god', finalScore: 4 }];
  for (const phase of ['playing', 'postgame', 'settlement', 'finished']) {
    room.phase = phase;
    const browser = runInNewContext(`
      const isGodId=id=>room.god?.id===id;
      const competitivePeople=()=>[...room.players,{...room.god,kind:'god'}];
      const currentResults=()=>results;
      ${helpers}
      competitivePeople().sort(competitionOrder).map(person=>({playerId:person.id,
        name:person.name,rank:competitionPlace(person),total:standingStats(person.id).total}));
    `, { room, results });
    const actual = formalNativeStandings(room, results);
    assert.deepEqual(actual.standings.map(({ roundScore, ...standing }) => standing), JSON.parse(JSON.stringify(browser)), phase);
    assert.equal(actual.standingsProvisional, phase === 'settlement');
    assert.equal(actual.standings.find(row => row.playerId === 'p1').total, phase === 'settlement' ? 14 : 10);
    assert.equal(actual.standings.find(row => row.playerId === 'p1').roundScore, phase === 'settlement' ? 4 : undefined);
  }
  room.phase = 'settlement';
  room.rounds.push({ number: 2, results: results.filter(row => row.playerId !== 'god'), godResult: results[2] });
  Object.assign(room.totals, { p1: 14, p2: 16, god: 14 });
  const confirmed = formalNativeStandings(room, results);
  assert.equal(confirmed.standingsProvisional, false);
  assert.equal(confirmed.standings.find(row => row.playerId === 'p1').total, 14, 'a confirmed round is never counted twice');
  assert.equal(confirmed.standings.find(row => row.playerId === 'p1').rank, 2);
  assert.equal(confirmed.standings.find(row => row.playerId === 'god').rank, 2);
  assert.equal(confirmed.standings.find(row => row.playerId === 'p1').roundScore, 4);
});

test('an empty tournament preserves the formal scoreboard seat order before scores exist', () => {
  const room = fixture(); room.rounds = []; room.totals = {};
  const result = formalNativeStandings(room);
  assert.deepEqual(result.standings.map(row => row.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.ok(result.standings.every(row => row.total === 0 && row.roundScore === undefined));
});
