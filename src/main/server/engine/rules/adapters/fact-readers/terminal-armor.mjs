import { terminalArmor as rawArmor, terminalArmorKeys as rawKeys } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { scopedKey, factRefs } from '#server/engine/rules/adapters/fact-readers/qualification.mjs';
import { keyObject, unknown, integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';

export const terminalArmorKeys = (room, context = {}) => rawKeys(room, context)
  .filter(key => context.requestId == null || key.requestId === context.requestId);
export function terminalArmor(room, key, context = {}) {
  const requested = keyObject(key).requestId;
  if (context.requestId != null && requested != null && requested !== context.requestId)
    return unknown('fact_scope_mismatch', 'armor.terminal');
  const armor = rawArmor(room, context.subjectId == null ? key : scopedKey(key, context), context);
  if (context.subjectId == null || armor.state !== 'known') return armor;
  const terminal = context.get('game.terminal', { kind: 'rules' });
  const refs = factRefs([...armor.refs, ...(terminal.refs ?? [])]);
  if (terminal.state === 'conflict') return { ...terminal, refs };
  if (armor.value.playerId !== context.subjectId || !integer(armor.value.gameRound))
    return { ...armor, state: 'unknown', value: null, refs, reason: 'terminal_armor_timing_missing' };
  if (terminal.state === 'known' && armor.value.gameRound !== terminal.value)
    return { ...armor, state: 'unknown', value: null, refs, reason: 'rooster_terminal_armor_stale' };
  return { ...armor, refs };
}
