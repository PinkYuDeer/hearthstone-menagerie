import assert from 'node:assert/strict';

/** Fixtures unrelated to opening instructions close the field-wide notice of an
 * automatically declared pangolin: it takes effect without judge approval, and
 * the judge confirms that every player knows it. */
export function confirmEntryNotices(engine, roomId, judge, action) {
  const notices = engine.getPrivateRoom(roomId).current.skills.filter(request => request.automaticReason === 'entry_execution'
    && ['pending', 'approved'].includes(request.status));
  for (const request of notices) {
    const room = engine.getPrivateRoom(roomId);
    const current = room.current.skills.find(item => item.id === request.id);
    const [type, payload] = current.status === 'pending'
      ? ['resolve_skill', { requestId: request.id, approved: true }]
      : current.collaboration && !current.collaboration.completedAt && !current.collaboration.judgeNotificationConfirmation
        ? ['confirm_skill_notification', { requestId: request.id, allPlayersInformed: true }] : [];
    if (!type) continue;
    if (action) action(type, payload);
    else engine.action(roomId, judge.token, { type, ...payload, revision: room.revision });
    assert.equal(engine.getPrivateRoom(roomId).current.skills.find(item => item.id === request.id).status, 'approved');
  }
  return engine.getRoom(roomId);
}
