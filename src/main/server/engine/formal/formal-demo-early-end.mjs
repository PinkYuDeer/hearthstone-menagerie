import { createHash } from 'node:crypto';
import { combatScope } from "#server/ingest/combat/ingest-combat-state.mjs";
import { manualEarlyGameEndCandidate, manualEarlyGameEndAccepted,
  reviewManualEarlyGameEnd } from "#server/ingest/settlement/ingest-game-termination.mjs";

const clone = value => structuredClone(value);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** A throwaway teaching ledger expresses explicitly simulated human outcomes.
 * It never becomes a room's collector evidence, canonical outcome or score. */
function context(room, saved) {
  const teaching = clone(room), rankings = teaching.current.rankings ?? [];
  teaching.workflowVersion = 2;
  teaching.formalCompanion = { version: 2, roomRound: room.roundNumber,
    gameUuid: `demo-early-end-${room.id}-${room.roundNumber}` };
  teaching.current.companionAttemptId = 'demo-only-early-end';
  const ownership = { slots: {}, placements: {}, eliminations: {} };
  for (const [index, id] of rankings.entries()) {
    ownership.slots[index + 1] = { authority: 'human', value: id };
    ownership.placements[id] = { authority: 'human', value: index + 1 };
    if (teaching.current.eliminationRounds?.[id] != null)
      ownership.eliminations[id] = { authority: 'human', value: teaching.current.eliminationRounds[id] };
  }
  teaching.current.ingestSettlementLedger = { scope: combatScope(teaching), ownership };
  const basis = hash({ round: room.roundNumber, phase: room.phase, god: room.current.god,
    rankings, deaths: room.current.eliminationRounds, skills: room.current.skills,
    kills: room.current.combatEvents, reports: room.current.battleReports, damage: room.current.damageReports });
  const state = saved.demoEarlyGameEnd?.basis === basis ? clone(saved.demoEarlyGameEnd) : { basis };
  if (state.confirmation) teaching.current.manualEarlyGameEnd = clone(state.confirmation);
  teaching.current.manualEarlyGameEndGeneration = state.generation ?? 0;
  return { teaching, state };
}

export function projectDemoEarlyGameEnd(room, saved, viewer) {
  if (!viewer.isJudge) return null;
  const { teaching } = context(room, saved), candidate = manualEarlyGameEndCandidate(teaching);
  return candidate ? { ...candidate, confirmed: manualEarlyGameEndAccepted(teaching), simulated: true } : null;
}

export function applyDemoEarlyGameEnd({ room, saved, viewer, mode, payload, fail }) {
  if (!viewer.isJudge || !['judge', 'test'].includes(mode)) fail(403, '仅当前演示裁判可核对模拟提前终局');
  const { teaching, state } = context(room, saved);
  reviewManualEarlyGameEnd(teaching, payload, { name: room.judgeName ?? '演示裁判', role: 'judge' },
    (message, status = 400) => fail(status, message));
  state.confirmation = clone(teaching.current.manualEarlyGameEnd);
  state.generation = teaching.current.manualEarlyGameEndGeneration ?? 0;
  return state;
}
