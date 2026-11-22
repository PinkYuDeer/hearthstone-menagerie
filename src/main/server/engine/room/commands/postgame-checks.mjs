/** Postgame attestations and finite coverage decisions are original human
 * records. Every gate consumes the previous projection; no rule derivation. */
import { reject as fail } from '#server/engine/room/authority.mjs';
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';
import { coverageFingerprint, coverageScope, coverageHash, coverageActive }
  from '#server/engine/rules/kernel/coverage-records.mjs';
import { postgameReviewDependencies } from '#server/engine/rules/kernel/coverage-reviews.mjs';
import { loadAnimal } from '#server/engine/rules/animal-registry.mjs';

import { factRecordRows, factInput, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** @typedef {import('../records/fact-record-types.js').CoverageClaim} CoverageClaim */
const clone = structuredClone;
const phases = ['postgame', 'settlement'];
const recordPaths = ['current.records.facts.coverageClaims', 'current.records.decisions.reportReviews',
   'current.records.decisions.coverageReviewHistory', 'current.records.decisions.coverageDecisions'];
const finite = row => Number.isSafeInteger(row.fromRound) && Number.isSafeInteger(row.throughRound)
  && row.fromRound >= 1 && row.throughRound >= row.fromRound && row.throughRound <= 100;
const by = ctx => ({ role: ctx.actor.role, id: ctx.actor.id, name: ctx.session?.name ?? ctx.actor.name,
  ...(ctx.actor.playerId ? { playerId: ctx.actor.playerId } : {}) });
function fields(payload, allowed) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...allowed].includes(key))) fail('赛后核对包含无效字段');
}
function note(payload) {
  if (payload.note !== undefined && (typeof payload.note !== 'string' || payload.note.length > 500 || /[\u0000-\u001f]/u.test(payload.note))) fail('核对说明须为500字以内文字');
  return (payload.note ?? '').trim();
}
/** @param {DraftRoom} room */
function candidate(room, root) {
  const found = (room.current.ruleProjection?.postgameChecks ?? []).filter(row => row.useId === root);
  if (found.length !== 1) fail('当前赛后核对对象已变化', 409);
  const row = found[0];
  const supported = loadAnimal(row.animalKey).registrations?.some(registration => registration.kind === 'review'
    && registration.command === 'submit_postgame_combat_check');
  if (!supported || !finite(row)
      || coverageHash(row.scope) !== coverageHash(coverageScope(room))
      || row.fingerprint !== coverageFingerprint(room, postgameReviewDependencies(root))) fail('局后事实或有限核对范围已更新', 409);
  if (row.terminalState === 'conflict' || row.targetState === 'conflict' || row.observedState === 'conflict' || row.hasPendingCombat !== false
      || typeof row.hasTrigger !== 'boolean') fail('请先处理矛盾或待确认击杀事实', 409);
  return row;
}
export function canSeeCombatCheck(row, actor) {
  return actor.role === 'judge' || actor.role === 'player' && row.ownerId === actor.playerId
    && row.actorType !== 'god' && !row.instanceId.startsWith('symbiosis:');
}
/** @param {DraftRoom} room */
function owns(room, row, ctx) {
  if (ctx.actor.role === 'judge') return;
  const owner = room.roster.players.find(player => player.id === ctx.actor.playerId && player.sessionToken === ctx.session?.token
    && (player.membership ?? 'active') === 'active');
  if (!owner || !canSeeCombatCheck(row, ctx.actor)) fail('只能核对本人非上帝技能', 403);
}
export function currentCombatCheck(record, row) {
  const check = record && factInput(record);
  // The range is part of what the obligation accepts: a moved endpoint makes the earlier check stale.
  return check && !record.review?.invalidatedAt && check.fingerprint === row.fingerprint
    && check.fromRound === row.fromRound && check.throughRound === row.throughRound
    && check.instanceId === row.instanceId && check.playerId === row.subjectId && check.ownerId === row.ownerId
    && check.noTrigger === !row.hasTrigger && check.coverageBaseline?.checkId === check.id
    && coverageHash(check.coverageBaseline?.scope) === coverageHash(row.scope)
    && check.coverageBaseline?.fingerprint === row.fingerprint && check.coverageBaseline?.requestId === row.useId;
}
/** @param {DraftRoom} room */
function coverageCandidate(room, payload) {
  const rows = (room.current.combatCoverageRequirements ?? []).filter(row => row.requestId === payload.requestId && row.slot === payload.slot);
  const row = rows.length === 1 ? rows[0] : null;
  if (!coverageActive(room) || !row || row.digest !== payload.digest || !finite(row)
      || coverageHash(row.scope) !== coverageHash(coverageScope(room))
      || row.fingerprint !== coverageFingerprint(room, row.dependencies)) fail('战斗事实或完整范围已更新，请刷新后核对', 409);
  return row;
}
/** @param {DraftRoom} work */
function writeCoverage(work, row, decision, ctx, text, sourceCheckId = null) {
  const ledger = work.current.records.decisions.coverageDecisions ??= { current: {}, history: [] };
  const identity = JSON.stringify([row.requestId, row.slot]), previous = ledger.current[identity];
  const record = { ...clone(row), id: ctx.id(), decision, coverageVersion: row.coverageVersion ?? 2,
    previousConfirmationId: previous?.id ?? null, note: text, reviewedAt: ctx.at, reviewedBy: by(ctx),
    ...(sourceCheckId ? { sourceCheckId } : {}) };
  ledger.current[identity] = record; ledger.history.push(clone(record));
}
/** @param {DraftRoom} work */
function approveCoverage(work, row, check, decision, ctx) {
  const candidates = (work.current.combatCoverageRequirements ?? []).filter(candidate => candidate.requestId === row.useId);
  if (candidates.length !== 1 || !candidates[0].canConfirm || candidates[0].noTrigger !== check.noTrigger) return;
  const candidate = coverageCandidate(work, candidates[0]);
  writeCoverage(work, candidate, 'confirm', ctx, decision.judgeNote || '裁判核对实际击杀与完整范围', check.id);
}
/** @param {DraftRoom} work */
export function checkPostgameAction(work, payload, ctx) {
  note(payload);
  if (payload.type === 'submit_postgame_combat_check') {
    fields(payload, ['skillRequestId', 'noTrigger']);
    const row = candidate(work, payload.skillRequestId);
    if (!canSeeCombatCheck(row, ctx.actor)) fail('只能核对本人非上帝技能', 403);
    if (typeof payload.noTrigger !== 'boolean' || payload.noTrigger !== !row.hasTrigger) fail('请明确核对实际触发情况', 409);
    const previous = factRecordRows(work, 'coverageClaims').find(record => factInput(record).skillRequestId === row.useId);
    if (currentCombatCheck(previous, row) && ['pending', 'approved'].includes(factReviewState(previous))) fail('本项局后核对已提交', 409);
    return { action: /** @type {const} */ ('submit'), row, previous };
  } else if (payload.type === 'resolve_postgame_combat_check') {
    fields(payload, ['skillRequestId', 'approved', 'note']);
    if (ctx.actor.role !== 'judge') fail('只有裁判可以审核赛后核对', 403);
    const record = factRecordRows(work, 'coverageClaims').find(record => factInput(record).skillRequestId === payload.skillRequestId
      && factReviewState(record) === 'pending');
    const check = record?.claim, decision = record?.review;
    if (!check || !decision) fail('没有待确认的局后击杀核对', 409);
    if (typeof payload.approved !== 'boolean') fail('请明确确认或退回');
    const row = payload.approved ? candidate(work, payload.skillRequestId) : null;
    if (payload.approved && !currentCombatCheck(record, row)) fail('击杀事实或目标已更新，请重新核对', 409);
    return { action: /** @type {const} */ ('resolve'), row, record };
  } else {
    fields(payload, ['requestId', 'slot', 'digest', 'decision', 'confirmedComplete', 'noTrigger', 'note']);
    if (ctx.actor.role !== 'judge') fail('只有裁判可以核对完整范围', 403);
    if (!['confirm', 'withdraw'].includes(payload.decision)) fail('请选择确认或撤回');
    const key = JSON.stringify([payload.requestId, payload.slot]),
       previous = work.current.records.decisions.coverageDecisions?.current?.[key];
    const row = payload.decision === 'withdraw' && previous?.digest === payload.digest ? previous : coverageCandidate(work, payload);
    if (coverageHash(row.scope) !== coverageHash(coverageScope(work))) fail('核对属于其他对局', 409);
    if (payload.decision === 'confirm' && (!row.canConfirm || payload.confirmedComplete !== true
      || typeof payload.noTrigger !== 'boolean' || payload.noTrigger !== row.noTrigger)) fail('请先补齐有限范围并明确确认触发情况', 409);
    return { action: /** @type {const} */ ('coverage'), row };
  }
}
/** @param {DraftRoom} work */
function mutate(work, payload, ctx) {
  const checked = checkPostgameAction(work, payload, ctx);
  const { action, row } = checked;
  if (action === 'submit') {
    owns(work, row, ctx);
    const { previous } = checked;
    const claims = work.current.records.facts.coverageClaims;
    const id = ctx.id();
    /** @type {CoverageClaim} */
    const check = { id, skillRequestId: row.useId, instanceId: row.instanceId, playerId: row.subjectId,
      ownerId: row.ownerId, actorType: row.instanceId.startsWith('symbiosis:') ? 'god' : 'player', noTrigger: payload.noTrigger,
      fingerprint: row.fingerprint, fromRound: row.fromRound, throughRound: row.throughRound,
      createdAt: ctx.at, submittedBy: by(ctx),
      coverageBaseline: { checkId: id, requestId: row.useId, scope: clone(row.scope), fingerprint: row.fingerprint } };
    /** @type {import('../records/decision-record-types.js').CoverageClaimReview} */
    const decision = { id, status: ctx.actor.role === 'judge' ? 'approved' : 'pending',
      resolvedAt: ctx.actor.role === 'judge' ? ctx.at : null, judgeNote: '',
      ...(ctx.actor.role === 'judge' ? { resolvedBy: by(ctx) } : {}) };
    const checks = work.current.records.decisions.reportReviews.coverageClaims ??= [];
    if (previous) {
      const previousDecision = previous.review;
      if (previousDecision) {
        (work.current.records.decisions.coverageReviewHistory ??= []).push({ ...clone(previousDecision), replacedAt: ctx.at });
        checks.splice(checks.indexOf(previousDecision), 1, decision);
      } else checks.push(decision);
      if (previous.claim) {
        const oldClaim = clone(previous.claim); delete oldClaim.history;
        check.history = [...clone(previous.claim.history ?? []), oldClaim];
        claims.splice(claims.indexOf(previous.claim), 1, check);
      } else claims.push(check);
    } else { claims.push(check); checks.push(decision); }
    if (ctx.actor.role === 'judge') approveCoverage(work, row, check, decision, ctx);
  } else if (action === 'resolve') {
    const check = checked.record.claim, decision = checked.record.review;
    Object.assign(decision, { status: payload.approved ? 'approved' : 'rejected', resolvedAt: ctx.at,
      resolvedBy: by(ctx), judgeNote: note(payload) });
    if (payload.approved) approveCoverage(work, row, check, decision, ctx);
  } else {
    writeCoverage(work, row, payload.decision, ctx, note(payload));
    if (payload.decision === 'withdraw') for (const record of factRecordRows(work, 'coverageClaims')) {
      const check = record.review;
      if (check && factInput(record).skillRequestId === payload.requestId && !check.invalidatedAt) {
        check.invalidatedAt = ctx.at; check.invalidatedReason = 'coverage_withdrawn';
        (work.current.records.decisions.coverageReviewHistory ??= []).push(clone(check));
      }
    }
  }
}
function command(type, authority, allowedPhases = phases) {
  return { type, authority, phases: allowedPhases, recordPaths,
    /** @param {DraftRoom} room */
    validate(room, payload, ctx) {
      const { row } = checkPostgameAction(room, payload, ctx);
      if (type === 'submit_postgame_combat_check') owns(room, row, ctx);
    },
    /** @param {DraftRoom} room */
    write(room, payload, ctx) {
      const work = cloneObservationRoom(room); mutate(work, payload, ctx);
      return { patch: Object.fromEntries(recordPaths.map(path => [path, path.split('.').reduce((value, key) => value?.[key], work)
        ?? (path.endsWith('coverageDecisions') ? { current: {}, history: [] } : [])])) };
    } };
}
export const POSTGAME_CHECK_COMMANDS = [command('submit_postgame_combat_check', ['player', 'judge']),
  command('resolve_postgame_combat_check', ['judge']), command('review_combat_coverage', ['judge'], ['playing', ...phases])];
