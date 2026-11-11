/** Postgame attestations and finite coverage decisions are original human
 * records. Every gate consumes the previous projection; no rule derivation. */
import { reject as fail } from '#server/engine/room/authority.mjs';
import { coverageFingerprint, coverageScope, coverageHash, coverageActive }
  from '#server/engine/rules/adapters/coverage-records.mjs';
import { postgameReviewDependencies } from '#server/engine/rules/adapters/obligation-reviews.mjs';
import { loadAnimal } from '#server/engine/rules/animal-registry.mjs';

const clone = structuredClone;
const phases = ['postgame', 'settlement'];
const recordPaths = ['current.postgameCombatChecks', 'current.postgameCombatCheckHistory', 'current.combatCoverageLedger'];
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
function owns(room, row, ctx) {
  if (ctx.actor.role === 'judge') return;
  const owner = room.players.find(player => player.id === ctx.actor.playerId && player.sessionToken === ctx.session?.token
    && (player.membership ?? 'active') === 'active');
  if (!owner || row.ownerId !== owner.id || row.actorType === 'god' || row.instanceId.startsWith('symbiosis:')) fail('只能核对本人非上帝技能', 403);
}
function currentCheck(check, row) {
  // The range is part of what the obligation accepts: a moved endpoint makes the earlier check stale.
  return check && !check.invalidatedAt && check.fingerprint === row.fingerprint
    && check.fromRound === row.fromRound && check.throughRound === row.throughRound
    && check.instanceId === row.instanceId && check.playerId === row.subjectId && check.ownerId === row.ownerId
    && check.noTrigger === !row.hasTrigger && check.coverageBaseline?.checkId === check.id
    && coverageHash(check.coverageBaseline?.scope) === coverageHash(row.scope)
    && check.coverageBaseline?.fingerprint === row.fingerprint && check.coverageBaseline?.requestId === row.useId;
}
function coverageCandidate(room, payload) {
  const rows = (room.current.combatCoverageRequirements ?? []).filter(row => row.requestId === payload.requestId && row.slot === payload.slot);
  const row = rows.length === 1 ? rows[0] : null;
  if (!coverageActive(room) || !row || row.digest !== payload.digest || !finite(row)
      || coverageHash(row.scope) !== coverageHash(coverageScope(room))
      || row.fingerprint !== coverageFingerprint(room, row.dependencies)) fail('战斗事实或完整范围已更新，请刷新后核对', 409);
  return row;
}
function writeCoverage(work, row, decision, ctx, text, sourceCheckId = null) {
  const ledger = work.current.combatCoverageLedger ??= { current: {}, history: [] };
  const identity = JSON.stringify([row.requestId, row.slot]), previous = ledger.current[identity];
  const record = { ...clone(row), id: ctx.id(), decision, coverageVersion: row.coverageVersion ?? 2,
    previousConfirmationId: previous?.id ?? null, note: text, reviewedAt: ctx.at, reviewedBy: by(ctx),
    ...(sourceCheckId ? { sourceCheckId } : {}) };
  ledger.current[identity] = record; ledger.history.push(clone(record));
}
function approveCoverage(work, row, check, ctx) {
  const candidates = (work.current.combatCoverageRequirements ?? []).filter(candidate => candidate.requestId === row.useId);
  if (candidates.length !== 1 || !candidates[0].canConfirm || candidates[0].noTrigger !== check.noTrigger) return;
  const candidate = coverageCandidate(work, candidates[0]);
  writeCoverage(work, candidate, 'confirm', ctx, check.judgeNote || '裁判核对实际击杀与完整范围', check.id);
}
function mutate(work, payload, ctx) {
  note(payload);
  if (payload.type === 'submit_postgame_combat_check') {
    fields(payload, ['skillRequestId', 'noTrigger']);
    const row = candidate(work, payload.skillRequestId); owns(work, row, ctx);
    if (typeof payload.noTrigger !== 'boolean' || payload.noTrigger !== !row.hasTrigger) fail('请明确核对实际触发情况', 409);
    const checks = work.current.postgameCombatChecks ??= [], previous = checks.find(check => check.skillRequestId === row.useId);
    if (currentCheck(previous, row) && ['pending', 'approved'].includes(previous.status)) fail('本项局后核对已提交', 409);
    const check = { id: ctx.id(), skillRequestId: row.useId, instanceId: row.instanceId, playerId: row.subjectId,
      ownerId: row.ownerId, actorType: row.instanceId.startsWith('symbiosis:') ? 'god' : 'player', noTrigger: payload.noTrigger,
      fingerprint: row.fingerprint, fromRound: row.fromRound, throughRound: row.throughRound, status: ctx.actor.role === 'judge' ? 'approved' : 'pending',
      createdAt: ctx.at, resolvedAt: ctx.actor.role === 'judge' ? ctx.at : null, judgeNote: '', submittedBy: by(ctx),
      ...(ctx.actor.role === 'judge' ? { resolvedBy: by(ctx) } : {}) };
    check.coverageBaseline = { checkId: check.id, requestId: row.useId, scope: clone(row.scope), fingerprint: row.fingerprint };
    if (previous) {
      (work.current.postgameCombatCheckHistory ??= []).push({ ...clone(previous), replacedAt: ctx.at });
      checks.splice(checks.indexOf(previous), 1, check);
    } else checks.push(check);
    if (ctx.actor.role === 'judge') approveCoverage(work, row, check, ctx);
  } else if (payload.type === 'resolve_postgame_combat_check') {
    fields(payload, ['skillRequestId', 'approved', 'note']);
    if (ctx.actor.role !== 'judge') fail('只有裁判可以审核赛后核对', 403);
    const check = (work.current.postgameCombatChecks ?? []).find(check => check.skillRequestId === payload.skillRequestId && check.status === 'pending');
    if (!check) fail('没有待确认的局后击杀核对', 409);
    if (typeof payload.approved !== 'boolean') fail('请明确确认或退回');
    const row = payload.approved ? candidate(work, payload.skillRequestId) : null;
    if (payload.approved && !currentCheck(check, row)) fail('击杀事实或目标已更新，请重新核对', 409);
    Object.assign(check, { status: payload.approved ? 'approved' : 'rejected', resolvedAt: ctx.at,
      resolvedBy: by(ctx), judgeNote: note(payload) });
    if (payload.approved) approveCoverage(work, row, check, ctx);
  } else {
    fields(payload, ['requestId', 'slot', 'digest', 'decision', 'confirmedComplete', 'noTrigger', 'note']);
    if (ctx.actor.role !== 'judge') fail('只有裁判可以核对完整范围', 403);
    if (!['confirm', 'withdraw'].includes(payload.decision)) fail('请选择确认或撤回');
    const key = JSON.stringify([payload.requestId, payload.slot]), previous = work.current.combatCoverageLedger?.current?.[key];
    const row = payload.decision === 'withdraw' && previous?.digest === payload.digest ? previous : coverageCandidate(work, payload);
    if (coverageHash(row.scope) !== coverageHash(coverageScope(work))) fail('核对属于其他对局', 409);
    if (payload.decision === 'confirm' && (!row.canConfirm || payload.confirmedComplete !== true
      || typeof payload.noTrigger !== 'boolean' || payload.noTrigger !== row.noTrigger)) fail('请先补齐有限范围并明确确认触发情况', 409);
    writeCoverage(work, row, payload.decision, ctx, note(payload));
    if (payload.decision === 'withdraw') for (const check of work.current.postgameCombatChecks ?? [])
      if (check.skillRequestId === payload.requestId && !check.invalidatedAt) {
        check.invalidatedAt = ctx.at; check.invalidatedReason = 'coverage_withdrawn';
        (work.current.postgameCombatCheckHistory ??= []).push(clone(check));
      }
  }
}
function command(type, authority, allowedPhases = phases) {
  return { type, authority, phases: allowedPhases, recordPaths,
    validate(room, payload, ctx) { mutate(clone(room), payload, { ...ctx, id: () => 'validate-postgame-event' }); },
    write(room, payload, ctx) {
      const work = clone(room); mutate(work, payload, ctx);
      return { patch: Object.fromEntries(recordPaths.map(path => [path, work.current[path.slice('current.'.length)]
        ?? (path.endsWith('combatCoverageLedger') ? { current: {}, history: [] } : [])])) };
    } };
}
export const POSTGAME_CHECK_COMMANDS = [command('submit_postgame_combat_check', ['player', 'judge']),
  command('resolve_postgame_combat_check', ['judge']), command('review_combat_coverage', ['judge'], ['playing', ...phases])];
