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
  const canonicalRoom = structuredClone(privateRoom);
  const sessions = new Map(stored(privateRoom).players.map(player => [player.sessionToken,
    { role: 'player', token: player.sessionToken }]));
  sessions.set('judge-token', { role: 'judge', token: 'judge-token' });
  const inputs = {
    getPrivateRoom: id => { calls.push(['canonical', id]); return canonicalRoom; },
    storedRoom: id => { calls.push(['stored', id]); return privateRoom; },
    session: token => { calls.push(['session', token]); return sessions.get(token); },
    isJudge: (_room, actor) => actor.role === 'judge',
    getRoom: (id, token) => {
      calls.push(['project', id, token]);
      return { id, phase: 'lobby', players: [{ id: 'owner', seat: 1 }], current: { animalRefreshes: [
        { playerId: 'owner', operationId: 'own-retry', godSelectionReset: true },
        { playerId: 'other', operationId: 'other-retry', godSelectionReset: true },
      ] } };
    },
    companionSelections: () => [], companionConnections: () => [{ playerId: 'owner', connected: true }],
    companionParty: () => null, companionMatchmaking: () => [],
    projectLiveStage: room => { calls.push(['live', room]); return { stage: 'waiting_start' }; },
    betaTestRoomsEnabled: true, refreshCoinsEnabled: false, ...extra,
  };
  const view = createRoomView(inputs);
  return { view, calls, privateRoom, canonicalRoom, inputs };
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

test('HTTP view overlays the public projection only; retry keys remain owner-only and god reset remains judge-only', () => {
  const f = fixture(), before = structuredClone(f.privateRoom);
  const owner = f.view.viewRoom('room', 'owner-token');
  assert.deepEqual(owner.formalCompanion, { enabled: true,
    connections: [{ playerId: 'owner', connected: true }], liveStage: { stage: 'waiting_start' } });
  assert.deepEqual(owner.current.animalRefreshes, [
    { playerId: 'owner', operationId: 'own-retry' }, { playerId: 'other' },
  ]);
  assert.equal(owner.testBotsAvailable, undefined);
  const judge = f.view.viewRoom('room', 'judge-token');
  assert.deepEqual(judge.current.animalRefreshes, [
    { playerId: 'owner', godSelectionReset: true }, { playerId: 'other', godSelectionReset: true },
  ]);
  assert.equal(judge.testBotsAvailable, true);
  const observer = f.view.viewRoom('room');
  assert.deepEqual(observer.current.animalRefreshes, [{ playerId: 'owner' }, { playerId: 'other' }]);
  assert.deepEqual(f.privateRoom, before);
  const liveRooms = f.calls.filter(call => call[0] === 'live').map(call => call[1]);
  assert.deepEqual(liveRooms, [f.canonicalRoom, f.canonicalRoom, f.canonicalRoom]);
  assert.ok(liveRooms.every(room => room !== f.privateRoom));
  assert.deepEqual(f.calls.filter(call => call[0] !== 'live'), [
    ['stored', 'room'], ['session', 'owner-token'], ['project', 'room', 'owner-token'], ['canonical', 'room'],
    ['stored', 'room'], ['session', 'judge-token'], ['project', 'room', 'judge-token'], ['canonical', 'room'],
    ['stored', 'room'], ['project', 'room', null], ['canonical', 'room'],
  ]);
});
