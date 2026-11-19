/** Whether a stored combat result proves the battle, shared by battle.result, opponent.actual and darkGift.count. */
const qualities = new Set(['complete', 'partial', 'observed', 'observed_partial']);
const bindingIssues = new Set(['log_local_binding', 'manual_identity_binding']);
const gamePlayerId = value => Number.isSafeInteger(value) && value >= 0;
const loss = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A hero attack proves actual life/armor loss, not the attack's upper bound.
 * Core's explicit empty-board proof is the only zero-damage tie accepted here.
 * The caller binds both game player IDs and excludes previously dead opponents.
 */
export function combatResultBoundaryValue(event) {
  if (event?.kind !== 'combat_result' || event.phase !== 'combat'
      || !Number.isSafeInteger(event.gameRound) || event.gameRound < 1 || event.gameRound > 100) return null;
  const p = event.payload;
  if (!p || typeof p !== 'object' || Array.isArray(p)
      || p.round !== undefined && p.round !== event.gameRound
      || !gamePlayerId(p.localPlayerId) || !gamePlayerId(p.opponentPlayerId) || p.localPlayerId === p.opponentPlayerId
      || !qualities.has(p.quality) || !Array.isArray(p.issues) || p.issues.some(issue => !bindingIssues.has(issue))
      || Object.hasOwn(p, 'ghost') && typeof p.ghost !== 'boolean' || typeof p.lethal !== 'boolean'
      || ![p.healthLost, p.armorLost, p.damageApplied].every(loss)
      || !Number.isFinite(p.healthLost + p.armorLost) || p.healthLost + p.armorLost !== p.damageApplied) return null;
  const source = p.source;
  if (p.outcome === 'tie') {
    if (source?.kind !== 'combat_board_clear' || source.evidence !== 'observed_both_boards_eliminated'
        || p.damageApplied !== 0 || p.lethal !== false) return null;
  } else if (p.outcome === 'win' || p.outcome === 'loss') {
    if (source?.kind !== 'hero_attack') return null;
    if (source.evidence === 'observed_hero_attack_prevented') {
      if (p.damageApplied !== 0 || p.lethal !== false) return null;
    } else if (source.evidence !== 'observed_hero_attack_result' || p.damageApplied === 0) return null;
  } else return null;
  return { opponentPlayerId: p.opponentPlayerId, outcome: p.outcome,
    healthLost: p.healthLost, armorLost: p.armorLost, damageApplied: p.damageApplied,
    lethal: p.lethal, ghost: p.ghost ?? null };
}

/** Damage attribution excludes a ghost; ending the owner's recruit window does
 * not. Both callers still require the same original Core result proof. */
export function actualBattleValue(event) {
  const result = combatResultBoundaryValue(event);
  return result && result.ghost !== true ? { ...result, ghost: false } : null;
}

/** The stored result itself proves its boundary. Identities are already mapped to room players, so numeric
 * stand-ins keep the strict validator without treating a missing ghost as false. */
export const combatResultProven = (record, gameRound) => !!combatResultBoundaryValue({ kind: record.value?.kind,
  gameRound, phase: record.phase, payload: { ...record.value, localPlayerId: 0, opponentPlayerId: 1 } });

/** A proven result against a living opponent; a ghost result proves the battle but not a real opponent. */
export const actualCombatResult = (record, gameRound) => combatResultProven(record, gameRound) && record.value.ghost !== true;
