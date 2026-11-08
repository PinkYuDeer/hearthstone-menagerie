/** Private companion capabilities admit observations, never rule conclusions. */
import { INGEST_CAPABILITY_COMMANDS, reject } from '#server/engine/room/authority.mjs';
import { acceptIngestSnapshot, validateIngestSnapshot, acceptCompanionObservation } from '#server/ingest/integration/ingest-command-records.mjs';
import { snapshotClockPatch } from '#server/ingest/integration/ingest-snapshot-clock.mjs';
import { coinCapEvidencePatch } from '#server/ingest/integration/ingest-coin-cap.mjs';
import { INGEST_REVIEW_COMMANDS } from '#server/engine/room/commands/ingest-reviews.mjs';
import { animalForUse } from '#server/engine/rules/kernel/grants.mjs';

const phases = ['playing', 'postgame', 'settlement'];
const recordPaths = ['current.ingestFactPool', 'current.ingestEvidence', 'current.ingestSettlementLedger', 'formalCompanion',
  'current.achievementReports', 'current.ingestCoinCapLedger'];
const exact = (payload, allowed) => {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...allowed].includes(key))) reject('采集命令包含无效字段');
};
function snapshotOptions(ctx, kind) {
  return { at: ctx.at, id: ctx.id, kind,
    getVerifiedCardCatalog: ctx.options.getVerifiedCardCatalog };
}
const snapshots = Object.entries(INGEST_CAPABILITY_COMMANDS).filter(([capability]) => capability !== 'companion')
  .map(([capability, [type]]) => ({ type, authority: [`capability:${capability}`], phases, recordPaths,
    result: true, noChange: true,
    validate(room, payload, ctx) {
      exact(payload, ['snapshot']);
      const latest = ctx.options.latestIngestSnapshot?.(room.id);
      if (latest && latest.digest !== payload.snapshot?.digest) reject('采集封印已更新，请使用当前服务器证据', 409);
      validateIngestSnapshot(room, payload.snapshot);
    },
    write(room, payload, ctx) {
      const accepted = acceptIngestSnapshot(room, payload.snapshot, snapshotOptions(ctx, capability));
      if (!accepted.changed) {
        const clock = capability === 'ingest_reconcile' ? snapshotClockPatch(room, payload.snapshot) : { patch: {} };
        const changed = Object.keys(clock.patch).length > 0;
        return { patch: clock.patch, changed, result: { changed } };
      }
      const input = structuredClone(room);
      for (const [path, value] of Object.entries(accepted.patch)) {
        if (path.startsWith('current.')) input.current[path.slice('current.'.length)] = value;
        else input[path] = value;
      }
      const coin = coinCapEvidencePatch(input, payload.snapshot, { at: ctx.at, id: ctx.id });
      const clock = capability === 'ingest_reconcile' ? snapshotClockPatch(input, payload.snapshot) : { patch: {} };
      return { ...accepted, patch: { ...accepted.patch, ...coin.patch, ...clock.patch }, result: { changed: true } };
    } }));
const companion = { type: 'apply_companion_observation', authority: ['capability:companion'], phases, recordPaths,
  result: true, noChange: true,
  validate(room, payload) { exact(payload, ['observation']); if (!payload.observation) reject('请提供实际伴侣观察'); },
  write(room, payload, ctx) {
    const accepted = acceptCompanionObservation(room, payload.observation, { at: ctx.at, id: ctx.id });
    return { ...accepted, result: { changed: accepted.changed } };
  } };
function viperUse(room, payload) {
  exact(payload, ['requestId', 'payload']);
  if (!payload.payload || Object.keys(payload.payload).some(key => !['targetId', 'hits'].includes(key))) reject('毒液只补充实际目标');
  const use = room.current.skills.find(row => row.id === payload.requestId && row.status === 'approved' && !row.withdrawn);
  if (!use || animalForUse(room, use) !== 'viper' || use.kind === 'copy') reject('请选择当前已接受的毒液声明', 409);
  const declared = use.payload?.hits ?? [use.payload];
  if (declared.length !== 1) reject('毒液须对应一组已声明回合和名次', 409);
  const values = payload.payload.hits;
  if (values != null && (!Array.isArray(values) || values.length !== 1 || Object.keys(values[0]).some(key => key !== 'targetId')))
    reject('毒液补充不能更改声明坐标');
  const targetId = values?.[0]?.targetId ?? payload.payload.targetId;
  if (!room.players.some(player => player.id === targetId)) reject('毒液目标不在本房间');
  return { use, targetId };
}
const viper = { type: 'confirm_viper_target', authority: ['judge'], phases,
  recordPaths: ['current.skills'],
  validate(room, payload) { viperUse(room, payload); },
  write(room, payload, ctx) {
    const { use, targetId } = viperUse(room, payload), skills = structuredClone(room.current.skills);
    const next = skills.find(row => row.id === use.id);
    next.payload = { ...next.payload, targetId,
      ...(next.payload.hits ? { hits: next.payload.hits.map(hit => ({ ...hit, targetId })) } : {}) };
    next.revision = (next.revision ?? 0) + 1;
    next.evidenceRevision = (next.evidenceRevision ?? 0) + 1;
    (next.judgeUpdates ??= []).push({ id: ctx.id(), kind: 'viper_target_confirmation', createdAt: ctx.at,
      payload: { targetId }, actor: { role: 'judge', id: ctx.actor.id }, previousTargetId: use.payload?.targetId ?? null });
    return { patch: { 'current.skills': skills } };
  } };
export const INGEST_COMMANDS = [...snapshots, companion, viper, ...INGEST_REVIEW_COMMANDS];
