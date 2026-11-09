/** Settlement confirmation freezes a completed projection as a new record.
 * Historical archives are never interpreted as live scoring inputs or edited.
 * Every command records human input only: scores and phases are projections. */
import { reject } from '#server/engine/room/authority.mjs';
import { emptyCurrent, integer } from '#server/engine/room/commands/room-roster.mjs';
import { canAdvance, canDraft, hasPostgameObligations } from '#server/engine/rules/kernel/lifecycle.mjs';

const clone = structuredClone;
const godFields = ['borrowedRoleId', 'chosenAt', 'manualBinding'];
// Only original current-game inputs are copied alongside the confirmed results.
// Projections (including cached rankings and skill enums) are not new records.
const archiveFields = ['rulesVersion', 'draftWorkflowVersion', 'bans', 'banConfirmed', 'picks', 'pickReady',
  'pickReadinessOverride', 'drawStartedAt', 'animalDrawConfirmed', 'animalRefreshes', 'companionAttemptId', 'companionAttemptStartedAt',
  'physicalRankings', 'eliminationRounds', 'adjustments', 'notes', 'skills', 'combatEvents', 'combatReports', 'battleReports',
  'damageReports', 'achievementReports', 'postgameCombatChecks', 'postgameCombatCheckHistory', 'referees',
  'ruleFacts', 'ruleFactOperations', 'settlementFacts', 'settlementFactOperations', 'locks', 'declarationWaivers',
  'notificationConfirmations', 'executionConfirmations', 'obligationRecords', 'combatCoverageLedger',
  'manualEarlyGameEnd', 'manualEarlyGameEndHistory', 'manualEarlyGameEndGeneration', 'earlyGameEndObservations',
  'manualRuleHistory', 'ingestRuleObservations', 'ingestFactPool', 'ingestSettlementLedger', 'ingestEvidence', 'ingestReviewDecisions',
  'ingestCoinCapLedger', 'formalExecutionPenalties', 'postgameTransitions'];
