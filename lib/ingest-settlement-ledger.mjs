import { contentHash } from '../services/ingest/store.mjs';
import { evaluateIngestSettlementProof } from './ingest-settlement-proof.mjs';
import { pufferfishOwnsRankings, pufferfishUploadRequired } from './ingest-pufferfish.mjs';
import { viperHitInputs, eliminationRoundFor } from './skills.mjs';
import { applySettlementVipers, applySettlementPandas, settlementAnimalKey } from './ingest-settlement-skills.mjs';

const clone = structuredClone, now = () => new Date().toISOString();
const integer = (value, min = 1, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
const scope = room => ({ roomId: room.id, roomRound: room.roundNumber ?? 0,
  attemptId: room.current?.companionAttemptId ?? null, gameUuid: room.formalCompanion?.gameUuid ?? null });
const activeRoom = room => room.workflowVersion === 2 && ['playing', 'postgame', 'settlement'].includes(room.phase)
  && !room.rounds?.some(round => round.number === room.roundNumber && round.confirmedAt);

function ledger(room) {
  const currentScope = scope(room); let value = room.current.ingestSettlementLedger;
  if (!value || ['roomId', 'roomRound', 'attemptId'].some(key => value.scope?.[key] !== currentScope[key])
    || value.scope.gameUuid && currentScope.gameUuid && value.scope.gameUuid !== currentScope.gameUuid) {
    value = room.current.ingestSettlementLedger = { scope: currentScope, acceptedFacts: { placements: {}, eliminations: {}, roundStartBoards: {}, lethalBoards: {} },
      ownership: { slots: {}, placements: {}, eliminations: {} }, registrations: {} };
    room.current.ingestSettlementReviews = [];
  }
  if (!value.scope.gameUuid && currentScope.gameUuid) value.scope.gameUuid = currentScope.gameUuid;
  value.acceptedFacts.lethalBoards ??= {};
  return value;
}
const resolve = (room, key, decision = 'evidence_updated') => {
  for (const review of room.current.ingestSettlementReviews ?? []) if (review.key === key && review.status === 'pending')
    Object.assign(review, { status: 'resolved', decision });
};
function registration(room, key, fields = {}) {
  const records = ledger(room).registrations;
  return records[key] ??= { key, ...fields };
}
function review(room, key, saved, digest, reason, currentValue, canUseCurrent, canKeep) {
  const list = room.current.ingestSettlementReviews ??= [];
  const same = list.find(item => item.key === key && item.digest === digest && item.status === 'pending');
  const values = { requirement: saved.requirement, ...(saved.playerId ? { playerId: saved.playerId } : {}),
    ...(saved.requestId ? { requestId: saved.requestId } : {}), ...(saved.hitIndex != null ? { hitIndex: saved.hitIndex } : {}),
    ...(saved.gameRound != null ? { gameRound: saved.gameRound } : {}), digest, reason,
    currentValue: clone(currentValue), canUseCurrent, canKeep };
  if (same) { Object.assign(same, values); return same; }
  resolve(room, key, 'superseded');
  const item = { id: `settlement-${contentHash([key, digest, list.length]).slice(0, 24)}`, key, status: 'pending', ...values };
  list.push(item); return item;
}

export function acceptedRoundStartRanking(room, gameRound) {
  const record = room.current?.ingestSettlementLedger?.acceptedFacts?.roundStartBoards?.[gameRound];
  if (record?.status !== 'accepted') return null;
  if (Object.entries(scope(room)).some(([key, value]) => record.scope?.[key] !== value)) return null;
  const value = record.value, ids = room.players.filter(player => !player.managed).map(player => player.id);
  if (!integer(gameRound) || value?.gameRound !== gameRound || value.phase !== 'recruit' || value.boundary !== 'round_start'
    || !Array.isArray(value.players) || value.players.length !== 8 || ids.length !== 8
    || new Set(value.players.map(row => row.playerId)).size !== 8 || new Set(value.players.map(row => row.place)).size !== 8
    || value.players.some(row => !ids.includes(row.playerId) || !integer(row.place, 1, 8) || !integer(row.health, -1_000_000, 1_000_000))) return null;
  return value.players.toSorted((a, b) => a.place - b.place).map(row => ({ ...row, dead: row.health <= 0 }));
}

/** Public, sealed accepted facts remain physical facts even when a judge owns the website field. */
export function recordAcceptedSettlementFact(room, fact) {
  if (!['placement.final', 'elimination.round', 'leaderboard.snapshot'].includes(fact.kind)) return;
  const data = ledger(room), fields = data.acceptedFacts;
  let records, key, value = clone(fact.value);
  if (fact.kind === 'placement.final') { records = fields.placements; key = fact.playerId; if (fact.type === 'fact' && !integer(value, 1, 8)) return; }
  else if (fact.kind === 'elimination.round') { records = fields.eliminations; key = fact.playerId; if (fact.type === 'fact' && !integer(value)) return; }
  else {
    if (!integer(fact.gameRound)) return;
    const lethal = value?.boundary === 'lethal_combat' || fact.discriminator?.startsWith('lethal:');
    if (lethal) {
      const victim = value?.victimPlayerId ?? fact.discriminator?.slice(7);
      if (!room.players.some(player => player.id === victim) || fact.type === 'fact' && value.phase !== 'combat') return;
      records = fields.lethalBoards; key = `${fact.gameRound}:${victim}`;
    } else {
      if (fact.type === 'fact' && (value?.phase !== 'recruit' || value?.boundary !== 'round_start')) return;
      records = fields.roundStartBoards; key = fact.gameRound;
    }
    if (fact.type === 'fact') value = { gameRound: fact.gameRound, phase: value.phase, boundary: value.boundary,
      ...(lethal ? { victimPlayerId: value.victimPlayerId } : {}),
      players: Array.isArray(value.players) ? value.players.map(row => ({ playerId: row.playerId, place: row.place, health: row.health })) : [] };
  }
  const prior = records[key];
  if (Math.max(prior?.cursor ?? 0, prior?.dispute?.cursor ?? 0) >= fact.event.cursor) return;
  if (fact.type === 'review' && fact.kind === 'placement.final' && prior?.status === 'accepted') {
    // Keep the accepted old physical value for strict Core old-to-new proof.
    // The dispute remains a blocker until that exact player's complete group proves the replacement.
    prior.dispute = { cursor: fact.event.cursor, eventId: fact.event.eventId, sealId: fact.event.sealId, value: clone(fact.value) };
    return;
  }
  records[key] = { value: fact.type === 'review' ? clone(prior?.value ?? null) : value,
    eventId: fact.event.eventId, sealId: fact.event.sealId, cursor: fact.event.cursor,
    roomRev: fact.event.roomRev, contextRevision: fact.event.contextRevision,
    evidenceRefs: clone(fact.event.evidence ?? []),
    status: fact.type === 'review' ? 'conflict' : 'accepted', authority: 'ingest_auto', scope: scope(room) };
}

function placementCandidate(room, proof) {
  const facts = ledger(room).acceptedFacts.placements, result = new Map();
  for (const [playerId, record] of Object.entries(facts)) if (record.status === 'accepted') result.set(playerId, record.value);
  for (const group of proof?.settledOrders ?? []) for (const player of group.players) result.set(player.playerId, player.rank);
  return [...result].map(([playerId, rank]) => ({ playerId, rank })).toSorted((a, b) => a.rank - b.rank);
}

function rankActions(room, placements, { force = false } = {}) {
  const data = ledger(room), current = room.current.rankings, target = [...current], ids = room.players.map(player => player.id);
  if (!placements.length || placements.some(item => !ids.includes(item.playerId) || !integer(item.rank, 1, 8))
    || new Set(placements.map(item => item.playerId)).size !== placements.length || new Set(placements.map(item => item.rank)).size !== placements.length)
    return { ok: false, reason: '已接纳的物理终局名次尚未构成唯一顺序', actions: [] };
  for (const item of placements) {
    const previousRank = current.indexOf(item.playerId) + 1;
    if (current[item.rank - 1] === item.playerId) continue;
    const slot = data.ownership.slots[item.rank], owner = data.ownership.placements[item.playerId];
    if (!force && (slot?.authority === 'human' || owner?.authority === 'human'))
      return { ok: false, reason: '人工操作拥有该名次，须由裁判复核当前物理结果', actions: [] };
    if (previousRank && !force && data.ownership.placements[item.playerId]?.authority !== 'ingest_auto'
      && !(previousRank === 1 && room.current.autoWinnerId === item.playerId))
      return { ok: false, reason: '现有名次包含人工记录，不能自动更改', actions: [] };
    if (previousRank) target[previousRank - 1] = null;
  }
  for (const item of placements) target[item.rank - 1] = item.playerId;
  const changed = target.map((value, index) => value !== current[index] ? index : -1).filter(index => index >= 0);
  for (const index of changed) {
    const prior = current[index];
    if (!force && data.ownership.slots[index + 1]?.authority === 'human') return { ok: false, reason: '人工清空或修改过名次，自动结果等待复核', actions: [] };
    if (prior && target.indexOf(prior) < 0) return { ok: false, reason: '更正缺少被占用名次选手的可靠新位置', actions: [] };
    if (prior && !force && data.ownership.placements[prior]?.authority !== 'ingest_auto'
      && !(index === 0 && room.current.autoWinnerId === prior)) return { ok: false, reason: '名次更正将移动人工登记选手', actions: [] };
  }
  const actions = [...changed.filter(index => current[index] != null).map(index => ({ type: 'rank', rank: index + 1, playerId: null })),
    ...changed.filter(index => target[index] != null).sort((a, b) => b - a).map(index => ({ type: 'rank', rank: index + 1, playerId: target[index] }))];
  return { ok: true, actions, target };
}

function applyPlacements(ctx, proof) {
  let room = ctx.room(); if (pufferfishOwnsRankings(room)) return;
  const placements = placementCandidate(room, proof), facts = ledger(room).acceptedFacts.placements;
  if (!placements.length && !Object.values(facts).some(item => item.status === 'conflict')) return;
  const key = 'placements', saved = registration(room, key, { requirement: 'final_placements' });
  const conflicts = Object.values(facts).some(item => item.status === 'conflict' || item.dispute);
  const value = { placements }, digest = contentHash({ facts, placements, proof: proof?.settledOrders ?? [] });
  saved.currentDigest = digest; saved.currentValue = conflicts ? null : value;
  if (saved.manual && saved.reviewedDigest === digest) return;
  const plan = rankActions(room, placements);
  if (conflicts || !plan.ok) {
    saved.retainedValue = { placements: room.current.rankings.flatMap((playerId, index) => playerId ? [{ playerId, rank: index + 1 }] : []) };
    review(room, key, saved, digest, conflicts ? '物理终局名次存在采集冲突，请裁判复核' : plan.reason,
      conflicts ? null : value, !conflicts && rankActions(room, placements, { force: true }).ok, Boolean(saved.retainedValue.placements.length)); return;
  }
  for (const action of plan.actions) ctx.action(action);
  room = ctx.room(); const data = ledger(room);
  for (const action of plan.actions) if (action.playerId) {
    data.ownership.placements[action.playerId] = { authority: 'ingest_auto', value: action.rank };
    data.ownership.slots[action.rank] = { authority: 'ingest_auto', value: action.playerId };
  }
  if (room.current.autoWinnerId) data.ownership.placements[room.current.autoWinnerId] = { authority: 'ingest_auto', value: 1 };
  if (plan.actions.length) Object.assign(registration(room, key), { appliedValue: value, appliedDigest: digest, automatic: true });
  resolve(room, key);
}

function applyEliminations(ctx) {
  for (const [playerId, record] of Object.entries(ledger(ctx.room()).acceptedFacts.eliminations)) {
    const room = ctx.room(); if (room.current.pufferfishAutomaticEliminations?.[playerId] != null) continue;
    const key = `elimination:${playerId}`, saved = registration(room, key, { requirement: 'elimination_round', playerId });
    const value = record.status === 'accepted' ? { playerId, gameRound: record.value } : null, digest = contentHash(record);
    saved.currentDigest = digest; saved.currentValue = value;
    const prior = room.current.eliminationRounds?.[playerId], owner = ledger(room).ownership.eliminations[playerId];
    if (saved.manual && saved.reviewedDigest === digest) continue;
    if (value && prior === value.gameRound) { resolve(room, key); continue; }
    if (!value || owner?.authority === 'human' || prior != null && owner?.authority !== 'ingest_auto') {
      if (prior != null) saved.retainedValue = { playerId, gameRound: prior };
      review(room, key, saved, digest, value ? '实际淘汰回合由人工操作拥有，须裁判复核' : '实际淘汰回合证据存在冲突', value, Boolean(value), Boolean(prior != null)); continue;
    }
    ctx.action({ type: 'set_elimination_round', ...value });
    ledger(ctx.room()).ownership.eliminations[playerId] = { authority: 'ingest_auto', value: value.gameRound };
    Object.assign(registration(ctx.room(), key), { automatic: true, appliedValue: value, appliedDigest: digest }); resolve(ctx.room(), key);
  }
}

function context(ctx) {
  return { ...ctx, hash: contentHash, registration: (key, fields) => registration(ctx.room(), key, fields),
    board: round => acceptedRoundStartRanking(ctx.room(), Number(round)),
    boardRecord: round => ledger(ctx.room()).acceptedFacts.roundStartBoards[round] ?? null,
    resolve: key => resolve(ctx.room(), key), review: (key, saved, ...args) => review(ctx.room(), key, saved, ...args) };
}

export function applySettlementLedger(input) {
  if (!activeRoom(input.room()) || !pufferfishUploadRequired(input.room())) return { evaluations: [], actions: [], reviewPlans: [] };
  const actions = [], ctx = context({ ...input, action: action => { input.action(action); actions.push(action); } });
  const room = ctx.room(), data = ledger(room);
  let proof = input.snapshot ? evaluateIngestSettlementProof({ room, snapshot: input.snapshot, acceptedFacts: data.acceptedFacts }) : data.proof ?? null;
  if (proof) {
    for (const resolved of proof.resolvedDisputes ?? []) {
      const record = data.acceptedFacts.placements[resolved.playerId], dispute = record?.dispute;
      const member = proof.settledOrders.flatMap(group => group.players).find(player => player.playerId === resolved.playerId && player.rank === resolved.newRank);
      if (resolved.kind !== 'placement.final' || !dispute || !member || resolved.value !== resolved.newRank
        || resolved.cursor !== dispute.cursor || resolved.eventId !== dispute.eventId || resolved.sealId !== dispute.sealId
        || resolved.disputeDigest !== contentHash(dispute)
        || proof.conflicts?.some(issue => issue.playerIds?.includes(resolved.playerId))) continue;
      record.disputeHistory ??= [];
      record.disputeHistory.push({ ...clone(dispute), resolution: { proofDigest: proof.digest, evidenceRefs: clone(resolved.evidenceRefs) } });
      delete record.dispute;
    }
    proof = { ...proof, settledOrders: (proof.settledOrders ?? []).filter(group => group.players.every(member => {
      const record = data.acceptedFacts.placements[member.playerId], elimination = data.acceptedFacts.eliminations[member.playerId];
      const dispute = record?.dispute?.value;
      return record?.status === 'accepted' && elimination?.status === 'accepted' && elimination.value === member.eliminationRound
        && [member.previousRank, member.rank].includes(record.value)
        && (!dispute || dispute.reason === 'applied_value_changed' && dispute.candidates?.length === 1 && dispute.candidates[0].value === member.rank);
    })) };
    data.proof = clone(proof);
    for (const group of proof.settledOrders ?? []) for (const member of group.players) {
      const record = data.acceptedFacts.placements[member.playerId];
      if (record?.status !== 'accepted' || ![member.previousRank, member.rank].includes(record.value)) continue;
      const dispute = record.dispute?.value;
      if (dispute && (dispute.reason !== 'applied_value_changed' || dispute.candidates?.length !== 1 || dispute.candidates[0].value !== member.rank)) continue;
      if (record.value !== member.rank) {
        record.history ??= []; record.history.push({ value: record.value, eventId: record.eventId, sealId: record.sealId,
          settlement: { sourceId: group.sourceId, id: group.id, evidenceRefs: clone(group.evidenceRefs) } });
        record.value = member.rank;
      }
      delete record.dispute;
    }
  }
  applyPlacements(ctx, proof); applyEliminations(ctx); applySettlementVipers(ctx);
  // Without a fresh private snapshot, previously accepted orders are not used to invent new relationships.
  applySettlementPandas(ctx, proof);
  return { evaluations: proof ? [proof] : [], actions, reviewPlans: (ctx.room().current.ingestSettlementReviews ?? []).filter(item => item.status === 'pending') };
}

/** Actual human actions take ownership even when their numerical value is unchanged. */
export function preserveSettlementManualAction(before, room, payload) {
  if (!room.current || !activeRoom(room)) return;
  const rankingActions = ['rank', 'record_elimination', 'undo_elimination', 'move_elimination'];
  if (rankingActions.includes(payload.type)) {
    const data = ledger(room), indices = new Set(room.current.rankings.map((value, index) => value !== before.current.rankings[index] ? index : -1).filter(index => index >= 0));
    if (payload.type === 'rank' && integer(payload.rank, 1, 8)) indices.add(payload.rank - 1);
    if (payload.type !== 'rank' && payload.playerId) {
      data.ownership.eliminations[payload.playerId] = { authority: 'human', value: room.current.eliminationRounds?.[payload.playerId] ?? null };
      data.ownership.placements[payload.playerId] = { authority: 'human', value: room.current.rankings.indexOf(payload.playerId) + 1 || null };
      const index = room.current.rankings.indexOf(payload.playerId); if (index >= 0) indices.add(index);
    }
    for (const index of indices) {
      data.ownership.slots[index + 1] = { authority: 'human', value: room.current.rankings[index] };
      for (const playerId of [before.current.rankings[index], room.current.rankings[index]]) if (playerId)
        data.ownership.placements[playerId] = { authority: 'human', value: room.current.rankings.indexOf(playerId) + 1 || null };
      if (payload.type !== 'rank') for (const playerId of [before.current.rankings[index], room.current.rankings[index]]) if (playerId)
        data.ownership.eliminations[playerId] = { authority: 'human', value: room.current.eliminationRounds?.[playerId] ?? null };
    }
  }
  if (payload.type === 'set_elimination_round') ledger(room).ownership.eliminations[payload.playerId] = { authority: 'human', value: payload.gameRound };
  for (const playerId of new Set([...Object.keys(before.current.eliminationRounds ?? {}), ...Object.keys(room.current.eliminationRounds ?? {})]))
    if (room.current.eliminationRounds?.[playerId] !== before.current.eliminationRounds?.[playerId])
      ledger(room).ownership.eliminations[playerId] = { authority: 'human', value: room.current.eliminationRounds?.[playerId] ?? null };
  if (payload.type === 'undo_elimination') for (const id of Object.keys(before.current.eliminationRounds ?? {}))
    if (room.current.eliminationRounds?.[id] !== before.current.eliminationRounds[id]) ledger(room).ownership.eliminations[id] = { authority: 'human', value: null };
  const request = room.current.skills.find(item => item.id === payload.requestId);
  if (request && ['confirm_viper_target', 'revise_skill'].includes(payload.type) && settlementAnimalKey(room, request) === 'viper') {
    const submitted = payload.payload ?? {}, hits = viperHitInputs(request.payload ?? {});
    for (const [index, hit] of hits.entries()) if (payload.type === 'confirm_viper_target' || Object.hasOwn(submitted, 'targetId') || submitted.hits?.[index]?.targetId !== undefined) {
      Object.assign(registration(room, `viper:${request.id}:${index}`, { requirement: 'viper_target', requestId: request.id, hitIndex: index, gameRound: hit.gameRound }),
        { manual: true, withdrawn: false, appliedValue: { requestId: request.id, hitIndex: index, ...hit } });
      request.ingestViperSuspendedHits = (request.ingestViperSuspendedHits ?? []).filter(value => value !== index);
      resolve(room, `viper:${request.id}:${index}`, 'manual_action');
    }
    if (!request.ingestViperSuspendedHits?.length) delete request.ingestViperSuspendedHits;
  }
  if (request && ['adjudicate_panda', 'revise_skill'].includes(payload.type) && settlementAnimalKey(room, request) === 'panda') {
    const data = payload.payload ?? {}, saved = registration(room, `panda:${request.id}`, { requirement: 'panda_order', requestId: request.id, playerId: request.playerId });
    if (Object.hasOwn(data, 'overrides')) saved.manualOverrides = clone(data.overrides);
    if (Object.hasOwn(data, 'simultaneousPlayerIds')) saved.manualSimultaneous = clone(data.simultaneousPlayerIds);
    saved.initialized = true; delete saved.withdrawn;
    const pandaId = request.actorType === 'god' ? room.current.god.boundPlayerId : request.playerId;
    const deathRound = eliminationRoundFor(room, pandaId), known = new Set([...(saved.manualOverrides ?? []).map(item => item.playerId), ...(saved.manualSimultaneous ?? [])]);
    if (deathRound == null || room.players.every(player => player.id === pandaId || eliminationRoundFor(room, player.id) !== deathRound || known.has(player.id)))
      resolve(room, `panda:${request.id}`, 'manual_action');
  }
}

/** A judge chooses a current, server-owned candidate; arbitrary scores/targets are never accepted. */
export function reviewSettlementLedger(input, payload, actor, fail) {
  let room = input.room(); const reviewId = payload.reviewId ?? payload.id;
  if (Object.keys(payload).some(key => !['type', 'revision', 'reviewId', 'id', 'digest', 'decision', 'note'].includes(key))) fail('结算证据复核不接受额外参数');
  const item = (room.current.ingestSettlementReviews ?? []).find(value => value.id === reviewId && value.status === 'pending');
  if (!item || item.digest !== payload.digest) fail('结算事实已更新，请刷新后复核', 409);
  if (!['use_current', 'keep', 'withdraw'].includes(payload.decision)) fail('请选择采用当前、保留或撤销');
  const saved = registration(room, item.key), selected = payload.decision === 'use_current' ? saved.currentValue : saved.retainedValue ?? saved.appliedValue;
  if (payload.decision === 'use_current' && (!item.canUseCurrent || saved.currentDigest !== payload.digest || !selected)) fail('当前事实未完整核实，不能采用', 409);
  if (payload.decision === 'keep' && (!item.canKeep || !selected)) fail('旧登记已失效，不能保留', 409);
  if (item.requirement === 'final_placements') {
    const placements = payload.decision === 'withdraw' ? (saved.appliedValue?.placements ?? []).map(value => ({ ...value, remove: true })) : selected.placements;
    if (payload.decision === 'withdraw') {
      for (const value of placements) {
        const rank = input.room().current.rankings.indexOf(value.playerId) + 1;
        if (rank && ledger(input.room()).ownership.placements[value.playerId]?.authority === 'ingest_auto') input.action({ type: 'rank', rank, playerId: null });
      }
    } else {
      const plan = rankActions(room, placements, { force: true }); if (!plan.ok) fail(plan.reason, 409);
      for (const action of plan.actions) input.action(action);
    }
    for (const value of placements) {
      ledger(input.room()).ownership.placements[value.playerId] = { authority: 'human', value: input.room().current.rankings.indexOf(value.playerId) + 1 || null };
      ledger(input.room()).ownership.slots[value.rank] = { authority: 'human', value: input.room().current.rankings[value.rank - 1] };
    }
  } else if (item.requirement === 'elimination_round') {
    const value = selected ?? saved.appliedValue ?? { playerId: item.playerId };
    input.action({ type: 'set_elimination_round', playerId: value.playerId, gameRound: payload.decision === 'withdraw' ? null : value.gameRound });
    ledger(input.room()).ownership.eliminations[value.playerId] = { authority: 'human', value: payload.decision === 'withdraw' ? null : value.gameRound };
  } else if (item.requirement === 'viper_target') {
    const request = input.room().current.skills.find(value => value.id === item.requestId), index = item.hitIndex ?? 0;
    if (!request) fail('毒液声明已不存在', 409);
    if (payload.decision === 'withdraw') {
      request.ingestViperSuspendedHits = [...new Set([...(request.ingestViperSuspendedHits ?? []), index])]; request.executionStatus = 'awaiting_target';
    } else {
      const hits = viperHitInputs(request.payload).map((hit, position) => ({ targetId: position === index ? selected.targetId : hit.targetId }));
      input.action({ type: 'confirm_viper_target', requestId: request.id, payload: hits.length === 1 ? hits[0] : { hits } });
      const latest = input.room().current.skills.find(value => value.id === request.id);
      latest.ingestViperSuspendedHits = (latest.ingestViperSuspendedHits ?? []).filter(value => value !== index);
      if (!latest.ingestViperSuspendedHits.length) delete latest.ingestViperSuspendedHits;
    }
  } else if (item.requirement === 'panda_order') {
    const overrides = payload.decision === 'withdraw' ? [] : selected.overrides;
    const manualIds = new Set((saved.manualOverrides ?? []).map(value => value.playerId));
    const merged = [...(saved.manualOverrides ?? []), ...overrides.filter(value => !manualIds.has(value.playerId))];
    input.action({ type: 'adjudicate_panda', requestId: item.requestId, payload: { overrides: merged }, note: payload.note });
    registration(input.room(), item.key).manualOverrides = merged;
  } else fail('不支持此结算复核类型');
  room = input.room(); Object.assign(registration(room, item.key), { manual: true, status: payload.decision === 'withdraw' ? 'withdrawn' : 'recorded',
    withdrawn: payload.decision === 'withdraw', reviewedDigest: payload.digest,
    ...(payload.decision === 'withdraw' ? {} : { appliedValue: clone(selected) }) });
  const latest = room.current.ingestSettlementReviews.find(value => value.id === reviewId);
  Object.assign(latest, { status: 'resolved', decision: payload.decision, note: typeof payload.note === 'string' ? payload.note.trim().slice(0, 1000) : '',
    reviewedAt: now(), reviewedBy: { name: actor.name, role: actor.role } });
  return { reviewId, decision: payload.decision };
}
