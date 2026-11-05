import { createHash } from 'node:crypto';

export function gameAccountKey(identity) {
  const hi = identity?.account?.hi ?? identity?.accountHi, lo = identity?.account?.lo ?? identity?.accountLo;
  return /^\d+$/.test(String(hi ?? '')) && /^\d+$/.test(String(lo ?? '')) && String(lo) !== '0'
    ? JSON.stringify([String(hi), String(lo)]) : null;
}

/** Bartenders have the zero account; display names and source player numbers
 * are deliberately absent from this physical eight-player lobby identity. */
export function gameLobbyIdentity(identities) {
  const rows = Object.values(identities ?? {}).filter(identity => gameAccountKey(identity) !== null);
  if (rows.length !== 8 || rows.some(row => row.playerId == null)
      || new Set(rows.map(row => String(row.playerId))).size !== 8) return null;
  const accounts = rows.map(gameAccountKey).sort();
  if (new Set(accounts).size !== 8) return null;
  return { rows, fingerprint: createHash('sha256').update(JSON.stringify(accounts)).digest('hex') };
}