const select = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value ?? {}, key)).map(key => [key, clone(value[key])]));
function exact(payload, allowed = []) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...allowed].includes(key))) reject('结算动作包含无效字段');
}
function noteText(value = '') {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > 1000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) reject('备注须为不超过 1000 字符的文字');
  return value.trim();
}
function participant(room, id) {
  const player = room.players.find(item => item.id === id);
  if (!player) reject('该选手不在本房间');
  return player;
}
/** The last committed projection is the only gate input; no fresh derivation. */
function lastDerivation(room) {
  const state = room.current.ruleProjection?.lifecycle;
  if (!state) reject('请等待当前事实完成投影', 409);
  return { ...state, obligationState: room.current.obligations ?? {} };
}
function settlementArchive(room) {
  const projection = room.current.ruleProjection, lifecycle = projection?.lifecycle, snapshot = projection?.settlementArchive;
  if (!lifecycle || !snapshot) reject('当前结算投影尚未完成，请等待事实重评', 409);
  const gate = canAdvance(room, { ...lifecycle, obligationState: room.current.obligations ?? {} }, 'settlement', 'committed');
  if (!gate.ok) reject(gate.blockers[0]?.message ?? '请先补齐当前结算事实', 409);
  const players = room.players.map(player => player.id), results = snapshot.results;
  if (lifecycle.settlement?.state !== 'ready' || !Array.isArray(results) || results.length !== 8
    || players.length !== 8 || new Set(results.map(row => row.playerId)).size !== 8
    || results.some(row => !players.includes(row.playerId) || !Number.isFinite(row.finalScore)
      || !Number.isInteger(row.rank) || row.rank < 1 || row.rank > 8)
    || new Set(results.map(row => row.rank)).size !== 8) reject('结算结果不完整，不能归档空结果', 409);
  if (room.god && (!snapshot.godResult || snapshot.godResult.playerId !== room.god.id
    || !Number.isFinite(snapshot.godResult.finalScore))) reject('上帝结算结果尚未完整', 409);
  return snapshot;
}
function ready(room, payload) {
  exact(payload);
  if ((room.rounds ?? []).length !== room.roundNumber - 1 || room.rounds?.some(round => round.number === room.roundNumber))
    reject('本局归档序号已变化，不能重复确认', 409);
  return settlementArchive(room);
}
/** Referees are a role snapshot record. It is the same union the old commit captured. */
function roundReferees(room) {
  const referees = [...(room.current.referees ?? [])];
  for (const judge of room.judges ?? []) {
    if (!referees.some(referee => referee.name === judge.name)) referees.push({ id: judge.id, name: judge.name,
      ...(judge.joinedAt ? { joinedAt: judge.joinedAt } : {}) });
  }
  return referees.map(referee => ({ ...referee, role: referee.name === room.god?.name ? 'god' : 'auxiliary' }));
}
function archivedRound(room, snapshot, referees, ctx) {
  const record = select(room.current, archiveFields);
  return { ...record, number: room.roundNumber, referees,
    rankings: snapshot.results.toSorted((left, right) => left.rank - right.rank).map(row => row.playerId),
    results: clone(snapshot.results), godResult: clone(snapshot.godResult ?? null), skillTrace: clone(snapshot.skillTrace ?? []),
    god: { ...select(room.current.god, godFields),
      boundPlayerId: snapshot.godResult?.boundPlayerId ?? null, judgeName: snapshot.godResult?.judgeName ?? null,
      ...(room.god?.automatic ? { automatic: true } : {}) },
    confirmedAt: ctx.at, confirmation: { id: ctx.id(), actor: { role: ctx.actor.role, id: ctx.actor.id },
      scope: clone(ctx.scope), ...(ctx.operationId ? { operationId: ctx.operationId } : {}) } };
}
/** A new round starts from pristine records; every displayed result is projected. */
function freshCurrent(room) {
  const current = emptyCurrent();
  current.draftWorkflowVersion = room.settings?.draftWorkflowVersion ?? 3;
  return current;
}
function confirmPatch(room, snapshot, referees, ctx) {
  const rounds = [...clone(room.rounds ?? []), archivedRound(room, snapshot, referees, ctx)];
  const next = rounds.length < room.plannedRounds;
  const current = next ? freshCurrent(room)
    : { ...select(room.current, archiveFields), god: select(room.current.god, godFields), referees };
  return { rounds, roundNumber: next ? room.roundNumber + 1 : room.roundNumber, current };
}
/** Restore a frozen archive's records as the finished room's current snapshot. */
function restoredCurrent(round) {
  const current = { ...emptyCurrent(), ...select(round, archiveFields) };
  current.god = { ...emptyCurrent().god, ...select(round.god, godFields) };
  current.adjustments = Object.fromEntries((round.results ?? []).map(row => [row.playerId, row.adjustment ?? 0]));
  current.notes = Object.fromEntries((round.results ?? []).map(row => [row.playerId, row.note ?? '']));
  delete current.obligationRecords;
  return current;
}
const confirm = {
  type: 'confirm_settlement', authority: ['judge'], phases: ['settlement'],
  appendArchives: true, resetCurrent: true, recordPaths: ['rounds', 'roundNumber', 'current'],
  validate(room, payload) { ready(room, payload); },
  write(room, payload, ctx) {
    const snapshot = ready(room, payload);
    return { patch: confirmPatch(room, snapshot, roundReferees(room), ctx) };
  },
  advance(room) { return room.rounds.length >= room.plannedRounds ? 'finished' : 'ban'; },
};
const adjust = {
  type: 'adjust', authority: ['judge'], phases: ['settlement'],
  recordPaths: ['current.adjustments', 'current.notes'],
  validate(room, payload) {
    exact(payload, ['playerId', 'value', 'note']);
    participant(room, payload.playerId);
    if (!Number.isSafeInteger(payload.value)) reject('额外积分调整须为整数');
    noteText(payload.note);
  },
  write(room, payload) {
    return { patch: {
      'current.adjustments': { ...(room.current.adjustments ?? {}), [payload.playerId]: payload.value },
      'current.notes': { ...(room.current.notes ?? {}), [payload.playerId]: noteText(payload.note) } } };
  },
};
const addOvertime = {
  type: 'add_overtime', authority: ['judge'], phases: ['settlement', 'finished'],
  allowFinished: true, reopenFinished: true, appendArchives: true, resetCurrent: true,
  recordPaths: ['rounds', 'roundNumber', 'plannedRounds', 'current'],
  validate(room, payload) {
    exact(payload);
    if (room.plannedRounds >= 99) reject('总局数最多为 99 局', 409);
    if (room.phase === 'settlement') ready(room, payload);
  },
  write(room, payload, ctx) {
    if (room.phase === 'finished') {
      return { patch: { plannedRounds: room.plannedRounds + 1, roundNumber: (room.rounds ?? []).length + 1,
        current: freshCurrent(room) } };
    }
    const snapshot = ready(room, payload);
    const rounds = [...clone(room.rounds ?? []), archivedRound(room, snapshot, roundReferees(room), ctx)];
    return { patch: { rounds, roundNumber: room.roundNumber + 1,
      plannedRounds: room.plannedRounds + 1, current: freshCurrent(room) } };
  },
  advance() { return 'ban'; },
};
const finishMatch = {
  type: 'finish_match', authority: ['judge'],
  phases: ['draw', 'ban', 'pick', 'pregame', 'playing', 'postgame', 'settlement'],
  resetCurrent: true, recordPaths: ['current', 'roundNumber'],
  validate(room, payload) {
    exact(payload);
    const last = (room.rounds ?? []).at(-1);
    if (room.roundNumber < 2 || !last?.confirmedAt || !Array.isArray(last.results))
      reject('第二局起才可按上局已结算结果完赛房间', 409);
  },
  write(room) {
    const last = (room.rounds ?? []).at(-1);
    return { patch: { current: restoredCurrent(last), roundNumber: last.number } };
  },
  advance() { return 'finished'; },
};
function transition(room, to, payload, ctx) {
  return { 'current.postgameTransitions': [...(room.current.postgameTransitions ?? []), { id: ctx.id(), at: ctx.at,
    from: room.phase, to, action: payload.type, actor: { role: ctx.actor.role, id: ctx.actor.id }, scope: clone(ctx.scope) }] };
}
function missingDeclarations(derivation) {
  return Object.values(derivation.obligationState ?? {}).filter(row => row.state === 'open' && row.kind === 'review'
    && row.content?.purpose === 'declaration' && row.content.stage === 'post' && row.content.enforced
    && !row.content.uses.some(use => use.status === 'pending') && row.blocks.includes('postgame->settlement'));
}
function checkSkip(room, derivation, payload) {
  // The confirmation workflow owns the exact waiver list; other rooms ignore the
  // field exactly like the lifecycle gate's waiveDeclarations.
  if (payload.skipPostgamePlayerIds === undefined || room.settings?.postgameConfirmationVersion !== 1) return;
  const expected = [...new Set(missingDeclarations(derivation).map(row => row.content.ownerId))];
  const values = payload.skipPostgamePlayerIds;
  if (!Array.isArray(values) || new Set(values).size !== values.length || values.length !== expected.length
    || values.some(id => !expected.includes(id))) reject('未发动名单已变化，请重新确认', 409);
}
function targetOf(derivation, ctx) {
  return typeof ctx.options.formalSettlementGuard === 'function' || hasPostgameObligations(derivation) ? 'postgame' : 'settlement';
}
function gate(room, derivation, to, payload) {
  if (to === 'settlement' && room.phase === 'postgame') checkSkip(room, derivation, payload);
  const outcome = canAdvance(room, derivation, room.phase, to, payload);
  if (!outcome.ok) reject(outcome.blockers[0]?.message ?? '请先完成当前赛后义务', 409);
  if (derivation.terminal?.state !== 'known') reject('请先登记真实终局回合', 409);
  if (to === 'settlement' && (derivation.settlement?.state !== 'ready'
    || !Array.isArray(derivation.settlement.results) || derivation.settlement.results.length !== room.players.length
    || !derivation.settlement.results.length)) reject('当前结算事实尚未完整，不能进入空结算', 409);
}
const settleMatch = {
  type: 'settle_match', authority: ['judge'], phases: ['playing', 'postgame', 'settlement'],
  receipts: true, recordPaths: ['current.postgameTransitions', 'current.declarationWaivers'],
  validate(room, payload, ctx) {
    exact(payload, ['skipPostgamePlayerIds']);
    const derivation = lastDerivation(room);
    if (room.phase === 'settlement') {
      const outcome = canAdvance({ ...room, phase: 'postgame' }, derivation, 'postgame', 'settlement', payload);
      if (!outcome.ok) reject(outcome.blockers[0]?.message ?? '请先补齐当前结算事实', 409);
      if (derivation.terminal?.state !== 'known') reject('请先登记真实终局回合', 409);
      return;
    }
    gate(room, derivation, room.phase === 'playing' ? targetOf(derivation, ctx) : 'settlement', payload);
  },
  write(room, payload, ctx) {
    if (room.phase === 'settlement') return { patch: {} };
    const derivation = lastDerivation(room), to = room.phase === 'playing' ? targetOf(derivation, ctx) : 'settlement',
      patch = transition(room, to, payload, ctx);
    const waived = room.phase === 'postgame' && room.settings?.postgameConfirmationVersion === 1
      && Array.isArray(payload.skipPostgamePlayerIds) ? missingDeclarations(derivation) : [];
    if (waived.length) {
      const waiver = { id: ctx.id(), at: ctx.at, actorRole: 'judge', actorId: ctx.actor.id,
        edge: 'postgame->settlement', playerIds: [...payload.skipPostgamePlayerIds].sort(),
        scope: waived.map(row => ({ key: row.key, digest: row.digest, generation: row.generation, active: true })) };
      patch['current.declarationWaivers'] = { ...(room.current.declarationWaivers ?? {}), [waiver.id]: waiver };
    }
    return { patch, receipts: waived.map(row => ({ key: row.key, digest: row.digest, generation: row.generation, kind: row.kind })) };
  },
  advance(room, payload, ctx) {
    if (room.phase === 'settlement') return 'settlement';
    if (room.phase === 'postgame') {
      // The validated owner list was consumed by authentic waiver receipts; the
      // fresh reconciliation must only check that no new declaration appeared.
      const current = payload.skipPostgamePlayerIds === undefined ? payload : { ...payload, skipPostgamePlayerIds: [] };
      gate(room, ctx.derivation, 'settlement', current);
      return 'settlement';
    }
    const to = targetOf(ctx.derivation, ctx);
    gate(room, ctx.derivation, to, payload);
    return to;
  },
};
function achievementPhase(room, payload) {
  if ((room.rounds ?? []).some(round => round.number === room.roundNumber && round.confirmedAt))
    reject('本局已经结算，不能再修改成就登记', 409);
  if (payload.roundNumber !== undefined && payload.roundNumber !== room.roundNumber)
    reject('成就登记所属对局已变化，请刷新后重试', 409);
}
const reportActor = ctx => ({ name: ctx.session?.name ?? ctx.actor.name, role: ctx.actor.role,
  playerId: ctx.actor.role === 'player' ? ctx.actor.playerId : null });
