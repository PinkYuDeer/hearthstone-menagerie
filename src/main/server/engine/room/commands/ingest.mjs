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
import { requireObservationSource } from '#server/engine/room/commands/playing-facts.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { recordAnimalReviewProof } from '#server/engine/room/records/animal-review-proofs.mjs';

const phases = ['playing', 'postgame', 'settlement'];
const recordPaths = ['scope', 'sources', 'admissions', 'watermarks', 'attempt'].map(key => `current.records.observations.${key}`)
  .concat('current.records.facts.settlementOwnership');
const exact = (payload, allowed) => {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...allowed].includes(key))) reject('采集命令包含无效字段');
};
function snapshotOptions(ctx, kind) {
  return { at: ctx.at, id: ctx.id, kind, observationSources: ctx.observationSources,
    getVerifiedCardCatalog: ctx.options.getVerifiedCardCatalog };
}
// The single sealed entry: the roster/battle/leaderboard display is projected by public-room from the admitted
// evidence. Admitting the same seal again changes nothing.
const reconcile = { type: 'reconcile_rules', authority: ['capability:reconcile'], phases, recordPaths,
  result: true, noChange: true,
  validate(room, payload, ctx) {
    exact(payload, ['snapshot', 'refreshCatalog']);
    if (payload.refreshCatalog !== undefined && typeof payload.refreshCatalog !== 'boolean') reject('refreshCatalog 须为布尔值');
    const latest = ctx.options.latestIngestSnapshot?.(room.id);
    if (latest && latest.digest !== payload.snapshot?.digest) reject('采集封印已更新，请使用当前服务器证据', 409);
    validateIngestSnapshot(room, payload.snapshot);
  },
  write(room, payload, ctx) {
    // Admitting the same seal again is a no-op: no derivation, no revision or evidence-history growth.
    const accepted = acceptIngestSnapshot(room, payload.snapshot, { ...snapshotOptions(ctx, 'reconcile'), force: payload.refreshCatalog === true });
    if (!accepted.changed) return { patch: {}, changed: false, result: { changed: false } };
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
    return { ...accepted, patch, result: { changed: true } };
  } };
const companion = { type: 'apply_companion_observation', authority: ['capability:companion'], phases, recordPaths,
  result: true, noChange: true,
  validate(room, payload) { exact(payload, ['observation']); if (!payload.observation) reject('请提供实际伴侣观察'); },
  write(room, payload, ctx) {
    const accepted = acceptCompanionObservation(room, payload.observation, { at: ctx.at, id: ctx.id, observationSources: ctx.observationSources });
    return { ...accepted, result: { changed: accepted.changed } };
  } };
function confirmedTargetUse(room, payload, ctx) {
  exact(payload, ['requestId', 'payload']);
  const { use, definition, registration } = requireObservationSource(room, payload.requestId, viper.type, ctx.ruleSet);
  if (!registration.validate) reject('当前技能不支持本项目标确认', 409);
  return { use, definition, ...registration.validate(payload, { selected: { use }, players: room.roster.players, fail: reject }) };
}
const viper = { type: 'confirm_viper_target', authority: ['judge'], phases,
  recordPaths: ['current.records.decisions.declarationReviews', 'current.records.declarations.uses'],
  validate(room, payload, ctx) { confirmedTargetUse(room, payload, ctx); },
  write(room, payload, ctx) {
    const { use, targetId, definition } = confirmedTargetUse(room, payload, ctx),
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
    Object.assign(next, recordAnimalReviewProof(next, audit, definition));
    return { patch: /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.decisions.declarationReviews': skills, 'current.records.declarations.uses': uses }
) };
  } };
export const INGEST_COMMANDS = [reconcile, companion, viper, ...INGEST_REVIEW_COMMANDS];
