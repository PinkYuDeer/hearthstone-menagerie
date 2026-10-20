import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.mjs';
import { createLiveTestHttp } from '../lib/live-test-http.mjs';

test('authenticated round rankings persist across server restart, include living players, and isolate consecutive games', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-round-rankings-'));
  const secret = 'round-rankings-private-internal-secret-32bytes';
  const identity = { id: 'rank-account', name: '榜位本人#1234' };
  let server, engine, origin;
  async function start() {
    server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null,
      platformInternalToken: secret, platformAccountCookieName: 'zoo_live_test', extension: context => {
        engine = context.engine;
        return createLiveTestHttp(context, { internalToken: secret, platformOrigin: 'http://127.0.0.1:1',
          nativeAccountAuthority: { authenticate: async proof => proof === 'rank-proof' ? identity : null } });
      } });
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); origin = `http://127.0.0.1:${server.address().port}`;
  }
  async function close() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  t.after(async () => { await close(); await rm(directory, { recursive: true, force: true }); });
  await start();
  const post = (path, body, internal = false) => fetch(origin + path, { method: 'POST',
    headers: { 'content-type': 'application/json', ...(internal ? { 'x-platform-internal-token': secret } : {}) }, body: JSON.stringify(body) });
  assert.equal((await fetch(origin + '/api/live-test/rankings')).status, 401);
  const claim = await post('/api/live-test/claim', {}), cookie = claim.headers.getSetCookie()[0].split(';')[0];
  const handshake = gameSessionId => post('/internal/platform/v1/native-handshake', {
    nativeAccount: true, accountProof: 'rank-proof', accountId: identity.id, nativeSessionId: 'rank-session', gameSessionId,
  }, true).then(r => r.json());
  const first = await handshake('rank-game');
  const account = { hi: '1', lo: '99999999999999999' };
  const fact = (sequence, kind, data, gameRound = 1, phase = 'recruit', sessionId = 'rank-game') => ({
    factId: `round-fact-${sequence}`, kind, payload: { kind, data, gameRound, phase, sessionId,
      sequence, historical: false, observedAt: '2026-10-19T08:00:00Z' },
  });
  const players = Array.from({ length: 8 }, (_, i) => ({ playerId: i + 1, name: i === 7 ? identity.name : `榜位玩家${i + 1}#1234`,
    placement: i + 1, health: 30, armor: 0 }));
  const dead = players.map(p => ({ ...p, health: p.playerId <= 2 ? -2 : 30,
    placement: p.playerId <= 2 ? 9 - p.playerId : p.playerId - 2 }));
  const facts = [fact(1, 'game_started', {}), fact(2, 'player_registered', { playerId: 8, account }),
    fact(3, 'identity_observed', { account, battleTag: identity.name }),
    fact(4, 'round_changed', { round: 1, phase: 'recruit', turn: 1 }),
    fact(5, 'player_snapshot', { boundary: 'round_start', players }),
    fact(6, 'round_changed', { round: 1, phase: 'combat', turn: 2 }, 1, 'combat'),
    fact(7, 'player_snapshot', { boundary: 'intra_round_change', players: dead }, 1, 'combat'),
    fact(8, 'player_outcome', { playerId: 1, placement: 8, finalPlacement: 8, placementStatus: 'final', eliminated: true }, 1, 'combat'),
    fact(9, 'player_outcome', { playerId: 2, placement: 7, finalPlacement: 7, placementStatus: 'final', eliminated: true }, 1, 'combat'),
    fact(10, 'round_changed', { round: 2, phase: 'recruit', turn: 3 }, 2),
    fact(11, 'player_changed', { playerId: 3, after: { health: 30 } }, 2),
    fact(12, 'player_snapshot', { players }, 3, 'combat', 'foreign-game')];
  const delivered = await post('/internal/platform/v1/live-test-facts', { deliveryId: 'ranking-delivery', captureId: 'rank-capture', runId: 'rank-run',
    roomId: first.roomId, playerId: first.playerId, facts }, true);
  assert.equal(delivered.status, 200);
  const get = roomId => fetch(origin + '/api/live-test/rankings' + (roomId ? '?roomId=' + roomId : ''), { headers: { cookie } }).then(r => r.json());
  const history = await get(first.roomId);
  assert.equal(history.roomId, first.roomId); assert.equal(history.gameSessionId, 'rank-game');
  assert.equal(history.rounds.length, 2);
  assert.equal(history.rounds[0].phases.recruit.players.length, 8);
  assert.equal(history.rounds[0].phases.recruit.players[0].eliminated, false);
  assert.equal(history.rounds[0].phases.recruit.players[0].placement, 1);
  assert.equal(history.rounds[0].phases.recruit.players[0].finalPlacement, null);
  assert.equal(history.rounds[0].phases.combat.players[0].finalPlacement, 8);
  assert.equal(history.rounds[1].phases.recruit.players[0].placement, null);
  assert.equal(engine.getPrivateRoom(first.roomId).liveTest.automation.roundRankings[1].phases.recruit.players.length, 8);
  for (const privateValue of [secret, 'rank-proof', account.lo]) assert.equal(JSON.stringify(history).includes(privateValue), false);
  const summary = await fetch(origin + '/api/live-test/current?roomId=' + first.roomId, { headers: { cookie } }).then(r => r.json());
  assert.equal(summary.roundRankings, undefined, 'ordinary polls do not repeatedly transfer the growing ledger');
  assert.equal(summary.participants.find(p => p.displayName === players[0].name).rank, 8);
  assert.equal(summary.participants.some(p => p.rank === 1), false, 'a living leaderboard first place is not a final champion');
  await close(); await start();
  assert.deepEqual(await get(first.roomId), history);
  const terminalPlayers = players.map(p => ({ ...p, health: p.playerId === 3 ? 18 : -3,
    placement: p.playerId === 1 ? 7 : p.playerId === 2 ? 8 : p.playerId - 2 }));
  const outcomes = terminalPlayers.map((p, index) => fact(20 + index, 'player_outcome', {
    playerId: p.playerId, placement: p.placement, finalPlacement: p.placement, placementStatus: 'final', eliminated: p.health <= 0,
    evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'],
  }, 10, 'combat'));
  const deliver = async (id, facts) => {
    const response = await post('/internal/platform/v1/live-test-facts', { deliveryId: id, captureId: 'rank-capture', runId: 'rank-run',
      roomId: first.roomId, playerId: first.playerId, facts }, true);
    assert.equal(response.status, 200);
  };
  await deliver('terminal-markers-first', outcomes.slice(0, 4));
  assert.equal(engine.getPrivateRoom(first.roomId).current.rankings[7], summary.participants.find(p => p.displayName === players[0].name).id);
  assert.equal(engine.getPrivateRoom(first.roomId).liveTest.automation.reviewRequired, false);
  await deliver('terminal-markers-rest', [...outcomes.slice(4), fact(28, 'player_snapshot', {
    boundary: 'game_end', players: terminalPlayers, quality: 'observed',
  }, 10, 'combat')]);
  assert.equal(engine.getPrivateRoom(first.roomId).liveTest.automation.reviewRequired, false);
  await deliver('terminal-end', [fact(29, 'game_ended', {}, 10, 'complete')]);
  const revised = await get(first.roomId);
  assert.equal(revised.rounds.at(-1).phases.combat.players[0].finalPlacement, 7);
  assert.equal(revised.rounds.at(-1).phases.combat.players[1].finalPlacement, 8);
  assert.equal(revised.rounds[0].phases.combat.players[0].finalPlacement, 8, 'old round observations remain unchanged');
  const after = await fetch(origin + '/api/live-test/current?roomId=' + first.roomId, { headers: { cookie } }).then(r => r.json());
  assert.equal(after.participants.find(p => p.displayName === players[0].name).rank, 7);
  assert.equal(after.participants.find(p => p.displayName === players[1].name).rank, 8);
  assert.equal(after.participants.find(p => p.displayName === players[0].name).eliminationRound, 1);
  assert.equal(engine.getPrivateRoom(first.roomId).liveTest.automation.reviewRequired, false);
  assert.deepEqual(engine.getPrivateRoom(first.roomId).liveTest.effectIssues ?? [], []);
  await close(); await start();
  assert.deepEqual(await get(first.roomId), revised);
  await deliver('terminal-end-retry', [fact(29, 'game_ended', {}, 10, 'complete')]);
  assert.deepEqual((await get(first.roomId)).rounds, revised.rounds);
  const second = await handshake('rank-game-2');
  assert.notEqual(second.roomId, first.roomId);
  assert.deepEqual((await get()).rounds, []);
  assert.deepEqual((await get(first.roomId)).rounds, revised.rounds);
});
