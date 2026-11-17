import { gameStatistics } from '#server/engine/room/records/game-statistics.mjs';
/** @typedef {import('../records/room-record-types.js').DraftRecordPatch} DraftRecordPatch */
/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** Settlement confirmation freezes a completed projection as a new record.
 * Historical archives are never interpreted as live scoring inputs or edited.
 * Every command records human input only: scores and phases are projections. */
import { factRecordRows, factInput, factId, factPlayerId, factSource, factReview, factReviewState, factReportMetadata } from '#server/engine/rules/shared/fact-records.mjs';
import { coinCapReportSignatureMaterial } from '#server/engine/rules/automatic-coin-cap.mjs';
import { copyDraftFields } from '#server/engine/room/records/draft.mjs';
import { reject } from '#server/engine/room/authority.mjs';
import { emptyCurrent, integer } from '#server/engine/room/commands/room-roster.mjs';
import { canAdvance, canDraft, hasPostgameObligations } from '#server/engine/rules/kernel/lifecycle.mjs';

const clone = structuredClone;
const godFields = [];
// Only original current-game inputs are copied alongside the confirmed results.
// Projections (including cached rankings and skill enums) are not new records.
const archiveFields = ['records'];
/** Strip the detached observation view when copying an existing frozen archive. */
/** @param {DraftRoom} room */
const archivedGames = room => (room.games ?? []).map(({ observationInputs: _inputs, ...round }) => clone(round));
const select = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value ?? {}, key)).map(key => [key, clone(value[key])]));
function exact(payload, allowed = []) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...allowed].includes(key))) reject('结算动作包含无效字段');
}
function noteText(value = '') {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > 1000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) reject('备注须为不超过 1000 字符的文字');
  return value.trim();
}
/** @param {DraftRoom} room */
function participant(room, id) {
  const player = room.roster.players.find(item => item.id === id);
  if (!player) reject('该选手不在本房间');
  return player;
}
/** The last committed projection is the only gate input; no fresh derivation. */
/** @param {DraftRoom} room */
function lastDerivation(room) {
  const state = room.current.ruleProjection?.lifecycle;
  if (!state) reject('请等待当前事实完成投影', 409);
  return { ...state, obligationState: room.current.obligations ?? {} };
}
/** @param {DraftRoom} room */
function settlementArchive(room) {
  const projection = room.current.ruleProjection, lifecycle = projection?.lifecycle, snapshot = projection?.settlementArchive;
  if (!lifecycle || !snapshot) reject('当前结算投影尚未完成，请等待事实重评', 409);
  const gate = canAdvance(room, { ...lifecycle, obligationState: room.current.obligations ?? {} }, 'settlement', 'committed');
  if (!gate.ok) reject(gate.blockers[0]?.message ?? '请先补齐当前结算事实', 409);
  const players = room.roster.players.map(player => player.id), results = snapshot.results;
  if (lifecycle.settlement?.state !== 'ready' || !Array.isArray(results) || results.length !== 8
    || players.length !== 8 || new Set(results.map(row => row.playerId)).size !== 8
    || results.some(row => !players.includes(row.playerId) || !Number.isFinite(row.finalScore)
      || !Number.isInteger(row.rank) || row.rank < 1 || row.rank > 8)
    || new Set(results.map(row => row.rank)).size !== 8) reject('结算结果不完整，不能归档空结果', 409);
  if (room.roster?.god && (!snapshot.godResult || snapshot.godResult.playerId !== room.roster?.god?.id
    || !Number.isFinite(snapshot.godResult.finalScore))) reject('上帝结算结果尚未完整', 409);
  return snapshot;
}
/** @param {DraftRoom} room */
function ready(room, payload) {
  exact(payload);
  if ((room.games ?? []).length !== /** @type {number} */ (room.meta?.gameNumber) - 1 || room.games?.some(round => round.number === room.meta?.gameNumber))
    reject('本局归档序号已变化，不能重复确认', 409);
  return settlementArchive(room);
}
/** Referees are a role snapshot record. It is the same union the old commit captured. */
/** @param {DraftRoom} room */
function roundReferees(room) {
  const referees = [...(room.current.records.decisions.referees ?? [])];
  for (const judge of room.roster?.judges ?? []) {
    if (!referees.some(referee => referee.name === judge.name)) referees.push({ id: judge.id, name: judge.name,
      role: judge.name === room.roster?.god?.name ? 'god' : 'auxiliary',
      ...(judge.joinedAt ? { joinedAt: judge.joinedAt } : {}) });
  }
  return referees.map(referee => ({ ...referee, role: referee.name === room.roster?.god?.name ? 'god' : 'auxiliary' }));
}
/** @param {DraftRoom} room
 * @returns {import('../records/room-record-types.js').DraftRound & { records: DraftRoom['current']['records'] }} */
