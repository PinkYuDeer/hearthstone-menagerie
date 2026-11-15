import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import assert from 'node:assert/strict';

/** Fixtures unrelated to opening instructions close the field-wide notice of an
 * automatically declared pangolin: it takes effect without judge approval, and
 * the judge confirms that every player knows it. */
export function confirmEntryNotices(engine, roomId, judge, action) {
  const act = (type, payload) => {
    if (action) return action(type, payload);
    const room = engine.getPrivateRoom(roomId);
    return engine.action(roomId, judge.token, { type, ...payload, revision: room.revision });
  };
  const currentRoom = engine.getPrivateRoom(roomId);
  const notices = declarationUses(currentRoom).filter(request => request.originReason === 'entry_execution'
    && ['pending', 'approved'].includes(declarationReview(currentRoom, request)?.status));
  for (const request of notices) {
    const room = engine.getPrivateRoom(roomId);
    const current = (room.current.records.receipts.declarationReceipts ?? []).find(item => item.id === request.id);
    const [type, payload] = declarationReview(room, request)?.status === 'pending'
      ? ['resolve_skill', { requestId: request.id, approved: true }]
      : current?.collaboration && !current.collaboration.completedAt && !current.collaboration.judgeNotificationConfirmation
        ? ['confirm_skill_notification', { requestId: request.id, allPlayersInformed: true }] : [];
    if (!type) continue;
    act(type, payload);
    assert.equal(declarationReview(engine.getPrivateRoom(roomId), request).status, 'approved');
  }
  // The new layer records an automatic opening instruction as kernel obligations
  // only, with no skills[] row: deliver it, then let the judge confirm all players
  // informed so the acknowledgement receipts close before pregame->playing.
  const room = engine.getPrivateRoom(roomId);
  if (room.current.ruleProjection === undefined) return engine.getRoom(roomId);
  const roots = new Map();
  for (const row of Object.values(room.current.obligations ?? {}))
    if (row.kind === 'acknowledge' && row.state === 'open') {
      const requestId = row.useId ?? row.instanceId;
      if (requestId && !declarationUses(room).some(use => use.id === requestId)) roots.set(requestId, row);
    }
  for (const requestId of roots.keys()) {
    act('acknowledge_skill', { requestId });
    act('confirm_skill_notification', { requestId, allPlayersInformed: true });
  }
  return engine.getRoom(roomId);
}
