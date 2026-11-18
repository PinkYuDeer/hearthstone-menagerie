import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomView } from '#server/http/room-view.mjs';
import { buildRoom, stored } from '#test/server/support/room-builder.mjs';

// HTTP overlay stubs deliberately contain no rule engine or persistence.
function fixture(extra = {}) {
  const calls = [];
  const privateRoom = buildRoom({ phase: 'lobby', players: [
    { id: 'owner', seat: 1, sessionToken: 'owner-token' },
    { id: 'departed', seat: 2, membership: 'left', sessionToken: 'departed-token' },
    { id: 'unseated', seat: null, sessionToken: 'unseated-token' },
  ] });
  const sessions = new Map(stored(privateRoom).players.map(player => [player.sessionToken,
    { role: 'player', token: player.sessionToken }]));
  sessions.set('judge-token', { role: 'judge', token: 'judge-token' });
  const inputs = {
    session: token => { calls.push(['session', token]); return sessions.get(token); },
    isJudge: (_room, actor) => actor.role === 'judge',
    companionSelections: () => [], companionConnections: () => [{ playerId: 'owner', connected: true }],
    companionParty: () => null, companionMatchmaking: () => [],
    projectLiveStage: room => { calls.push(['live', room]); return { stage: 'waiting_start' }; }, ...extra,
  };
  const view = createRoomView(inputs);
  return { view, calls, privateRoom, inputs };
}

test('view construction does not call injected dependencies; only an active claimed seat gets a player viewer', () => {
  const f = fixture();
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.view.actorForToken(null), null);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.view.viewerFor(f.privateRoom, null), { isJudge: false, playerId: null, token: null });
  for (const token of ['owner-token', 'departed-token', 'unseated-token', 'judge-token']) {
    const viewer = f.view.viewerFor(f.privateRoom, f.view.actorForToken(token));
    assert.equal(viewer.playerId, token === 'owner-token' ? 'owner' : null);
    assert.equal(viewer.isJudge, token === 'judge-token');
    assert.equal(viewer.token, token);
  }
});
