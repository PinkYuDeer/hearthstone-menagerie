import assert from 'node:assert/strict';

/** Fixtures unrelated to opening instructions still perform the judge's
 * required confirmation for automatically declared pangolin abilities. */
export function confirmEntryNotices(engine, roomId, judge, action) {
  const notices = engine.getPrivateRoom(roomId).current.skills.filter(request => request.status === 'pending' && request.automaticReason === 'entry_execution');
  for (const request of notices) {
    const room = engine.getPrivateRoom(roomId);
    const payload = { requestId: request.id, approved: true };
    if (action) action('resolve_skill', payload);
    else engine.action(roomId, judge.token, { type: 'resolve_skill', ...payload, revision: room.revision });
    assert.equal(engine.getPrivateRoom(roomId).current.skills.find(item => item.id === request.id).status, 'approved');
  }
  return engine.getRoom(roomId);
}
