import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import assert from 'node:assert/strict';
import { stored } from '#test/server/support/room-builder.mjs';

/** Fixtures unrelated to opening instructions close the field-wide notice of an
 * automatically declared pangolin: it takes effect without judge approval, and
 * the judge confirms that every player knows it. */
export function confirmEntryNotices(engine, roomId, judge, action) {
  const act = (type, payload) => {
    if (action) return action(type, payload);
    return engine.action(roomId, judge.token, { type, ...payload, revision: engine.roomRevision(roomId) });
  };
  const currentRoom = engine.getPrivateRoom(roomId);
  const notices = declarationUses(currentRoom).filter(request => request.originReason === 'entry_execution'
    && ['pending', 'approved'].includes(declarationReview(currentRoom, request)?.status));
  for (const request of notices) {
    const room = engine.getPrivateRoom(roomId);
    const current = (stored(room).receipts.declarationReceipts ?? []).find(item => item.id === request.id);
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
  if (stored(room).live.ruleProjection === undefined) return engine.getRoom(roomId);
  const roots = new Map();
  for (const row of Object.values(stored(room).live.obligations ?? {}))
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
