import { active, integer, mergeRows, recordKeys, selected, known } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { sourceRefs } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { inRequest, scopedKey, factRefs } from '#server/engine/rules/adapters/fact-readers/qualification.mjs';

const current = row => row?.metric === 'courage' && active(row) && !row.withdrawn
  && !['rejected', 'withdrawn', 'superseded', 'revoked'].includes(row.status);
const number = value => typeof value === 'number' && Number.isFinite(value);
const player = value => typeof value === 'string' && value.length > 0;

export const courageKeys = (room, context = {}) => recordKeys('battleReports', row => current(row)
  && inRequest(row, context))(room);

/** Persisted battle observations only. Thresholds and reward belong to the animal. */
export function battleCourage(room, key, context = {}) {
  const rows = (room.current?.battleReports ?? []).filter(row => current(row) && inRequest(row, context)
    && selected(row, context.subjectId == null ? key : scopedKey(key, context)));
  const result = mergeRows(rows, row => row.status === 'approved' && integer(row.gameRound)
    && player(row.playerId) && player(row.opponentId) && row.playerId !== row.opponentId
    && number(row.selfHealth) && row.selfHealth > 0 && number(row.opponentHealth) && row.opponentHealth > 0
    && number(row.damage) && row.damage >= 0
    ? { playerId: row.playerId, opponentId: row.opponentId, gameRound: row.gameRound,
      selfHealth: row.selfHealth, opponentHealth: row.opponentHealth, damage: row.damage } : null,
  'battleReports', { refs: row => sourceRefs(room, row, 'battleReports') });
  if (context.subjectId == null || result.state !== 'known') return result;
  const battle = result.value;
  if (battle.playerId !== context.subjectId || [battle.playerId, battle.opponentId]
    .some(id => !(room.players ?? []).some(player => player.id === id)))
    return { ...result, state: 'unknown', value: null, reason: 'battle_participant_missing' };
  const deaths = [battle.playerId, battle.opponentId].map(playerId => context.get('eliminationRound', { playerId }));
  const refs = factRefs([...result.refs, ...deaths.flatMap(death => death.refs ?? [])]);
  const disputed = deaths.find(death => death.state === 'conflict');
  const eligibility = disputed ? { ...disputed, refs } : known(!deaths.some(death =>
    death.state === 'known' && death.value < battle.gameRound), result.source, { refs });
  return { ...result, refs, value: { ...battle, eligibility } };
}