function archivedRound(room, snapshot, referees, ctx) {
  const record = { ...select(room.current, archiveFields), records: clone(room.current.records) };
  record.records.decisions.referees = clone(referees);
  const observations = record.records.observations;
  if (observations.scope === null && !observations.sources.length && !observations.admissions.length
    && !Object.keys(observations.watermarks).length && observations.attempt === null) {
    observations.scope = clone(ctx.scope);
  }
  const round = { ...record, number: /** @type {number} */ (room.meta?.gameNumber),
    rankings: snapshot.results.toSorted((left, right) => left.rank - right.rank).map(row => row.playerId),
    results: clone(snapshot.results), godResult: clone(snapshot.godResult ?? null), skillTrace: clone(snapshot.skillTrace ?? []),
    god: { ...select(room.current.god, godFields),
      boundPlayerId: snapshot.godResult?.boundPlayerId ?? null, judgeName: snapshot.godResult?.judgeName ?? null,
      ...(room.roster?.god?.automatic ? { automatic: true } : {}) },
    confirmedAt: ctx.at, confirmation: { id: ctx.id(), actor: { role: ctx.actor.role, id: ctx.actor.id },
      scope: clone(ctx.scope), ...(ctx.operationId ? { operationId: ctx.operationId } : {}) } };
  // Statistics read these frozen numbers; a finished game is never attributed again.
  return { ...round, statistics: gameStatistics(room, round) };
}
/** A new round starts from pristine records; every displayed result is projected. */
/** @returns {DraftRoom['current']} */
const freshCurrent = () => emptyCurrent();
/** @param {DraftRoom} room */
function confirmPatch(room, snapshot, referees, ctx) {
  const archived = archivedRound(room, snapshot, referees, ctx);
  const games = [...archivedGames(room), archived];
  const next = games.length < (room.meta?.plannedGames ?? Number.NaN);
  const current = next ? freshCurrent()
    : { ...select(room.current, archiveFields), records: clone(room.current.records), god: select(room.current.god, godFields) };
  if (!next) {
    current.records.decisions.referees = clone(referees);
    current.records.observations.scope = clone(archived.records.observations.scope);
  }
  return { games, 'meta.gameNumber': next ? /** @type {number} */ (room.meta?.gameNumber) + 1 : room.meta?.gameNumber, current };
}
/** Restore a frozen archive's records as the finished room's current snapshot. */
/** @param {import('../records/room-record-types.js').DraftRound} round
 * @returns {DraftRoom['current']} */
