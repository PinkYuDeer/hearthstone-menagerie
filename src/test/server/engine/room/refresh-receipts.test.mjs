import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { ROOM_COMMANDS } from '#server/engine/room/commands/rooms.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { room, sessions, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

function fixture() {
  const value = room({ phase: 'draw' });
 
  const animals = ['pangolin', 'deer', 'mouse', 'weasel', 'viper', 'flamingo', 'owl', 'peacock'];
  stored(value).draft.picks = Object.fromEntries(ids.map((id, index) => [id, animals[index]]));
  stored(value).draft.drawStartedAt = '2026-11-07T10:00:00.000Z';
  stored(value).records.declarations = { ...createDeclarationRecords(), uses: [] };
  stored(value).decisions.declarationReviews = [{ id: 'entry-use', status: 'approved', reviewAuthority: 'system', approvedAt: at, resolvedAt: at, judgeUpdates: [], abilityRef: { playerId: 'A', ownerId: 'A', actorType: 'player', animalKey: 'pangolin' } }];
  let calls = 0, rolls = 0, next = 0;
  const delivery = Symbol('refresh-delivery');
  const deliver = { type: 'deliver_refresh_test', authority: ['capability:delivery'], recordPaths: [], receipts: true,
    write(previous) { return { receipts: Object.values(stored(previous).live.obligations).filter(row => row.useId === 'entry-use'
      && row.kind === 'notify' && row.state === 'open').map(({ key, digest, generation, kind }) => ({ key, digest, generation, kind })) }; } };
  const engine = new RoomEngine({ rooms: { room: value }, sessions: sessions() }, { commands: [...ROOM_COMMANDS, deliver],
    capabilities: { delivery }, refreshAnimalEnabled: true, now: () => '2026-11-08T09:00:00.000Z',
    randomInt: () => { rolls++; return 0; }, id: () => `refresh-receipt-${++next}`,
    derive: (set, input) => { calls++; return deriveScores(set, input); } });
  return { engine, delivery, calls: () => calls, rolls: () => rolls };
}

test('real notification receipts make an automatic entry declaration ineligible for refresh without deriving on reads', () => {
  const f = fixture(), raw = () => f.engine.getPrivateRoom('room');
  assert.equal(f.engine.animalRefreshAvailability(raw(), 'A').available, true);
  const beforeQueries = f.calls();
  f.engine.action('room', null, { type: 'deliver_refresh_test', revision: f.engine.roomRevision('room') }, f.delivery);
  assert.equal(f.calls() - beforeQueries, 1);
  const work = Object.values(stored(raw()).live.obligations).filter(row => row.useId === 'entry-use' && row.kind === 'notify');
  assert.equal(work.length, 7);
  assert.ok(work.every(row => row.state === 'completed' && row.receipts.length === 1));
  const before = f.engine.serialize(), calls = f.calls(), rolls = f.rolls();
  const current = raw();
  assert.equal(f.engine.animalRefreshAvailability(current, 'A').available, false);
  assert.equal(f.calls(), calls);
  assert.throws(() => f.engine.action('room', 'player-A', { type: 'refresh_animal', revision: stored(current).revision,
    expectedAnimalKey: stored(current).draft.picks.A, operationId: 'refresh-after-delivery-0001' }), { status: 409 });
  assert.equal(f.calls(), calls); assert.equal(f.rolls(), rolls);
  assert.deepEqual(f.engine.serialize(), before);
});
