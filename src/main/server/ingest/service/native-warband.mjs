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
