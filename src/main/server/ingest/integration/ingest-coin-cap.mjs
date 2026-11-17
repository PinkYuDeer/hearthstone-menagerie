import { automaticCoinCapReports, evaluateCoinCap } from '#server/engine/rules/automatic-coin-cap.mjs';
import { selectedCompanionSnapshot } from './ingest-companion-projection.mjs';
import { ingestRuleSnapshotMatchesRoom, validateIngestRuleSnapshot } from './ingest-rule-evidence.mjs';

const clone = structuredClone;
const scope = room => [room.id, room.meta?.gameNumber, room.current?.records.observations.attempt?.id ?? null,
  room.current?.records.observations.scope?.gameUuid ?? null];

/** Pure display projection over the admitted seal, never stored as a verdict. */
export function projectCoinCapStates(room) {
  const snapshot = selectedCompanionSnapshot(room);
  if (!snapshot || !ingestRuleSnapshotMatchesRoom(snapshot, room)) return [];
  return room.roster.players.filter(player => !player.managed && !['left', 'retired'].includes(player.membership))
    .map(player => {
      const { evidenceDigest: _digest, ...result } = evaluateCoinCap(snapshot, player.id);
      return result;
    });
}

/** Record-only admission for the new command transaction. Automatic display
 * evaluations remain a projection and are deliberately absent from this patch. */
/** @param {import('#server/engine/room/records/room-record-types.js').DraftRoom} room
 * @param {import('#server/engine/room/records/observation-input-types.js').SealedRuleSnapshot} snapshot
 * @param {{at?:string,id?:()=>string}} [options] */
export function coinCapEvidencePatch(room, snapshot, { at, id } = {}) {
  if (typeof at !== 'string' || !at || typeof id !== 'function') throw new TypeError('Coin-cap admission requires injected time and id');
  if (!room || !snapshot || !ingestRuleSnapshotMatchesRoom(snapshot, room)
    || room.games?.some(round => (round.number ?? round.roundNumber) === room.meta?.gameNumber && round.confirmedAt))
    throw Object.assign(new Error('铸币原始证据不属于当前进行中的对局'), { status: 409 });
  validateIngestRuleSnapshot(snapshot, { ...snapshot, snapshotId: `rules-${snapshot.digest}` });
  const records = room.current.records.observations, currentScope = scope(room), ledger = records.watermarks.coinCap;
  if (ledger && JSON.stringify(ledger.scope) === JSON.stringify(currentScope) && ledger.snapshotDigest === snapshot.digest) return { patch: {} };
  const admissions = clone(records.admissions), admission = admissions.findLast(row => row.document.kind === 'sealed_snapshot'
    && 'digest' in row && row.digest === snapshot.digest);
  if (!admission || !('digest' in admission)) throw new TypeError('Coin-cap admission requires the exact admitted snapshot');
  const reports = automaticCoinCapReports(room), updates = [];
  for (const player of room.roster.players.filter(row => !row.managed && !['left', 'retired'].includes(row.membership)
    && Number.isInteger(row.seat) && row.seat >= 1 && row.seat <= 8)) {
    if (room.current.records.facts.achievementClaims.some(claim => claim.playerId === player.id)) continue;
    const result = evaluateCoinCap(snapshot, player.id), previous = reports.find(row => row.playerId === player.id);
    if (result.state !== 'final' && !previous) continue;
    const status = result.state === 'final' ? 'approved' : 'pending';
    // Compare the actual replay generation; the source event itself remains neutral and measurement-only.
    if (previous && previous.evidenceDigest === result.evidenceDigest
      && previous.status === status && previous.coinCap === result.coinCap) continue;
    updates.push({ playerId: player.id, reportId: previous?.id ?? id() });
  }
  if (updates.length) admission.coinCapUpdates = updates;
  return { patch: { 'current.records.observations.admissions': admissions,
    'current.records.observations.watermarks': { ...clone(records.watermarks), coinCap: { scope: currentScope, snapshotDigest: snapshot.digest } } } };
}
