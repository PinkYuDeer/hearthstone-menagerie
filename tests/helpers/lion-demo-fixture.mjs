import { DemoRooms } from '../../lib/demo-rooms.mjs';
import { recordAcceptedSettlementFact } from '../../lib/ingest-settlement-ledger.mjs';

/** Synthetic accepted demo facts stay inside the in-memory demo engine.
 * Declarations, binding, suspension and review use ordinary domain methods. */
export function lionDemoFixture(mode = 'judge', { formalEnabled = true } = {}) {
  const rooms = new DemoRooms({ formalCompanionDemo: formalEnabled, now: () => 100000,
    random: max => Math.max(0, max - 1) });
  const accountId = 'isolated-lion-demo-account', created = rooms.create({ accountId });
  const entry = rooms.rooms.get(created.room.id), id = entry.roomId, token = entry.session.token;
  rooms.action(id, token, { type: 'demo_mode', mode }, accountId);
  for (let i = 0; i < 8; i++) entry.controller.fillSeat(id, token);
  const room = () => entry.engine.getPrivateRoom(id), ids = room().players.map(player => player.id);
  Object.assign(room(), { phase: 'playing', formalCompanion: { version: 2, roomRound: 1, gameUuid: 'isolated-lion-demo-game',
    gameClockRevision: 1, gameClockBinding: { roomRound: 1, gameUuid: 'isolated-lion-demo-game' },
    gameClock: { gameRound: 10, phase: 'recruit', evidenceFactId: 'isolated-lion-clock' } } });
  Object.assign(room().current, { rulesVersion: '1013', companionAttemptId: 'isolated-lion-demo-attempt',
    skills: [], picks: Object.fromEntries(ids.map((playerId, index) => [playerId, index === 0 ? 1 : 14])) });
  const act = (actorToken, type, fields = {}) => entry.engine.action(id, actorToken,
    { type, revision: room().revision, ...fields });
  const playerToken = playerId => entry.controller.botToken(room(), playerId);
  act(playerToken(ids[0]), 'request_skill', { payload: { gameRound: 10 } });
  const requestId = room().current.skills.find(request => request.playerId === ids[0] && request.kind !== 'copy').id;
  act(token, 'resolve_skill', { requestId, approved: true });
  let cursor = 0;
  const board = (order = ids) => {
    room().formalCompanion.gameClock = { gameRound: 11, phase: 'recruit', evidenceFactId: 'isolated-lion-clock-eleven' };
    recordAcceptedSettlementFact(room(), { kind: 'leaderboard.snapshot', type: 'fact', gameRound: 11,
      value: { phase: 'recruit', boundary: 'round_start', players: order.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) },
      event: { cursor: ++cursor, eventId: `isolated-lion-board-${cursor}`, sealId: `isolated-lion-seal-${cursor}`,
        roomRev: cursor, contextRevision: room().revision } });
    entry.engine.applyIngestLionEvidence(id);
  };
  const request = () => room().current.skills.find(item => item.id === requestId);
  const target = () => room().current.formalLionTargets?.[11]?.byRequestId?.[requestId];
  const review = () => room().current.ingestLionReviews?.find(item => item.requestId === requestId && item.status === 'pending');
  board();
  act(playerToken(ids[7]), 'acknowledge_skill_collaboration', { requestId });
  board([...ids.slice(1), ids[0]]);
  entry.paused = true; entry.waiting = true; entry.viewerPlayerId = entry.openingPlayerId = ids[0];
  if (mode === 'test') entry.observer.view = 'judge';
  entry.snapshotKey = null;
  const decision = (value, fields = {}, endpoint = 'action') => {
    const item = review();
    return rooms[endpoint](id, token, { type: endpoint === 'companion' ? 'ingest_lion_review' : 'review_ingest_lion',
      revision: room().revision, reviewId: item?.id, evidenceDigest: item?.evidenceDigest,
      decision: value, note: '独立演示核对第十一回合完整真实榜', ...fields }, accountId);
  };
  return { rooms, entry, created, accountId, id, token, ids, room, act, playerToken, requestId, request, target, review, board, decision };
}
