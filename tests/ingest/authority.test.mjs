import test from 'node:test';
import assert from 'node:assert/strict';
import { projectIngestRoomStatus, resolveIngestCapture } from '../../lib/ingest-authority.mjs';

const account = { id: 'account-1', name: 'Player#1001' };
const room = (extra = {}) => ({ id: 'room-1', phase: 'playing', roundNumber: 4, revision: 9,
  players: [{ id: 'p1', seat: 1, name: account.name, membership: 'active' },
    { id: 'p2', seat: 2, name: 'Other#1002', membership: 'active' }], ...extra });

test('website authority resolves exactly one active room and returns a source context', () => {
  const result = resolveIngestCapture({ rooms: { a: room() }, account,
    capture: { captureId: 'capture-1', deviceId: 'device-1', context: {
      gameUuid: 'game-1', localRole: 'player', localPlayerId: 8,
    } } });
  assert.deepEqual(result.webState, { state: 'in_room', roomId: 'room-1', playerId: 'p1', accountId: 'account-1' });
  assert.equal(result.context.players.length, 2);
  assert.equal(result.context.gameUuid, 'game-1');
  assert.equal(result.context.players[0].accountId, account.id);
  assert.equal(result.context.players[0].fullBattleTag, account.name);
  assert.deepEqual(result.context.bindings, { 'capture-1': { 8: 'p1' } });
});

test('authority binds an object perspective by capture and raw game player id', () => {
  const result = resolveIngestCapture({ rooms: { a: room() }, account,
    capture: { captureId: 'capture-2', deviceId: 'device-1', context: {
      gameUuid: 'game-2', localRole: 'spectator', perspectiveOwner: { playerId: 5, fullBattleTag: 'Other#1002' },
    } } });
  assert.deepEqual(result.context.bindings, { 'capture-2': { 5: 'p2' } });
});

test('authority does not invent a game-player binding without observed perspective identity', () => {
  const result = resolveIngestCapture({ rooms: { a: room() }, account,
    capture: { captureId: 'capture-3', deviceId: 'device-1', context: { gameUuid: 'game-3' } } });
  assert.deepEqual(result.context.bindings, {});
});

test('authority fails closed for idle, ambiguous and unknown identities', () => {
  assert.equal(resolveIngestCapture({ rooms: {}, account }).webState.state, 'paired_idle');
  assert.equal(resolveIngestCapture({ rooms: { a: room(), b: room({ id: 'room-2' }) }, account }).webState.state, 'ambiguous_room');
  assert.equal(resolveIngestCapture({ rooms: { a: room() }, account: { id: 'other', name: 'Nobody#9999' } }).webState.state, 'paired_idle');
  assert.deepEqual(resolveIngestCapture({ rooms: {}, account: null }), { webState: { state: 'unpaired' }, classification: 'unknown' });
});

test('room status hides player and capture details', () => {
  assert.deepEqual(projectIngestRoomStatus(room()), { state: 'in_room', roomId: 'room-1', roomRound: 4, phase: 'playing' });
  assert.equal(projectIngestRoomStatus(null).state, 'paired_idle');
});

test('an account-bound seat cannot be claimed through a conflicting matching name', () => {
  const occupied = room(); occupied.players[0].accountId = 'different-account';
  assert.equal(resolveIngestCapture({ rooms: { a: occupied }, account }).webState.state, 'paired_idle');
});

