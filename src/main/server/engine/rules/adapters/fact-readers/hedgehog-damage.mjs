/** Damage qualification and exact ability timing belong to the fact boundary. */
import { damage as rawDamage, damageKeys as rawKeys } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { integer, unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { inRequest } from '#server/engine/rules/adapters/fact-readers/qualification.mjs';

export function damageKeys(room, context = {}) {
  return rawKeys(room, context).filter(key => context.subjectId == null || key.playerId === context.subjectId
    && inRequest(key, context, { physical: key.eventId != null }));
}
export function damage(room, key = {}, context = {}) {
  const result = rawDamage(room, key, context);
  if (context.subjectId == null) return result;
  if ((result.refs ?? []).some(ref => ref.key?.playerId !== context.subjectId
    || ref.identity?.eventId == null && context.requestId != null && ref.identity?.requestId !== context.requestId))
    return unknown('fact_missing', 'damage');
  if (result.state !== 'known') return result;
  const hit = result.value, manual = (result.refs ?? []).filter(ref => ref.qualification != null);
  if (hit.playerId !== context.subjectId) throw new TypeError('Invalid damage participant');
  // Current win/tie reports retain only their round and outcome; they attest no blood loss.
  if (['win', 'tie'].includes(hit.outcome)) {
    if (!integer(hit.gameRound)) throw new TypeError('Invalid damage round');
    return { ...result, value: { playerId: hit.playerId, gameRound: hit.gameRound, outcome: hit.outcome } };
  }
  if (hit.killerId === hit.playerId
    || !(room.players ?? []).some(player => player.id === hit.killerId)) throw new TypeError('Invalid damage participant');
  if (hit.damage != null && (!Number.isFinite(hit.damage) || hit.damage < 0)) throw new TypeError('Invalid damage');
  const thresholdMet = hit.damage == null && manual.some(ref => ref.qualification.judgeApproved
    && ref.qualification.damageProvided === false && ref.identity?.requestId === context.requestId);
  const reason = hit.damage == null && !thresholdMet ? 'damage_qualification_missing'
    : hit.gameRound == null && !manual.some(ref => ref.qualification.judgeApproved
      && ref.qualification.timing === 'request_window' && ref.identity?.requestId === context.requestId)
      ? 'damage_timing_missing' : null;
  if (reason) return { ...unknown(reason, result.source), refs: result.refs };
  if (hit.gameRound != null && !integer(hit.gameRound)) throw new TypeError('Invalid damage round');
  return { ...result, value: { playerId: hit.playerId, killerId: hit.killerId, gameRound: hit.gameRound ?? null,
    damage: hit.damage ?? null, thresholdMet, outcome: hit.outcome ?? 'loss',
    ...(hit.gameRound == null ? { timing: 'request_window' } : {}) } };
}
