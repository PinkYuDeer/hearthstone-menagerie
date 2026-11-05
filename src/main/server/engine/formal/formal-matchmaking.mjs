// Ephemeral display observations. These never enter game evidence or scoring.
export const MATCHMAKING_STAGES = Object.freeze(['matching', 'connecting', 'waiting_hero_selection', 'idle']);
export function validMatchmaking(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(key => ['stage', 'observedAt', 'attemptId', 'sequence'].includes(key))
    && MATCHMAKING_STAGES.includes(value.stage)
    && typeof value.observedAt === 'string' && value.observedAt.length <= 64 && Number.isFinite(Date.parse(value.observedAt))
    && typeof value.attemptId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value.attemptId)
    && Number.isSafeInteger(value.sequence) && value.sequence > 0;
}

export function reduceMatchmaking(previous, value, scope, now, ttl = 90000) {
  if (!validMatchmaking(value) || !scope.captureId) return previous;
  const at = Date.parse(value.observedAt);
  if (at > now + 5000 || now - at >= ttl || at < (scope.eligibleAt || 0)) return previous;
  const sameAttempt = previous?.attemptId === value.attemptId;
  if (previous && (at < previous.at || previous.retired.includes(value.attemptId))) return previous;
  if (sameAttempt && (previous.roomId !== scope.roomId || previous.roundNumber !== scope.roundNumber
      || (previous.companionAttemptId ?? '') !== (scope.companionAttemptId ?? '')
      || previous.captureId !== scope.captureId || previous.playerId !== scope.playerId
      || value.sequence <= previous.sequence || previous.stage === 'idle'
      || MATCHMAKING_STAGES.indexOf(value.stage) < MATCHMAKING_STAGES.indexOf(previous.stage)
      || previous.sessionId && scope.sessionId !== previous.sessionId)) return previous;
  // A new attempt is proven by a newer observation, never by a replay at the
  // exact same time from a different capture/room.
  if (previous && !sameAttempt && at <= previous.at) return previous;
  return { ...scope, ...value, at, sessionId: scope.sessionId || (sameAttempt ? previous.sessionId : null),
    retired: [...(previous?.retired ?? []), ...(!sameAttempt && previous ? [previous.attemptId] : [])].slice(-64) };
}

export function projectMatchmaking(room, observations, contacts, now, ttl = 90000) {
  if (!['pregame', 'playing'].includes(room.phase) || (room.current?.rankings ?? []).some(Boolean)) return null;
  const current = observations.filter(value => {
    const contact = contacts.get(`${room.id}:${value.playerId}`);
    return value.stage !== 'idle' && value.roomId === room.id && value.roundNumber === room.roundNumber
      && value.at <= now + 5000 && now - value.at < ttl && contact && now - contact.at < ttl
      && contact.accountId === value.accountId && contact.captureId === value.captureId
      && contact.roundNumber === room.roundNumber && (!value.sessionId || value.sessionId === contact.sessionId)
      && (contact.companionAttemptId ?? '') === (room.current?.companionAttemptId ?? '')
      && (value.companionAttemptId ?? '') === (room.current?.companionAttemptId ?? '')
      && room.players.some(player => player.id === value.playerId && !player.managed && !player.testBot
        && (player.membership ?? 'active') === 'active' && player.name === value.accountName);
  });
  if (!current.length) return null;
  const best = current.sort((a, b) => MATCHMAKING_STAGES.indexOf(b.stage) - MATCHMAKING_STAGES.indexOf(a.stage) || b.at - a.at)[0];
  return { stage: best.stage, roomId: room.id, roundNumber: room.roundNumber, observedAt: best.observedAt };
}
