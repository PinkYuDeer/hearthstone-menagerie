import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlatformApp } from '../../services/platform/app.ts';
import { DEFAULT_LIMITS } from '../../services/platform/contracts.ts';

test('only explicit workspace live-test contexts replace companion room links with credential-free scoped test links', async t => {
  const identity = { accountId: 'account', roomId: 'room/id', playerId: 'player', accountProof: 'private-account-proof' };
  const notification = { taskId: 'received', webPath: '/?room=room%2Fid' };
  const context = { ...identity, accountProof: undefined, webPath: '/?room=room%2Fid', receivedNotifications: [notification] };
  const expectedPath = '/live-test.html?roomId=room%2Fid';
  for (const [workspaceOnly, summaryRoomId, rewrite, hasWebOrigin = true] of [
    [true, identity.roomId, true], [undefined, identity.roomId, false],
    [false, identity.roomId, false], ['true', identity.roomId, false],
    [true, 'foreign-room', false], [true, undefined, false], [true, identity.roomId, false, false],
  ]) await t.test(`${String(workspaceOnly)} / ${String(summaryRoomId)}`, async t => {
    const store = { epoch: 'test-epoch', limits: DEFAULT_LIMITS,
      async device() { return identity; }, async syncLegacyTasks() {},
      async tasks() { return { tasks: [{ taskId: 'open', webPath: notification.webPath, fields: [] }], devices: [] }; } };
    const app = await createPlatformApp({ role: 'api', store, workspaceOnly, ...(hasWebOrigin ? { webOrigin: 'http://127.0.0.1:4175' } : {}),
      internalToken: 'workspace-test-secret-at-least-32bytes', pairingSecret: 'workspace-test-secret-at-least-32bytes',
      bridge: async () => ({ valid: true, tasks: [], companionContext: context,
        ...(summaryRoomId ? { matchSummary: { roomId: summaryRoomId } } : {}) }) });
    t.after(() => app.close());
    const response = await app.inject({ method: 'GET', url: '/api/v1/me/tasks', headers: { authorization: 'Bearer zdev_fixture' } });
    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.equal(body.companionContext.webPath, rewrite ? expectedPath : context.webPath);
    assert.equal(body.companionContext.receivedNotifications[0].webPath, rewrite ? expectedPath : notification.webPath);
    // Test-page fallback is a workspace presentation feature. Formal and
    // unconfigured services retain the task's authoritative room-page link.
    assert.equal(body.tasks[0].webPath, rewrite ? expectedPath
      : workspaceOnly === true && hasWebOrigin ? '/live-test.html' : notification.webPath);
    assert.equal(JSON.stringify(body).includes(identity.accountProof), false);
    assert.equal(context.webPath, '/?room=room%2Fid', 'presentation rewriting does not mutate the bridge authority result');
  });
});
