/** Whether a stored combat result proves the battle, shared by battle.result, opponent.actual and darkGift.count. */
const qualities = new Set(['complete', 'partial', 'observed', 'observed_partial']);
const bindingIssues = new Set(['log_local_binding', 'manual_identity_binding']);
const loss = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A hero attack proves actual life/armor loss, not the attack's upper bound.
 * Core's explicit empty-board proof is the only zero-damage tie accepted here.
 * Opponent identity and life at combat start are separate facts.
 */
export function combatResultProven(record, gameRound) {
  const p = record.value;
  if (p?.kind !== 'combat_result' || record.phase !== 'combat'
      || !Number.isSafeInteger(gameRound) || gameRound < 1 || gameRound > 100
      || p.round !== undefined && p.round !== gameRound
      || !qualities.has(p.quality) || !Array.isArray(p.issues) || p.issues.some(issue => !bindingIssues.has(issue))
      || typeof p.lethal !== 'boolean'
      || ![p.healthLost, p.armorLost, p.damageApplied].every(loss)
      || !Number.isFinite(p.healthLost + p.armorLost) || p.healthLost + p.armorLost !== p.damageApplied) return false;
  const source = p.source;
  if (p.outcome === 'tie') {
    return source?.kind === 'combat_board_clear' && source.evidence === 'observed_both_boards_eliminated'
      && p.damageApplied === 0 && !p.lethal;
  }
  if (!['win', 'loss'].includes(p.outcome) || source?.kind !== 'hero_attack') return false;
  if (source.evidence === 'observed_hero_attack_prevented') return p.damageApplied === 0 && !p.lethal;
  return source.evidence === 'observed_hero_attack_result' && p.damageApplied > 0;
}
