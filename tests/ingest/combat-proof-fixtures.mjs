import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';
import { combatScope } from '../../lib/ingest-combat-common.mjs';
import { applyIngestCombatRecord } from '../../lib/ingest-combat-adapter.mjs';
import { applyIngestCombatLedger, reviewIngestCombatEvidence } from '../../lib/ingest-combat-ledger.mjs';

export const ids = Array.from({ length: 8 }, (_, index) => `combat-p${index + 1}`);
export function room() {
  return { id: 'combat-room', revision: 100, roundNumber: 1, workflowVersion: 2, phase: 'playing', rounds: [],
    players: ids.map((id, index) => ({ id, name: `Combat${index + 1}`, fullBattleTag: `Combat${index + 1}#1000`, seat: index + 1, managed: false, accountId: `a${index + 1}` })),
    formalCompanion: { version: 2, roomRound: 1, gameUuid: 'combat-game' },
    current: { rulesVersion: '1013', companionAttemptId: 'combat-attempt', picks: Object.fromEntries(ids.map(id => [id, 14])),
      rankings: Array(8).fill(null), eliminationRounds: {}, skills: [], combatEvents: [], combatReports: [],
      battleReports: [], damageReports: [], postgameCombatChecks: [] } };
}
export function fact(value, data) {
  return { status: 'accepted', authority: 'ingest_auto', scope: combatScope(value), eventId: 'accepted-event',
    sealId: 'accepted-seal', cursor: 1, roomRev: 1, contextRevision: 1, value: data };
}
export function board(value, round, health = {}) {
  value.current.ingestSettlementLedger ??= { acceptedFacts: { roundStartBoards: {}, eliminations: {}, placements: {} } };
  value.current.ingestSettlementLedger.acceptedFacts.roundStartBoards[round] = fact(value,
    { gameRound: round, phase: 'recruit', boundary: 'round_start', players: ids.map((playerId, index) =>
      ({ playerId, place: index + 1, health: health[playerId] ?? 30 })) });
}
export function death(value, id, round) {
  value.current.ingestSettlementLedger.acceptedFacts.eliminations[id] = fact(value, round);
  value.current.eliminationRounds[id] = round;
}
export function snapshot(value, { round = 1, outcome = 'win', lethal = true, actual = 15, armorLost = 0,
  mirror = true, closed = true, ghost = false, unknown = false, correction = null, gameIdsDiffer = true,
  setup = [20, 30], observedAt = '2026-11-01T12:00:00Z' } = {}) {
  const context = { roomId: value.id, roomRound: value.roundNumber, gameUuid: value.formalCompanion.gameUuid,
    attemptId: value.current.companionAttemptId, revision: value.revision, players: value.players,
    sourceGameUuids: Object.fromEntries([0, ...(mirror ? [1] : [])].map(index => [`s${index + 1}`, gameIdsDiffer ? `agent-s${index + 1}` : 'combat-game'])),
    bindings: Object.fromEntries([0, ...(mirror ? [1] : [])].map(index => [`s${index + 1}`,
      Object.fromEntries(ids.map((id, i) => [i + 1, id]))])) };
  const sources = [0, ...(mirror ? [1] : [])].map(index => {
    const owner = index + 1, sourceId = `s${owner}`;
    const sourceContext = { gameUuid: gameIdsDiffer ? `agent-s${owner}` : 'combat-game', gameType: 'friendly',
      localRole: 'player', localPlayerId: owner, perspectiveOwner: owner, intervalId: `own-${owner}` };
    const record = (seq, data, extra = {}) => ({ seq, observedRound: round, phase: 'combat', visibility: 'public',
      evidence: { eventId: `${sourceId}:${seq}`, sourceSequence: seq, observedAt }, sourceContext, value: data, ...extra });
    const currentOutcome = index ? ({ win: 'loss', loss: 'win', tie: 'tie' })[outcome] : outcome;
    const actualValue = { kind: 'combat_result', round, localPlayerId: owner, opponentPlayerId: index ? 1 : 2,
      outcome: unknown ? 'unknown' : currentOutcome, quality: 'observed_partial', pairingScope: 'combat_start', issues: [],
      healthLost: unknown ? null : actual - armorLost, armorLost: unknown ? null : armorLost,
      damageApplied: unknown ? null : actual, lethal: unknown ? null : lethal,
      source: unknown ? null : { kind: outcome === 'tie' ? 'combat_board_clear' : 'hero_attack',
        evidence: outcome === 'tie' ? 'observed_both_boards_eliminated' : actual ? 'observed_hero_attack_result' : 'observed_hero_attack_prevented' } };
    const battles = [record(1, { kind: 'combat_pairing', localPlayerId: owner, opponentPlayerId: index ? 1 : 2,
      pairingScope: 'combat_start', ghost, players: [{ playerId: 1, health: 30 }, { playerId: 2, health: 30 }] }), record(3, actualValue)];
    if (correction) battles.push(record(4, { ...actualValue, ...correction }));
    const openings = [record(2, { kind: 'board_snapshot', localPlayerId: owner, opponentPlayerId: index ? 1 : 2,
      quality: 'complete', trigger: 'combat_setup_complete', friendlyBoardComplete: true, opponentBoardComplete: true,
      friendlyBoard: [], opponentBoard: [], players: [{ playerId: 1, health: setup[0], armor: 50, tavernTier: 3 },
        { playerId: 2, health: setup[1], armor: 0, tavernTier: 3 }] }, { visibility: 'owner_private', ownerPlayerId: owner })];
    return { sourceId, accountId: `a${owner}`, summary: { captureId: sourceId, throughSeq: correction ? 5 : 4,
      context: sourceContext, identities: Object.fromEntries(value.players.map((player, i) => [i + 1,
        { playerId: i + 1, fullBattleTag: player.fullBattleTag }])), rounds: { [round]: { round, battles, combatOpenings: openings,
        firstSeq: 1, lastSeq: correction ? 5 : 4, closed, ...(closed ? { confirmedBy: { eventId: `${sourceId}:closed` } } : {}),
        protections: [], affordability: [], activities: [], selections: {}, recruitment: [], buildObservations: [],
        boundaries: [], continuity: [], players: {}, placements: [] } } } };
  });
  return createRuleSnapshot({ context, sources });
}
export function harness(value = room()) {
  const actions = []; let sequence = 0;
  const fail = (message, status = 409) => { throw Object.assign(new Error(message), { status }); };
  const action = payload => {
    // Deliberately replace the room, as the real engine does. This catches any
    // ledger that writes a stale saved/data reference after a domain mutation.
    value = structuredClone(value);
    return applyIngestCombatRecord({ room: () => value, refresh: () => {}, domain: domain => {
      value = structuredClone(value);
      const field = { record_combat: 'combatEvents', report_skunk_damage: 'damageReports',
        record_skill_battle: 'battleReports', submit_postgame_combat_check: 'postgameCombatChecks' }[domain.type];
      value.current[field].push({ ...domain, id: `domain-${++sequence}`, status: field === 'combatEvents' ? undefined : 'approved' });
    } }, payload, fail);
  };
  return { get value() { return value; }, actions, apply: snap => applyIngestCombatLedger({ room: () => value, snapshot: snap,
    action: payload => { actions.push(structuredClone(payload)); return action(payload); } }),
  review: (item, decision, extra = {}) => reviewIngestCombatEvidence({ room: () => value, action },
    { type: 'review_ingest_combat_evidence', reviewId: item.id, evidenceDigest: item.evidenceDigest, decision, note: 'Verified real facts', ...extra },
    { name: 'CombatJudge', role: 'judge' }, fail) };
}
