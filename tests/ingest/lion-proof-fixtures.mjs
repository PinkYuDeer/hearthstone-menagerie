import { applyLionTargetEvidence, lionScope } from '../../lib/lion-rule.mjs';
import { applyIngestLionLedger, reviewIngestLionEvidence } from '../../lib/ingest-lion-ledger.mjs';

export const ids = Array.from({ length: 8 }, (_, index) => `lion-p${index + 1}`);
export const rows = (order = ids, health = {}) => order.map((playerId, index) => ({ playerId, place: index + 1,
  health: Object.hasOwn(health, playerId) ? health[playerId] : 30 }));
export function room() {
  return { id: 'lion-proof-room', roundNumber: 1, phase: 'playing', workflowVersion: 2, rounds: [],
    players: ids.map((id, index) => ({ id, name: `Lion${index + 1}`, seat: index + 1, managed: false })),
    formalCompanion: { version: 2, roomRound: 1, gameUuid: 'lion-game' },
    current: { rulesVersion: '1013', companionAttemptId: 'lion-attempt', picks: Object.fromEntries(ids.map(id => [id, 1])),
      rankings: Array(8).fill(null), eliminationRounds: {}, combatEvents: [],
      skills: [{ id: 'lion-request', playerId: ids[0], roleId: 1, status: 'approved', kind: 'use',
        lionSelection: 'last_survivor_at_recruit_start', payload: { gameRound: 10, effectiveRound: 11 } }] } };
}
export function board(value, { gameRound = 11, players = rows(), ...change } = {}) {
  value.current.ingestSettlementLedger ??= { scope: lionScope(value), acceptedFacts: { roundStartBoards: {} } };
  return value.current.ingestSettlementLedger.acceptedFacts.roundStartBoards[gameRound] = {
    status: 'accepted', authority: 'ingest_auto', scope: lionScope(value), eventId: 'event-1', sealId: 'seal-1',
    cursor: 1, roomRev: 1, contextRevision: 1,
    value: { gameRound, phase: 'recruit', boundary: 'round_start', players: structuredClone(players) }, ...change };
}
export function clock(value, gameRound, phase = 'complete') {
  Object.assign(value.formalCompanion, { gameClock: { gameRound, phase, evidenceFactId: 'clock-proof' },
    gameClockBinding: { roomRound: value.roundNumber, gameUuid: value.formalCompanion.gameUuid }, gameClockRevision: 1 });
}
export function god(value, index) {
  value.god = { id: 'lion-judge' };
  value.current.picks = Object.fromEntries(ids.map(id => [id, 14]));
  Object.assign(value.current.skills[0], { actorType: 'god', ownerId: 'lion-judge', playerId: ids[index] });
  value.current.god = { borrowedRoleId: 1, boundPlayerId: ids[index] };
}
export function harness(value = room()) {
  const actions = [], action = fields => {
    const request = value.current.skills.find(item => item.id === fields.requestId);
    applyLionTargetEvidence(value, request, fields, { at: '2026-11-01T12:00:00Z' });
    actions.push(structuredClone(fields));
  };
  const ctx = { room: () => value, action };
  return { value, actions, ctx, apply: () => applyIngestLionLedger(ctx),
    review: (item, decision, extra = {}) => reviewIngestLionEvidence(ctx,
      { type: 'review_ingest_lion', reviewId: item.id, evidenceDigest: item.evidenceDigest, decision, ...extra },
      { name: 'LionJudge', role: 'judge' }, (message, status) => { throw Object.assign(new Error(message), { status }); }) };
}
