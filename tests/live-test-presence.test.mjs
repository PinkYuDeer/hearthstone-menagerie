import test from 'node:test';
import assert from 'node:assert/strict';
import { collectorPresence } from '../lib/live-test-presence.mjs';

const now = Date.now();
const room = { id: 'room', liveTest: { ownerPlayerId: 'owner', captureId: 'capture',
  gameSessionId: 'game', automation: { boundSessionId: 'game' }, gameSessionAliases: { restored: 'game' } } };
const device = (overrides = {}) => ({ playerId: 'owner', captureId: 'capture', status: 'connected', nativeAccount: true,
  gamePresence: { active: false, sessionId: 'game', observedAt: new Date(now - 1000).toISOString() }, ...overrides });
const presence = devices => collectorPresence(room, { roomId: 'room', devices }, now);

test('fresh waiting presence is independent of an old game binding and never mutates retained facts', () => {
  const before = structuredClone(room);
  assert.equal(presence([device()]).state, 'waiting_game');
  assert.deepEqual(room, before);
  for (const sessionId of ['game', 'restored', 'next-game']) {
    const result = presence([device({ gamePresence: { active: true, sessionId, observedAt: new Date(now).toISOString() } })]);
    assert.equal(result.state, sessionId === 'next-game' ? 'syncing_game' : 'in_game');
  }
});

test('presence rejects stale unauthorized and differently scoped signals instead of inventing a lobby', () => {
  for (const overrides of [{ playerId: 'other' }, { nativeAccount: false }, { status: 'stale' }, { status: 'revoked' },
    { gamePresence: null }, { gamePresence: { active: true, sessionId: null, observedAt: new Date(now).toISOString() } },
    { gamePresence: { active: false, observedAt: new Date(now - 30001).toISOString() } },
    { gamePresence: { active: false, observedAt: new Date(now + 1).toISOString() } }]) {
    assert.equal(presence([device(overrides)]), null);
  }
  assert.equal(collectorPresence(room, { roomId: 'other', devices: [device()] }, now), null);
  assert.equal(presence([device(), device({ captureId: 'other-capture', gamePresence: { active: true,
    sessionId: 'next-game', observedAt: new Date(now).toISOString() } })]).state, 'waiting_game');
});
