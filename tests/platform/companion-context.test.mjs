import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlatformApp } from '../../services/platform/app.ts';
import { DEFAULT_LIMITS, fail } from '../../services/platform/contracts.ts';

test('personal tasks carry current companion context only through the authenticated account and room scope', async t => {
  const secret = 'companion-context-test-secret-at-least-32-bytes';
  const identity = { accountId: 'account-1', roomId: 'room-1', playerId: 'player-1', accountProof: 'private-proof' };
  const expected = { accountId: identity.accountId, roomId: identity.roomId, playerId: identity.playerId,
    roomTitle: 'Current room', roundNumber: 1, phase: 'pregame', animalId: 23, animalName: '猫头鹰', webPath: '/?room=room-1',
    skillName: '梦呓', skillDescription: '来自服务端正式动物目录的规则', skillMode: 'active', skillPassive: false,
    skillState: 'available', skillStateText: '可发动 · 本局剩余 1 次',
    receivedNotifications: [{ taskId: 'legacy:ack:room-1:1:skill-1:player-1:version', roomId: 'room-1', actionKey: 'legacy.acknowledge-skill', taskSchemaVersion: 1,
      actionRevision: 1, status: 'effective', fields: [{ key: 'instruction', widget: 'info', text: '当前轮已确认的通知' }], webPath: '/?room=room-1' }] };
  let companionContext = expected;
  let leftRoom = false;
  const store = { epoch: 'context-epoch', limits: DEFAULT_LIMITS,
    async device(token) { assert.equal(token, 'zdev_fixture'); return identity; },
    async syncLegacyTasks(principal, tasks) { assert.equal(principal.accountId, identity.accountId); assert.deepEqual(tasks, []); },
    async tasks(principal) { assert.equal(principal.roomId, identity.roomId); return { tasks: [], devices: [], serverRecoveryEpoch: this.epoch }; }
  };
  const app = await createPlatformApp({ role: 'api', store, internalToken: secret, pairingSecret: secret,
    bridge: async (action, body, headers) => {
      if (action === 'principal') {
        if (headers['x-platform-cookie'] !== 'zoo_account=valid-cookie') fail(401, 'account_required');
        if (body.roomId && body.roomId !== identity.roomId) fail(403, 'room_scope_forbidden');
        return identity;
      }
      assert.equal(action, 'validate');
      assert.equal(body.accountId, identity.accountId);
      assert.equal(body.roomId, identity.roomId);
      assert.equal(body.playerId, identity.playerId);
      if (leftRoom) fail(403, 'active_player_membership_required');
      return { valid: true, tasks: [], ...(companionContext ? { companionContext } : {}) };
    }
  });
  t.after(() => app.close());
  const get = (headers = { authorization: 'Bearer zdev_fixture' }, suffix = '') => app.inject({ method: 'GET', url: '/api/v1/me/tasks' + suffix, headers });

  const device = await get();
  assert.equal(device.statusCode, 200);
  assert.deepEqual(device.json().companionContext, expected);
  assert.equal(device.json().accountProof, undefined);
  assert.equal(device.headers['cache-control'], 'no-store');
  const web = await get({ cookie: 'zoo_account=valid-cookie' });
  assert.equal(web.statusCode, 200);
  assert.deepEqual(web.json().companionContext, expected);
  assert.equal((await get({})).statusCode, 401);
  assert.equal((await get(undefined, '?roomId=other-room')).statusCode, 403);
  assert.equal((await get({ cookie: 'zoo_account=valid-cookie' }, '?roomId=other-room')).statusCode, 403);

  for (const mismatch of [{ accountId: 'old-account' }, { roomId: 'old-room' }, { playerId: 'old-seat' }]) {
    companionContext = { ...expected, ...mismatch };
    const response = await get();
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().companionContext, undefined, 'a stale scope is omitted instead of replacing current room data');
  }
  companionContext = undefined;
  assert.equal((await get()).json().companionContext, undefined, 'older servers need not provide the additive context');
  companionContext = expected;
  leftRoom = true;
  const left = await get();
  assert.equal(left.statusCode, 403);
  assert.equal(left.json().companionContext, undefined, 'leaving the room revokes context together with tasks');
});