function rememberReport(report, actor, at) {
  report.revisions ??= [];
  report.revisions.push({ coinCap: report.coinCap, status: report.status, submittedBy: clone(report.submittedBy),
    resolvedBy: clone(report.resolvedBy ?? null), judgeNote: report.judgeNote ?? '',
    updatedAt: report.updatedAt ?? report.createdAt, replacedAt: at, replacedBy: clone(actor) });
}
const reportAchievement = {
  type: 'report_achievement', authority: ['judge', 'player'], phases: ['postgame', 'settlement'],
  recordPaths: ['current.achievementReports'],
  validate(room, payload, ctx) {
    exact(payload, ['playerId', 'coinCap', 'roundNumber']);
    achievementPhase(room, payload);
    const own = ctx.actor.role === 'judge' ? null : participant(room, ctx.actor.playerId);
    const playerId = payload.playerId ?? own?.id;
    if (own && playerId !== own.id) reject('只能登记自己的完赛铸币上限', 403);
    if (playerId == null) reject('请选择要登记成就的选手');
    participant(room, playerId);
    integer(payload.coinCap, 0, 1000, '完赛铸币上限');
  },
  write(room, payload, ctx) {
    const own = ctx.actor.role === 'judge' ? null : room.players.find(player => player.id === ctx.actor.playerId);
    const player = participant(room, payload.playerId ?? own?.id);
    const coinCap = integer(payload.coinCap, 0, 1000, '完赛铸币上限');
    const reports = clone(room.current.achievementReports ?? []);
    const previous = reports.find(report => report.playerId === player.id);
    if (own && previous?.status === 'approved' && previous.coinCap === coinCap) {
      previous.authority = 'human';
      delete previous.source; delete previous.evidenceDigest; delete previous.evidenceState;
      return { patch: { 'current.achievementReports': reports } };
    }
    const submittedBy = reportActor(ctx);
    if (previous) rememberReport(previous, submittedBy, ctx.at);
    const report = { id: previous?.id ?? ctx.id(), playerId: player.id, playerName: player.name, coinCap,
      status: own ? 'pending' : 'approved', revision: (previous?.revision ?? 0) + 1,
      createdAt: previous?.createdAt ?? ctx.at, updatedAt: ctx.at, submittedBy,
      resolvedAt: own ? null : ctx.at, resolvedBy: own ? null : clone(submittedBy), judgeNote: '',
      revisions: previous?.revisions ?? [], authority: 'human' };
    if (previous) reports[reports.indexOf(previous)] = report; else reports.push(report);
    return { patch: { 'current.achievementReports': reports } };
  },
};
const resolveAchievement = {
  type: 'resolve_achievement_report', authority: ['judge'], phases: ['postgame', 'settlement'],
  recordPaths: ['current.achievementReports'],
  validate(room, payload) {
    exact(payload, ['reportId', 'reportRevision', 'approved', 'note', 'roundNumber']);
    achievementPhase(room, payload);
    const report = (room.current.achievementReports ?? []).find(item => item.id === payload.reportId);
    if (!report || report.status !== 'pending') reject('没有待确认的成就登记', 409);
    if (payload.reportRevision !== undefined && payload.reportRevision !== report.revision)
      reject('成就登记已修改，请核对最新铸币上限后重试', 409);
    if (typeof payload.approved !== 'boolean') reject('请明确确认或退回成就登记');
    noteText(payload.note);
  },
  write(room, payload, ctx) {
    const reports = clone(room.current.achievementReports ?? []);
    const report = reports.find(item => item.id === payload.reportId);
    const resolvedBy = reportActor(ctx), judgeNote = noteText(payload.note);
    rememberReport(report, resolvedBy, ctx.at);
    Object.assign(report, { status: payload.approved ? 'approved' : 'rejected', revision: (report.revision ?? 0) + 1,
      updatedAt: ctx.at, resolvedAt: ctx.at, resolvedBy, judgeNote, authority: 'human' });
    delete report.source; delete report.evidenceDigest; delete report.evidenceState;
    return { patch: { 'current.achievementReports': reports } };
  },
};
function betaPlayers(room) {
  return room.players.map(player => {
    if (!player.testBot) return player;
    const next = { ...player };
    // Bots are announced again by the new attempt's own game.
    next.betaPlaceholderName ??= player.betaPlaceholderName ?? '人机';
    next.name = next.betaPlaceholderName;
    delete next.betaIdentityRound;
    return next;
  });
}
const restartBetaGame = {
  type: 'restart_beta_game', authority: ['judge'], phases: ['pregame', 'playing'],
  appendArchives: true, resetCurrent: true,
  recordPaths: ['betaGameAttempts', 'formalCompanion', 'betaTest', 'players', 'current'],
  validate(room, payload, ctx) {
    exact(payload);
    if (ctx.options.betaTestRoomsEnabled !== true || room.betaTest?.enabled !== true || room.betaTest.fullCompanionTest !== true)
      reject('仅完整伴侣测试房可以重开当前测试局', 403);
    const seats = canDraft(room);
    if (!seats.ok) reject(seats.blockers[0]?.message ?? '需要 8 位选手才能重开测试局', 409);
    if (!room.players.every(player => room.current.picks?.[player.id])) reject('请先完成本局动物分配', 409);
  },
  write(room, payload, ctx) {
    const previous = room.current;
    const attempts = [...clone(room.betaGameAttempts ?? []), { roundNumber: room.roundNumber,
      attemptId: previous.companionAttemptId ?? 'legacy', archivedAt: ctx.at,
      current: { ...select(previous, archiveFields), god: select(previous.god, godFields) } }];
    const current = freshCurrent(room);
    // The completed draft is the only part of the discarded attempt that stays.
    for (const key of ['rulesVersion', 'draftWorkflowVersion', 'bans', 'banConfirmed', 'picks', 'pickReady',
      'pickReadinessOverride', 'drawStartedAt', 'animalDrawConfirmed', 'animalRefreshes']) {
      if (previous[key] !== undefined) current[key] = clone(previous[key]);
    }
    current.companionAttemptId = ctx.id();
    current.companionAttemptStartedAt = ctx.at;
    current.god = { ...emptyCurrent().god, borrowedRoleId: previous.god?.borrowedRoleId ?? null };
    return { patch: { betaGameAttempts: attempts, current, betaTest: { ...room.betaTest, identityRound: null },
      players: betaPlayers(room), formalCompanion: undefined } };
  },
  // A fresh attempt starts before the draft only: declarations, notices and
  // receipts belong to a game and must be recorded again for this attempt.
  advance() { return 'pregame'; },
};
export const SETTLEMENT_COMMANDS = [confirm, adjust, addOvertime, finishMatch, settleMatch, restartBetaGame,
  reportAchievement, resolveAchievement];
