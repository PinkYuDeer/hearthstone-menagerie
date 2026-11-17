import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { room, sessions, at } from '#test/server/engine/room/support/fixture.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// The room boundary consumes a previous rule conclusion. Its computation is
// tested in the kernel; this fixture only supplies that immutable prior DTO.
function fixture() {
  const input = room();
  stored(input).draft.picks = { A: 'cat' };
  stored(input).records.declarations = { ...createDeclarationRecords(), uses: [submittedUse({ id: 'blocked-use', playerId: 'A', animalKey: 'cat', kind: 'use', payload: {}, submittedPhase: 'during', submittedGameRound: 3 })] };
  stored(input).decisions.declarationReviews = [{ id: 'blocked-use', status: 'approved', reviewAuthority: 'human', approvedAt: at }];
  const definition = { key: 'cat', archetype: 'declaredScore', status: 'released', uses: [], params: {},
    declare: { stages: ['during'], charges: 1 },
    interactions: { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none', copy: 'allowed', symbiosis: 'window' },
    emit: () => ({ effects: [], needs: [] }) };
  const ruleSet = createRuleSet([definition], { facts: FACT_DEFINITIONS });
  let calls = 0, sequence = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, { ruleSet,
    derive(set, value) {
      calls++;
      const scope = { roomId: value.id, roomRound: stored(value).game, attemptId: null, gameUuid: null };
      return { ...deriveScores(set, value), suppression: { scope, windows: [], needs: [], interruptions: [{
        useId: 'blocked-use', instanceId: 'native:A:cat', sourceUseId: 'suppressing-use',
        sourceInstanceId: 'native:B:cat', targetId: 'A', gameRound: 4, scope, consumesCharge: true,
      }] } };
    }, now: () => at, id: () => `interruption-${++sequence}` });
  calls = 0;
  const action = (fields = {}, token = 'judge') => engine.action('room', token, {
    type: 'confirm_ability_interruptions', revision: engine.roomRevision('room'),
    useIds: ['blocked-use'], ...fields });
  return { engine, action, calls: () => calls };
}

test('real interruption confirmation: judge authority, prior-list identity, one record transaction and replay idempotence', () => {
  const f = fixture(), before = f.engine.serialize();
  assert.throws(() => f.action({}, 'player-A'), { status: 403 });
  for (const fields of [{ useIds: [] }, { useIds: ['other'] }, { useIds: ['blocked-use', 'blocked-use'] },
    { useIds: ['blocked-use'], cancellations: [] }]) assert.throws(() => f.action(fields), { status: 409 });
  assert.deepEqual(f.engine.serialize(), before);
  assert.equal(f.calls(), 0);
  f.action({ operationId: 'confirm-interruption-01' });
  assert.equal(f.calls(), 1);
  const use = stored(f.engine.getPrivateRoom('room')).decisions.declarationReviews[0];
  assert.equal(use.status, 'approved');
  assert.equal(use.interruption.consumesCharge, true);
  assert.equal(use.interruption.sourceUseId, 'suppressing-use');
  assert.deepEqual(use.interruption.audit.actor, { role: 'judge', id: 'J' });
  const revision = stored(f.engine.getPrivateRoom('room')).revision;
  f.action({ operationId: 'confirm-interruption-01', revision: revision - 1 });
  assert.equal(stored(f.engine.getPrivateRoom('room')).revision, revision);
  assert.equal(f.calls(), 1);
  assert.deepEqual(stored(f.engine.getPrivateRoom('room')).decisions.declarationReviews[0], use);
});
