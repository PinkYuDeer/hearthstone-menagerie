import { contentHash } from "#server/ingest/service/store.mjs";

const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
/** A sealed rule snapshot is checked once against its own digest and scope, then kept as immutable data. */
const invalid = reason => { throw new Error(`invalid_ingest_rule_evidence:${reason}`); };
const validatedSnapshots = new WeakSet();
const immutableData = value => !value || typeof value !== 'object' || Object.isFrozen(value)
  && Reflect.ownKeys(value).every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return Object.hasOwn(descriptor, 'value') && immutableData(descriptor.value);
  });
const rosterDigest = room => contentHash((room.roster.players ?? [])
  .filter(player => !['left', 'retired'].includes(player.membership) && Number.isInteger(player.seat)
    && player.seat >= 1 && player.seat <= 8)
  .map(player => ({ playerId: player.id, name: typeof player.name === 'string' ? player.name.normalize('NFC') : null }))
  .sort((a, b) => a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0));

export function validateIngestRuleSnapshot(snapshot, reference) {
  if (!snapshot || snapshot.version !== 1 || !hash(snapshot.digest) || !hash(snapshot.rosterDigest)
      || snapshot.digest !== reference.digest || reference.snapshotId !== `rules-${snapshot.digest}`
      || snapshot.roomId !== reference.roomId || snapshot.roomRound !== reference.roomRound
      || snapshot.gameUuid !== reference.gameUuid || snapshot.contextRevision !== reference.contextRevision
      || !Number.isSafeInteger(snapshot.contextRevision) || snapshot.contextRevision < 0
      || snapshot.attemptId !== null && typeof snapshot.attemptId !== 'string'
      || !snapshot.sourceWatermarks || Array.isArray(snapshot.sourceWatermarks)
      || !Array.isArray(snapshot.sources) || !Array.isArray(snapshot.missing) || !Array.isArray(snapshot.conflicts)) invalid('snapshot_scope');
  // Only validated immutable data objects can skip re-hashing the complete
  // history when several declarations consume the same fixed snapshot.
  if (validatedSnapshots.has(snapshot)) return snapshot;
  const { digest, ...body } = snapshot;
  if (contentHash(body) !== digest) invalid('snapshot_digest');
  const ids = new Set();
  for (const source of snapshot.sources) {
    if (typeof source?.sourceId !== 'string' || ids.has(source.sourceId)
        || !Number.isSafeInteger(source.throughSeq) || source.throughSeq < 0
        || snapshot.sourceWatermarks[source.sourceId] !== source.throughSeq || !Array.isArray(source.rounds)) invalid('source_watermark');
    ids.add(source.sourceId);
  }
  if (Object.keys(snapshot.sourceWatermarks).length !== ids.size) invalid('source_watermark');
  const result = immutableData(snapshot) ? snapshot : freeze(structuredClone(snapshot));
  validatedSnapshots.add(result);
  return result;
}

export function ingestRuleSnapshotMatchesRoom(snapshot, room) {
  const observations = room?.current?.records?.observations, scope = observations?.scope;
  return !!room && ['playing', 'postgame', 'settlement'].includes(room.meta?.phase)
    && snapshot.roomId === room.id && snapshot.roomRound === (room.meta?.gameNumber ?? 0)
    && snapshot.attemptId === (observations?.attempt?.id ?? scope?.attemptId ?? null)
    && snapshot.contextRevision <= (room.meta?.revision ?? 0)
    && snapshot.rosterDigest === rosterDigest(room)
    && (!scope?.gameUuid || scope.roomRound !== snapshot.roomRound || scope.gameUuid === snapshot.gameUuid);
}
