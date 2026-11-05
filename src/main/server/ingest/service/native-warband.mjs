// TAG_RACE from the installed Assembly-CSharp.dll (2026-11-02): the
// Battlegrounds tribes plus ALL. Unrecognized/future enums are not guessed.
const RACES = new Map([[11, 'UNDEAD'], [14, 'MURLOC'], [15, 'DEMON'], [17, 'MECHANICAL'],
  [18, 'ELEMENTAL'], [20, 'BEAST'], [23, 'PIRATE'], [24, 'DRAGON'], [26, 'ALL'],
  [43, 'QUILBOAR'], [92, 'NAGA'], [126, 'ABERRATION']]);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));
const integer = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
export const nativeTimestamp = value => typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value));

export function validNativeWarbandPayload(payload) {
  if (!exact(payload, ['gameUuid', 'players', 'evidence', 'quality', 'roundAssociation', 'autoAdjudication'])
      || typeof payload.gameUuid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(payload.gameUuid)
      || payload.evidence !== 'client_native_race_counts' || payload.quality !== 'supplementary'
      || payload.roundAssociation !== 'unknown' || payload.autoAdjudication !== false
      || !Array.isArray(payload.players) || payload.players.length < 1 || payload.players.length > 8) return false;
  const players = new Set();
  return payload.players.every(player => {
    if (!exact(player, ['playerId', 'races']) || !integer(player.playerId, 1, 100) || players.has(player.playerId)
        || !Array.isArray(player.races) || player.races.length > RACES.size) return false;
    players.add(player.playerId);
    const races = new Map();
    for (const race of player.races) {
      if (!exact(race, ['raceId', 'count']) || !RACES.has(race.raceId) || !integer(race.count, 0, 7)
          || races.has(race.raceId)) return false;
      races.set(race.raceId, race.count);
    }
    const all = races.get(26) ?? 0;
    return [...races].every(([id, count]) => id === 26 || count + all <= 7);
  });
}

// Match PlayerLeaderboardRecentCombatsPanel.SetRaces, including the ALL-only
// branch. This is a summary of the game's cached counters, not a board count.
export function nativeWarbandTribe(races) {
  const all = races.find(row => row.raceId === 26)?.count ?? 0;
  let highest = all, runnerUp = 0, tribe = null;
  for (const row of races) {
    if (row.raceId === 26) continue;
    const count = row.count + all;
    if (count >= highest && count > 0) { runnerUp = highest; highest = count; tribe = RACES.get(row.raceId); }
    else if (count >= runnerUp && count > 0) runnerUp = count;
  }
  if (highest === 0) return { state: 'unknown', tribe: null };
  if (tribe === null || highest === runnerUp) return { state: 'mixed', tribe: null };
  return { state: 'single', tribe, count: highest };
}

export function nativeWarbandRows(event, context) {
  const p = event.payload, local = context.localPlayerId ?? context.localPlayer?.playerId;
  const owner = object(context.perspectiveOwner) ? context.perspectiveOwner.playerId : context.perspectiveOwner;
  if (event.kind !== 'native_warband_summary' || !validNativeWarbandPayload(p)
      || event.visibility !== 'public' || event.evidence?.ownerPlayerId != null || !nativeTimestamp(event.observedAt)
      || (context.localRole ?? context.role) !== 'player' || context.isSpectating === true
      || local == null || owner == null || String(local) !== String(owner)
      || p.gameUuid !== (Object.hasOwn(context, 'physicalGameUuid') ? context.physicalGameUuid
        : context.gameUuid?.startsWith('agent-') ? null : context.gameUuid)) return [];
  return p.players.map(player => ({ playerId: player.playerId, value: nativeWarbandTribe(player.races) }));
}

export function validNativeTribe(value, { projected = false } = {}) {
  if (!object(value) || !['single', 'mixed', 'unknown', ...(projected ? ['conflict'] : [])].includes(value.state)) return false;
  const single = value.state === 'single';
  return single ? [...RACES.values()].includes(value.tribe) && value.tribe !== 'ALL' && integer(value.count, 1, 7)
    : value.tribe === null && !Object.hasOwn(value, 'count');
}

// Observation metadata is outside claim.value so agreeing sources sampled
// at different times cannot create a false disagreement.
export function nativeTribeFact(candidate) {
  const refs = candidate.evidenceRefs ?? [];
  const observedAt = refs.map(ref => ref.observedAt).filter(nativeTimestamp).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  return { ...(candidate.conflict ? { state: 'conflict', tribe: null } : candidate.value),
    source: 'native_summary', sourceRound: null, observedRound: candidate.observedRound ?? null, observedAt };
}