function restoredCurrent(round) {
  const current = { ...emptyCurrent(), ...select(round, archiveFields) };
  current.god = { ...emptyCurrent().god, ...select(round.god, godFields) };
  current.records.decisions.scoreAdjustments = Object.fromEntries((round.results ?? []).map(row => [row.playerId, row.adjustment ?? 0]));
  current.records.decisions.scoreNotes = Object.fromEntries((round.results ?? []).map(row => [row.playerId, row.note ?? '']));
  current.records.receipts.obligations = {};
  return current;
}
const confirm = {
  type: 'confirm_settlement', authority: ['judge'], phases: ['settlement'],
  appendArchives: true, resetCurrent: true, recordPaths: ['games', 'meta.gameNumber', 'current'],
  /** @param {DraftRoom} room */
  validate(room, payload) { ready(room, payload); },
  /** @param {DraftRoom} room */
  write(room, payload, ctx) {
    const snapshot = ready(room, payload);
    return { patch: confirmPatch(room, snapshot, roundReferees(room), ctx) };
  },
  advance(room) { return room.games.length >= (room.meta?.plannedGames ?? Number.NaN) ? 'finished' : 'ban'; },
};
const adjust = {
  type: 'adjust', authority: ['judge'], phases: ['settlement'],
  recordPaths: ['current.records.decisions.scoreAdjustments', 'current.records.decisions.scoreNotes'],
  /** @param {DraftRoom} room */
  validate(room, payload) {
    exact(payload, ['playerId', 'value', 'note']);
    participant(room, payload.playerId);
    if (!Number.isSafeInteger(payload.value)) reject('额外积分调整须为整数');
    noteText(payload.note);
  },
  /** @param {DraftRoom} room */
  write(room, payload) {
    return { patch: /** @satisfies {DraftRecordPatch} */ (
{
      'current.records.decisions.scoreAdjustments': { ...(room.current.records.decisions.scoreAdjustments ?? {}),
         [payload.playerId]: payload.value },
      'current.records.decisions.scoreNotes': { ...(room.current.records.decisions.scoreNotes ?? {}),
         [payload.playerId]: noteText(payload.note) } }
) };
  },
};
const addOvertime = {
  type: 'add_overtime', authority: ['judge'], phases: ['settlement', 'finished'],
  allowFinished: true, reopenFinished: true, appendArchives: true, resetCurrent: true,
  recordPaths: ['games', 'meta.gameNumber', 'meta.plannedGames', 'current'],
  /** @param {DraftRoom} room */
  validate(room, payload) {
    exact(payload);
    if ((room.meta?.plannedGames ?? Number.NaN) >= 99) reject('总局数最多为 99 局', 409);
    if (room.meta?.phase === 'settlement') ready(room, payload);
  },
  /** @param {DraftRoom} room */
  write(room, payload, ctx) {
    if (room.meta?.phase === 'finished') {
      return { patch: { 'meta.plannedGames': (room.meta?.plannedGames ?? Number.NaN) + 1, 'meta.gameNumber': (room.games ?? []).length + 1,
        current: freshCurrent() } };
    }
    const snapshot = ready(room, payload);
    const games = [...archivedGames(room), archivedRound(room, snapshot, roundReferees(room), ctx)];
    return { patch: { games, 'meta.gameNumber': /** @type {number} */ (room.meta?.gameNumber) + 1,
      'meta.plannedGames': (room.meta?.plannedGames ?? Number.NaN) + 1, current: freshCurrent() } };
  },
  advance() { return 'ban'; },
};
/** @param {DraftRoom} room */
function lastCompletedRound(room) {
  const last = (room.games ?? []).at(-1);
  if (/** @type {number} */ (room.meta?.gameNumber) < 2 || !last?.confirmedAt || !Array.isArray(last.results))
    reject('第二局起才可按上局已结算结果完赛房间', 409);
  return last;
}
const finishMatch = {
  type: 'finish_match', authority: ['judge'],
  phases: ['draw', 'ban', 'pick', 'pregame', 'playing', 'postgame', 'settlement'],
  resetCurrent: true, recordPaths: ['current', 'meta.gameNumber'],
  /** @param {DraftRoom} room */
  validate(room, payload) { exact(payload); lastCompletedRound(room); },
  /** @param {DraftRoom} room */
  write(room) {
    const last = lastCompletedRound(room);
    return { patch: { current: restoredCurrent(last), 'meta.gameNumber': last.number } };
  },
  advance() { return 'finished'; },
};
/** @param {DraftRoom} room */
function transition(room, to, payload, ctx) {
  return /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.decisions.phaseTransitions': [...(room.current.records.decisions.phaseTransitions ?? []), { id: ctx.id(),
     at: ctx.at,
    from: room.meta?.phase, to, action: payload.type, actor: { role: ctx.actor.role, id: ctx.actor.id }, scope: clone(ctx.scope) }] }
);
}
function missingDeclarations(derivation) {
  return Object.values(derivation.obligationState ?? {}).filter(row => row.state === 'open' && row.kind === 'review'
    && row.content?.purpose === 'declaration' && row.content.stage === 'post' && row.content.enforced
    && !row.content.uses.some(use => use.status === 'pending') && row.blocks.includes('postgame->settlement'));
}
/** @param {DraftRoom} room */
function checkSkip(room, derivation, payload) {
  // The confirmation workflow owns the exact waiver list; other rooms ignore the
  // field exactly like the lifecycle gate's waiveDeclarations.
  if (payload.skipPostgamePlayerIds === undefined) return;
  const expected = [...new Set(missingDeclarations(derivation).map(row => row.content.ownerId))];
  const values = payload.skipPostgamePlayerIds;
  if (!Array.isArray(values) || new Set(values).size !== values.length || values.length !== expected.length
    || values.some(id => !expected.includes(id))) reject('未发动名单已变化，请重新确认', 409);
}
function targetOf(derivation, ctx) {
  return typeof ctx.options.formalSettlementGuard === 'function' || hasPostgameObligations(derivation) ? 'postgame' : 'settlement';
}
/** @param {DraftRoom} room */
function gate(room, derivation, to, payload) {
  if (to === 'settlement' && room.meta?.phase === 'postgame') checkSkip(room, derivation, payload);
  const outcome = canAdvance(room, derivation, room.meta?.phase, to, payload);
  if (!outcome.ok) reject(outcome.blockers[0]?.message ?? '请先完成当前赛后义务', 409);
  if (derivation.terminal?.state !== 'known') reject('请先登记真实终局回合', 409);
  if (to === 'settlement' && (derivation.settlement?.state !== 'ready'
    || !Array.isArray(derivation.settlement.results) || derivation.settlement.results.length !== room.roster.players.length
    || !derivation.settlement.results.length)) reject('当前结算事实尚未完整，不能进入空结算', 409);
}
const settleMatch = {
  type: 'settle_match', authority: ['judge'], phases: ['playing', 'postgame', 'settlement'],
  receipts: true, recordPaths: ['current.records.decisions.phaseTransitions', 'current.records.decisions.declarationWaivers'],
  /** @param {DraftRoom} room */
  validate(room, payload, ctx) {
    exact(payload, ['skipPostgamePlayerIds']);
    const derivation = lastDerivation(room);
    if (room.meta?.phase === 'settlement') {
      const outcome = canAdvance({ ...room, meta: { ...room.meta, phase: 'postgame' } }, derivation, 'postgame', 'settlement', payload);
      if (!outcome.ok) reject(outcome.blockers[0]?.message ?? '请先补齐当前结算事实', 409);
      if (derivation.terminal?.state !== 'known') reject('请先登记真实终局回合', 409);
      return;
    }
    gate(room, derivation, room.meta?.phase === 'playing' ? targetOf(derivation, ctx) : 'settlement', payload);
  },
  /** @param {DraftRoom} room */
  write(room, payload, ctx) {
    if (room.meta?.phase === 'settlement') return { patch: {} };
    const derivation = lastDerivation(room), to = room.meta?.phase === 'playing' ? targetOf(derivation, ctx) : 'settlement',
      patch = transition(room, to, payload, ctx);
    const waived = room.meta?.phase === 'postgame'
      && Array.isArray(payload.skipPostgamePlayerIds) ? missingDeclarations(derivation) : [];
    if (waived.length) {
      const waiver = { id: ctx.id(), at: ctx.at, actorRole: 'judge', actorId: ctx.actor.id,
        edge: 'postgame->settlement', playerIds: [...payload.skipPostgamePlayerIds].sort(),
        scope: waived.map(row => ({ key: row.key, digest: row.digest, generation: row.generation, active: true })) };
      patch['current.records.decisions.declarationWaivers'] = { ...(room.current.records.decisions.declarationWaivers ?? {}),
         [waiver.id]: waiver };
    }
    return { patch, receipts: waived.map(row => ({ key: row.key, digest: row.digest, generation: row.generation, kind: row.kind })) };
  },
  advance(room, payload, ctx) {
    if (room.meta?.phase === 'settlement') return 'settlement';
    if (room.meta?.phase === 'postgame') {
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
/** @param {DraftRoom} room */
function achievementPhase(room, payload) {
  if ((room.games ?? []).some(round => round.number === room.meta?.gameNumber && round.confirmedAt))
    reject('本局已经结算，不能再修改成就登记', 409);
  if (payload.roundNumber !== undefined && payload.roundNumber !== room.meta?.gameNumber)
    reject('成就登记所属对局已变化，请刷新后重试', 409);
}
const reportActor = ctx => ({ name: ctx.session?.name ?? ctx.actor.name, role: ctx.actor.role,
  playerId: ctx.actor.role === 'player' ? ctx.actor.playerId : null });
function achievementRows(room) { return factRecordRows(room, 'achievementClaims'); }
function rememberReport(room, claim, decision, previous, actor, at) {
  const review = factReview(previous);
  if (factSource(previous) && !previous.claim) {
    // Legacy O keeps its exact proof body; modern O keeps the actual admission-event summary, never its whole seal.
    const original = coinCapReportSignatureMaterial(room, previous);
    if (!original) throw new TypeError('Original coin-cap report audit material unavailable');
    (decision.observationRevisions ??= []).push({ coinCap: original.coinCap, authority: original.authority, source: original.source,
      evidenceDigest: original.evidenceDigest, submittedBy: clone(original.submittedBy),
      updatedAt: original.updatedAt ?? original.createdAt, previous: original, replacedAt: at, replacedBy: clone(actor) });
  }
  if (claim) (claim.revisions ??= []).push(previous.claim ? { coinCap: previous.claim.coinCap, authority: previous.claim.authority,
    submittedBy: clone(previous.claim.submittedBy), updatedAt: previous.claim.updatedAt ?? previous.claim.createdAt,
    replacedAt: at, replacedBy: clone(actor) } : null);
  (decision.revisions ??= []).push(review ? { status: review.status,
    resolvedBy: clone(review.resolvedBy ?? null), judgeNote: review.judgeNote ?? '' } : null);
}
const achievementPaths = ['current.records.facts.achievementClaims', 'current.records.decisions.reportReviews'];
function achievementPatch(claims, reviews, parent) { return { patch: /** @satisfies {DraftRecordPatch} */ (
{
  'current.records.facts.achievementClaims': claims, 'current.records.decisions.reportReviews': { ...parent, achievementClaims: reviews } }
) }; }
const reportAchievement = {
  type: 'report_achievement', authority: ['judge', 'player'], phases: ['postgame', 'settlement'], recordPaths: achievementPaths,
  /** @param {DraftRoom} room */
  validate(room, payload, ctx) {
    exact(payload, ['playerId', 'coinCap', 'roundNumber']); achievementPhase(room, payload);
    const own = ctx.actor.role === 'judge' ? null : participant(room, ctx.actor.playerId);
    const playerId = payload.playerId ?? own?.id;
    if (own && playerId !== own.id) reject('只能登记自己的完赛铸币上限', 403);
    if (playerId == null) reject('请选择要登记成就的选手');
    participant(room, playerId); integer(payload.coinCap, 0, 1000, '完赛铸币上限');
  },
  /** @param {DraftRoom} room */
  write(room, payload, ctx) {
    const own = ctx.actor.role === 'judge' ? null : room.roster.players.find(player => player.id === ctx.actor.playerId);
    const player = participant(room, payload.playerId ?? own?.id), coinCap = integer(payload.coinCap, 0, 1000, '完赛铸币上限');
    const previous = achievementRows(room).find(row => factPlayerId(row) === player.id), input = previous && factInput(previous);
    const claims = clone(room.current.records.facts.achievementClaims),
       reviews = clone(room.current.records.decisions.reportReviews.achievementClaims ?? []);
    const oldReview = previous && factReview(previous);
    const originalMetadata = previous ? factReportMetadata(previous) : {};
    const claim = input && { id: factId(previous) ?? ctx.id(), playerId: player.id, playerName: input.playerName ?? player.name,
      coinCap: input.coinCap ?? coinCap, revision: input.revision ?? 0, createdAt: originalMetadata?.createdAt, updatedAt: originalMetadata?.updatedAt,
      submittedBy: clone(originalMetadata?.submittedBy), authority: 'human', revisions: clone(previous?.claim?.revisions ?? Array.from({ length: oldReview?.revisions?.length ?? 0 }, () => null)) };
    const decision = claim && oldReview ? { id: claim.id, status: oldReview.status,
      resolvedAt: oldReview?.resolvedAt, resolvedBy: clone(oldReview?.resolvedBy), judgeNote: oldReview?.judgeNote,
      revisions: clone(oldReview?.revisions ?? []), observationRevisions: clone(oldReview?.observationRevisions ?? []) } : null;
    if (own && previous && input && claim && factReviewState(previous) === 'approved' && input.coinCap === coinCap) {
      const index = claims.findIndex(row => row.id === claim.id); if (index < 0) claims.push(claim); else claims[index] = claim;
      if (decision) {
        const stateIndex = reviews.findIndex(row => row.id === claim.id);
        if (stateIndex < 0) reviews.push(decision); else reviews[stateIndex] = decision;
      }
      return achievementPatch(claims, reviews, room.current.records.decisions.reportReviews);
    }
    const submittedBy = reportActor(ctx);
    /** @type {import('../records/fact-record-types.js').AchievementClaim} */
    const next = claim ?? { id: ctx.id(), playerId: player.id, playerName: player.name, coinCap, revision: 0, revisions: [] };
    const nextReview = decision ?? { id: next.id, revisions: [] };
    if (previous) rememberReport(room, next, nextReview, previous, submittedBy, ctx.at);
    Object.assign(next, { coinCap, revision: (input?.revision ?? 0) + 1, createdAt: originalMetadata?.createdAt ?? ctx.at,
      updatedAt: ctx.at, submittedBy, authority: 'human' });
    Object.assign(nextReview, { status: own ? 'pending' : 'approved', resolvedAt: own ? null : ctx.at,
      resolvedBy: own ? null : clone(submittedBy), judgeNote: '' });
    const index = claims.findIndex(row => row.id === next.id); if (index < 0) claims.push(next); else claims[index] = next;
    const stateIndex = reviews.findIndex(row => row.id === next.id); if (stateIndex < 0) reviews.push(nextReview); else reviews[stateIndex] = nextReview;
    return achievementPatch(claims, reviews, room.current.records.decisions.reportReviews);
  },
};
const resolveAchievement = {
  type: 'resolve_achievement_report', authority: ['judge'], phases: ['postgame', 'settlement'], recordPaths: achievementPaths,
  /** @param {DraftRoom} room */
  validate(room, payload) {
    exact(payload, ['reportId', 'reportRevision', 'approved', 'note', 'roundNumber']); achievementPhase(room, payload);
    const report = achievementRows(room).find(row => factId(row) === payload.reportId);
    if (!report || factReviewState(report) !== 'pending') reject('没有待确认的成就登记', 409);
    if (payload.reportRevision !== undefined && payload.reportRevision !== factInput(report).revision)
      reject('成就登记已修改，请核对最新铸币上限后重试', 409);
    if (typeof payload.approved !== 'boolean') reject('请明确确认或退回成就登记'); noteText(payload.note);
  },
  /** @param {DraftRoom} room */
  write(room, payload, ctx) {
    const previous = achievementRows(room).find(row => factId(row) === payload.reportId);
    if (!previous) reject('没有待确认的成就登记', 409);
    const input = factInput(previous);
    const claims = clone(room.current.records.facts.achievementClaims),
       reviews = clone(room.current.records.decisions.reportReviews.achievementClaims ?? []);
    const originalMetadata = factReportMetadata(previous);
    let report = claims.find(row => row.id === factId(previous)), decision = reviews.find(row => row.id === factId(previous));
    const player = room.roster.players.find(row => row.id === factPlayerId(previous));
    if (!report && player && typeof input.coinCap === 'number') {
      report = { id: payload.reportId, playerId: player.id, playerName: input.playerName ?? player.name, coinCap: input.coinCap,
      revision: input.revision ?? 0, createdAt: originalMetadata?.createdAt, updatedAt: originalMetadata?.updatedAt,
      submittedBy: clone(originalMetadata?.submittedBy),
       revisions: Array.from({ length: factReview(previous)?.revisions?.length ?? 0 }, () => null), authority: 'human' }; claims.push(report); }
    if (!decision) {
      decision = { id: payload.reportId, revisions: [] };
      reviews.push(decision);
    }
    const resolvedBy = reportActor(ctx), judgeNote = noteText(payload.note);
    rememberReport(room, report, decision, previous, resolvedBy, ctx.at);
    if (report) Object.assign(report, { revision: (input.revision ?? 0) + 1, updatedAt: ctx.at, authority: 'human' });
    Object.assign(decision, { status: payload.approved ? 'approved' : 'rejected', resolvedAt: ctx.at, resolvedBy, judgeNote });
    return achievementPatch(claims, reviews, room.current.records.decisions.reportReviews);
  },
};
/** @param {DraftRoom} room */
function betaPlayers(room) {
  return room.roster.players.map(player => {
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
  recordPaths: ['meta.discardedAttempts', 'meta.testRoom', 'roster.players', 'current'],
  /** @param {DraftRoom} room */
  validate(room, payload, ctx) {
    exact(payload);
    if (ctx.options.betaTestRoomsEnabled !== true || room.meta?.testRoom?.enabled !== true || room.meta?.testRoom?.fullCompanionTest !== true)
      reject('仅完整伴侣测试房可以重开当前测试局', 403);
    const seats = canDraft(room);
    if (!seats.ok) reject(seats.blockers[0]?.message ?? '需要 8 位选手才能重开测试局', 409);
    if (!room.roster.players.every(player => room.current.records.draft.picks?.[player.id])) reject('请先完成本局动物分配', 409);
  },
  /** @param {DraftRoom} room */
  write(room, payload, ctx) {
    const previous = room.current;
    const attempts = [...clone(room.meta?.discardedAttempts ?? []), { roundNumber: /** @type {number} */ (room.meta?.gameNumber),
      attemptId: previous.records.observations.attempt?.id ?? 'legacy', archivedAt: ctx.at,
      current: { ...select(previous, archiveFields), god: select(previous.god, godFields) } }];
    const current = freshCurrent();
    // The completed draft is the only part of the discarded attempt that stays.
    copyDraftFields(current.records.draft, previous.records.draft,
      ['rulesVersion', 'bans', 'banConfirmations', 'picks', 'pickConfirmations',
        'drawStartedAt', 'drawConfirmations', 'refreshes', 'godAnimalKey']);
    if (previous.records.decisions.pickReadinessOverride !== undefined) current.records.decisions.pickReadinessOverride = clone(previous.records.decisions.pickReadinessOverride);
    current.records.observations.attempt = { id: ctx.id(), startedAt: ctx.at };
    current.god = { ...emptyCurrent().god };
    return { patch: { 'meta.discardedAttempts': attempts, current, 'meta.testRoom': { ...room.meta?.testRoom, identityRound: null },
      'roster.players': betaPlayers(room) } };
  },
  // A fresh attempt starts before the draft only: declarations, notices and
  // receipts belong to a game and must be recorded again for this attempt.
  advance() { return 'pregame'; },
};
export const SETTLEMENT_COMMANDS = [confirm, adjust, addOvertime, finishMatch, settleMatch, restartBetaGame,
  reportAchievement, resolveAchievement];
