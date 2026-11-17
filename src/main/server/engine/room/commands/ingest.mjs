/** @typedef {import('../records/room-record-types.js').DraftRecordPatch} DraftRecordPatch */
/** Private companion capabilities admit observations, never rule conclusions. */
import { reject } from '#server/engine/room/authority.mjs';
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';
import { acceptIngestSnapshot, validateIngestSnapshot,
  finalizeSnapshotSourceInputs } from '#server/ingest/integration/ingest-command-records.mjs';
import { acceptCompanionObservation } from '#server/ingest/integration/ingest-companion-observation.mjs';
import { snapshotClockPatch } from '#server/ingest/integration/ingest-snapshot-clock.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { coinCapEvidencePatch } from '#server/ingest/integration/ingest-coin-cap.mjs';
import { INGEST_REVIEW_COMMANDS } from '#server/engine/room/commands/ingest-reviews.mjs';
import { animalForUse } from '#server/engine/rules/kernel/grants.mjs';
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { recordAnimalReviewProof } from '#server/engine/room/records/animal-review-proofs.mjs';

const phases = ['playing', 'postgame', 'settlement'];
const recordPaths = ['scope', 'sources', 'admissions', 'watermarks', 'attempt'].map(key => `current.records.observations.${key}`)
  .concat('current.records.facts.settlementOwnership');
const exact = (payload, allowed) => {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...allowed].includes(key))) reject('采集命令包含无效字段');
};
const roomEventFields = ['cursor', 'roomRev', 'contextRevision', 'eventId', 'sealId'];
function validateRoomEvent(room, value) {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !roomEventFields.includes(key))
    || !Number.isSafeInteger(value.cursor) || value.cursor < 1
    || !Number.isSafeInteger(value.roomRev) || value.roomRev < 1
    || !Number.isSafeInteger(value.contextRevision) || value.contextRevision < 0
    || typeof value.eventId !== 'string' || !value.eventId
    || typeof value.sealId !== 'string' || !value.sealId) reject('采集房间事件元数据无效');
  // A future context cannot be admitted; the consumer plans/rolls back the batch.
  if (value.contextRevision > (room.meta?.revision ?? 0)) reject('采集房间事件上下文超前', 409);
}
function roomEventNoop(room, payload) {
  const previous = room.current?.records.observations.watermarks, event = payload.roomEvent;
  return !!(event && previous?.roomEvent?.eventId === event.eventId && previous.digest === payload.snapshot?.digest);
}

function snapshotOptions(ctx, kind) {
  return { at: ctx.at, id: ctx.id, kind, observationSources: ctx.observationSources,
    getVerifiedCardCatalog: ctx.options.getVerifiedCardCatalog };
}
// The single sealed entry also carries the website room-event cursor. The
// roster/battle/leaderboard display is projected by public-room from the
// admitted evidence; only the cursor metadata is a record here.
const reconcile = { type: 'reconcile_rules', authority: ['capability:reconcile'], phases, recordPaths,
  result: true, noChange: true,
  validate(room, payload, ctx) {
    exact(payload, ['snapshot', 'roomEvent', 'refreshCatalog']);
    if (payload.refreshCatalog !== undefined && typeof payload.refreshCatalog !== 'boolean') reject('refreshCatalog 须为布尔值');
    validateRoomEvent(room, payload.roomEvent);
    const latest = ctx.options.latestIngestSnapshot?.(room.id);
    if (latest && latest.digest !== payload.snapshot?.digest) reject('采集封印已更新，请使用当前服务器证据', 409);
    validateIngestSnapshot(room, payload.snapshot);
    if (!payload.refreshCatalog && roomEventNoop(room, payload)) return;
    if (payload.roomEvent && room.current?.records.observations.watermarks?.roomEvent?.eventId === payload.roomEvent.eventId)
      reject('同一采集事件编号不能携带不同证据', 409);
  },
  write(room, payload, ctx) {
    // Exact replay of the same sealed event is a no-op: no extraction, no
    // derivation, no revision or evidence-history growth.
    if (!payload.refreshCatalog && roomEventNoop(room, payload)) return { patch: {}, changed: false, result: { changed: false } };
    const accepted = acceptIngestSnapshot(room, payload.snapshot, { ...snapshotOptions(ctx, 'reconcile'), force: payload.refreshCatalog === true });
    const roomEvent = payload.roomEvent ? structuredClone(payload.roomEvent) : null;
    if (!accepted.changed) {
      const patch = roomEvent ? { 'current.records.observations.watermarks': {
        ...structuredClone(room.current.records.observations.watermarks), roomEvent } } : {};
      const changed = Object.keys(patch).length > 0;
      return { patch, changed, result: { changed } };
    }
    const input = cloneObservationRoom(room);
    const apply = patch => {
      for (const [path, value] of Object.entries(patch)) {
        const keys = path.split('.'), leaf = keys.pop();
        if (leaf === undefined) throw new Error('Command record path has no leaf');
        keys.reduce((parent, key) => parent[key], input)[leaf] = value;
      }
    };
    apply(accepted.patch);
    input.observationInputs = resolveObservationInputs(input, input.current, /** @type {number} */ (input.meta?.gameNumber), ctx.observationSources, ctx.options);
    const coin = coinCapEvidencePatch(input, payload.snapshot, { at: ctx.at, id: ctx.id });
    apply(coin.patch);
    const clock = snapshotClockPatch(input, payload.snapshot);
    apply(clock.patch);
    const finalized = finalizeSnapshotSourceInputs(input, ctx.observationSources);
    apply(finalized);
    const patch = { ...accepted.patch, ...coin.patch, ...clock.patch, ...finalized };
    if (roomEvent) patch['current.records.observations.watermarks'] = {
      ...input.current.records.observations.watermarks, roomEvent };
    return { ...accepted, patch, result: { changed: true } };
  } };
