import { DemoRooms } from '../../lib/demo-rooms.mjs';
import { combatScope } from '../../lib/ingest-combat-common.mjs';

/** Synthetic proof stays in the isolated demo engine. Review uses the actual
 * domain capability and never touches a real account, ingest source or wallet. */
export function combatDemoFixture(mode = 'judge') {
  const rooms = new DemoRooms({ formalCompanionDemo: true, now: () => 100000, random: max => Math.max(0, max - 1) });
  const accountId = `combat-demo-${mode}`, created = rooms.create({ accountId });
  const entry = rooms.rooms.get(created.room.id), id = entry.roomId, token = entry.session.token;
  rooms.action(id, token, { type: 'demo_mode', mode }, accountId);
  for (let index = 0; index < 8; index++) entry.controller.fillSeat(id, token);
  const room = () => entry.engine.getPrivateRoom(id), ids = room().players.map(player => player.id);
  Object.assign(room(), { phase: 'playing', formalCompanion: { version: 2, roomRound: 1, gameUuid: 'isolated-combat-demo' } });
  Object.assign(room().current, { rulesVersion: '1013', companionAttemptId: 'isolated-combat-attempt', skills: [],
    picks: Object.fromEntries(ids.map(playerId => [playerId, 14])), rankings: ids,
    eliminationRounds: Object.fromEntries(ids.slice(1).map(playerId => [playerId, playerId === ids[1] ? 1 : 12])) });
  entry.engine.applyCompanionAction(id, { type: 'record_combat', killerId: ids[0], victimId: ids[1],
    gameRound: 1, lethal: true, ingestEvidenceVersion: 2 });
  const event = room().current.combatEvents[0], key = `1:${ids[1]}`;
  room().formalCompanion.combatRegistrations = { [key]: { eventId: event.id, killerId: ids[0], victimId: ids[1], gameRound: 1 } };
  entry.engine.applyIngestCombatEvidence(id);
  room().current.ingestCombatLedger.proof = { version: 1, scope: combatScope(room()), rulesVersion: '1013',
    digest: 'demo-proof-current', ruleTerminalRound: null, battles: [], eliminations: [], terminalArmor: [], roundEndLiving: [],
    missing: [], conflicts: [], kills: [{ key: `kill:${ids[1]}`, gameRound: 1, killerId: ids[2], victimId: ids[1],
      state: 'satisfied', evidenceDigest: 'demo-kill-current', evidenceRefs: [{ eventId: 'isolated-demo-result' }] }] };
  entry.engine.applyIngestCombatEvidence(id);
  entry.paused = true; entry.waiting = true; entry.viewerPlayerId = entry.openingPlayerId = ids[0];
  if (mode === 'test') entry.observer.view = 'judge';
  entry.snapshotKey = null;
  const review = () => room().current.ingestCombatReviews.find(item => item.kind === 'combat_evidence' && item.status === 'pending');
  const decision = (value, fields = {}, endpoint = 'action') => rooms[endpoint](id, token, {
    type: endpoint === 'action' ? 'review_ingest_combat_evidence' : 'ingest_combat_evidence_review',
    revision: room().revision, reviewId: review()?.id, evidenceDigest: review()?.evidenceDigest,
    decision: value, note: '独立演示复核真实战斗登记', ...fields }, accountId);
  return { rooms, entry, id, token, ids, accountId, room, review, decision };
}