const companion = { type: 'apply_companion_observation', authority: ['capability:companion'], phases, recordPaths,
  result: true, noChange: true,
  validate(room, payload) { exact(payload, ['observation']); if (!payload.observation) reject('请提供实际伴侣观察'); },
  write(room, payload, ctx) {
    const accepted = acceptCompanionObservation(room, payload.observation, { at: ctx.at, id: ctx.id, observationSources: ctx.observationSources });
    return { ...accepted, result: { changed: accepted.changed } };
  } };
function confirmedTargetUse(room, payload, commandType = 'confirm_viper_target') {
  exact(payload, ['requestId', 'payload']);
  const use = declarationUses(room).find(row => row.id === payload.requestId && declarationReview(room, row)?.status === 'approved' && !row.withdrawal.active);
  if (!use || use.kind === 'copy') reject('请选择当前已接受的目标声明', 409);
  const definition = animalDefinitionFor(animalForUse(room, use));
  const registration = definition.registrations?.find(row => row.command === commandType);
  if (!registration?.validate) reject('当前技能不支持本项目标确认', 409);
  return { use, ...registration.validate(payload, { selected: { use }, players: room.roster.players, fail: reject }) };
}
const viper = { type: 'confirm_viper_target', authority: ['judge'], phases,
  recordPaths: ['current.records.decisions.declarationReviews', 'current.records.declarations.uses'],
  validate(room, payload) { confirmedTargetUse(room, payload); },
  write(room, payload, ctx) {
    const { use, targetId } = confirmedTargetUse(room, payload),
       skills = structuredClone(room.current.records.decisions.declarationReviews);
    const uses = structuredClone(declarationUses(room)), declaration = uses[declarationUses(room).indexOf(use)];
    const previousTargetId = declarationReview(room, use)?.payload?.targetId ?? null;
    const next = skills.find(row => row.id === use.id);
    next.payload = { ...next.payload, targetId };
    declaration.revision += 1;
    next.evidenceRevision = (next.evidenceRevision ?? 0) + 1;
    const audit = { id: ctx.id(), kind: 'viper_target_confirmation', createdAt: ctx.at,
      payload: { targetId }, actor: { role: 'judge', id: ctx.actor.id }, previousTargetId };
    (next.judgeUpdates ??= []).push(audit);
    Object.assign(next, recordAnimalReviewProof(next, audit, animalDefinitionFor(animalForUse(room, use))));
    return { patch: /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.decisions.declarationReviews': skills, 'current.records.declarations.uses': uses }
) };
  } };
export const INGEST_COMMANDS = [reconcile, companion, viper, ...INGEST_REVIEW_COMMANDS];
