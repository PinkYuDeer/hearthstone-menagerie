import { evaluateIngestLionProof } from "./ingest-lion-proof.mjs";
import { CURRENT_LION_SELECTION, evaluateLionSurvivorBoard, lionEvidenceDigest,
  lionScope, lionSelectionFor, sameLionScope } from "#server/engine/lion-rule.mjs";

const clone = structuredClone;
const now = () => new Date().toISOString();
const active = room => ['playing', 'postgame', 'settlement'].includes(room?.phase)
  && !room.rounds?.some(round => (round.number ?? round.roundNumber) === room.roundNumber && round.confirmedAt);
const targetRecord = (room, id, gameRound) => room.current?.formalLionTargets?.[gameRound]?.byRequestId?.[id];
const requestFor = (room, id) => room.current?.skills?.find(item => item.id === id);

function ledger(room) {
  let data = room.current.ingestLionLedger;
  const scope = lionScope(room);
  if (!data || !sameLionScope(room, data.scope)) {
    // A pending room may acquire its game UUID after declarations. It has no
    // accepted binding until then; keep the same attempt's manual decisions.
    const adoptsGame = data && data.scope?.gameUuid == null && scope.gameUuid != null
      && ['roomId', 'roomRound', 'attemptId'].every(key => data.scope[key] === scope[key]);
    if (adoptsGame) data.scope = scope;
    else { data = room.current.ingestLionLedger = { scope, registrations: {} }; room.current.ingestLionReviews = []; }
  }
  return data;
}
const save = (room, id) => ledger(room).registrations[id] ??= { requestId: id, status: 'pending' };
function resolve(room, id, decision = 'evidence_updated') {
  for (const item of room.current.ingestLionReviews ?? []) if (item.requestId === id && item.status === 'pending')
    Object.assign(item, { status: 'resolved', decision });
}
function validRetained(room, saved) {
  const value = saved.retainedValue ?? saved.appliedValue;
  if (!value || value.gameRound !== saved.gameRound || !sameLionScope(room, saved.scope)
    || value.board?.gameRound !== saved.gameRound || value.board.phase !== 'recruit' || value.board.boundary !== 'round_start') return null;
  const evaluated = evaluateLionSurvivorBoard({ room, gameRound: saved.gameRound, players: value.board?.players });
  return evaluated.state === 'satisfied' && evaluated.boardDigest === value.boardDigest
    && evaluated.targetId === value.targetId ? value : null;
}
function review(room, proof, saved) {
  const list = room.current.ingestLionReviews ??= [];
  const existing = list.find(item => item.requestId === proof.requestId && item.evidenceDigest === proof.evidenceDigest && item.status === 'pending');
  const fields = { requestId: proof.requestId, playerId: proof.playerId, gameRound: proof.gameRound,
    state: proof.state, reason: proof.reason, evidenceDigest: proof.evidenceDigest,
    currentTargetId: proof.targetId, previousTargetId: (saved.retainedValue ?? saved.appliedValue)?.targetId ?? null,
    canUseCurrent: proof.state === 'satisfied' || proof.state === 'not_applicable' && proof.reason === 'lion_game_ended_before_effect_round',
    canKeep: canKeepRetained(room, saved) };
  if (existing) { Object.assign(existing, fields); return existing; }
  for (const item of list) if (item.requestId === proof.requestId && item.status === 'pending') item.status = 'superseded';
  const item = { id: `lion-${lionEvidenceDigest([proof.requestId, proof.evidenceDigest, list.length]).slice(0, 24)}`,
    status: 'pending', ...fields };
  list.push(item); return item;
}
function actionFor(proof, status, authority = 'ingest_auto', value = proof.value, reason = proof.reason) {
  return { type: 'apply_ingest_lion_target', requestId: proof.requestId, gameRound: proof.gameRound,
    status, evidenceDigest: proof.evidenceDigest, reason, authority,
    ...(status === 'active' ? { players: clone(value.board.players) } : {}) };
}
function run(ctx, proof, status, authority = 'ingest_auto', value, reason) {
  const action = actionFor(proof, status, authority, value, reason);
  ctx.action(action); ctx.actions?.push(action);
}
function recordProof(saved, proof) {
  Object.assign(saved, { playerId: proof.playerId, gameRound: proof.gameRound, scope: clone(proof.scope),
    declarationDigest: proof.declarationDigest, currentDigest: proof.evidenceDigest, currentValue: clone(proof.value),
    currentState: proof.state, reason: proof.reason, currentProvenance: clone(proof.evidenceRefs) });
}
function ownedProof(room, requestId, value) {
  const candidate = clone(room);
  candidate.current.formalLionTargets ??= {};
  candidate.current.formalLionTargets[value.gameRound] ??= { byRequestId: {} };
  candidate.current.formalLionTargets[value.gameRound].byRequestId[requestId] = {
    ...clone(value), status: 'active', authority: 'human', scope: lionScope(room), selection: CURRENT_LION_SELECTION,
  };
  return evaluateIngestLionProof({ room: candidate, requestId });
}
function canKeepRetained(room, saved) {
  const value = validRetained(room, saved);
  return Boolean(value && ownedProof(room, saved.requestId, value).state === 'satisfied');
}

/** Called inside the existing staged website transaction. Only the supplied
 * private domain capability can bind, suspend or close a target. */
export function applyIngestLionLedger(input) {
  if (!active(input.room())) return { evaluations: [], actions: [], reviewPlans: [] };
  const actions = [], ctx = { ...input, actions }, evaluations = [];
  const ids = new Set([...Object.keys(ledger(input.room()).registrations),
    ...input.room().current.skills.filter(request => lionSelectionFor(request) === CURRENT_LION_SELECTION
      && (request.kind ?? request.payload?.mode) !== 'copy').map(request => request.id)]);
  for (const id of ids) {
    const room = input.room(), request = requestFor(room, id);
    if (!request || lionSelectionFor(request) !== CURRENT_LION_SELECTION) { resolve(room, id, 'declaration_removed'); continue; }
    const proof = evaluateIngestLionProof({ room, request }); evaluations.push(proof);
    const saved = save(room, id), oldDeclaration = saved.declarationDigest;
    const record = targetRecord(room, id, proof.gameRound);
    if (!saved.appliedValue && record?.status === 'active' && record.authority === 'human') {
      const human = room.current.lionSurvivorBoards?.[proof.gameRound];
      if (human?.board) saved.appliedValue = { requestId: id, gameRound: proof.gameRound,
        targetId: record.targetId, board: clone(human.board), boardDigest: human.boardDigest };
      saved.manual = true;
    }
    recordProof(saved, proof);
    if (saved.withdrawn) { saved.status = 'withdrawn'; resolve(input.room(), id, 'human_withdrawal'); continue; }
    if (saved.manual || proof.authority === 'human') {
      saved.manual = true;
      if (saved.status === 'not_applicable' && saved.reviewedDigest === proof.evidenceDigest) {
        resolve(input.room(), id, 'human_not_applicable'); continue;
      }
      if (saved.appliedDigest && saved.appliedDigest !== proof.evidenceDigest || saved.status === 'suspended') {
        if (saved.appliedValue && !saved.retainedValue) saved.retainedValue = clone(saved.appliedValue);
        if (record?.status === 'active') run(ctx, proof, 'suspended', 'human');
        save(input.room(), id).status = 'suspended'; review(input.room(), proof, save(input.room(), id)); continue;
      }
      if (proof.authority === 'human' && proof.state === 'satisfied' && (!record || record.status !== 'active'
          || record.targetId !== proof.targetId || record.boardDigest !== proof.value.boardDigest)) {
        run(ctx, proof, 'active', 'human');
        Object.assign(save(input.room(), id), { appliedValue: clone(proof.value), appliedDigest: proof.evidenceDigest, status: 'recorded' });
      } else if (proof.authority === 'human' && proof.state === 'satisfied') saved.status = 'recorded';
      // Current human physical facts remain authoritative over automatic
      // candidates. A missing human board is not replaced by an auto board.
      if (proof.authority === 'human' && proof.state === 'satisfied') resolve(input.room(), id, 'human_board');
      else {
        if (record?.status === 'active') run(ctx, proof, 'suspended', 'human');
        save(input.room(), id).status = 'suspended';
        if (saved.reviewedDigest !== proof.evidenceDigest) review(input.room(), proof, save(input.room(), id));
      }
      continue;
    }
    const changed = saved.appliedDigest && (saved.appliedDigest !== proof.evidenceDigest || oldDeclaration !== proof.declarationDigest);
    if (changed || saved.status === 'suspended') {
      if (saved.appliedValue && !saved.retainedValue) saved.retainedValue = clone(saved.appliedValue);
      if (record?.status === 'active') run(ctx, proof, 'suspended');
      save(input.room(), id).status = 'suspended';
      review(input.room(), proof, save(input.room(), id)); continue;
    }
    if (proof.state === 'satisfied') {
      if (saved.appliedDigest !== proof.evidenceDigest || record?.status !== 'active') run(ctx, proof, 'active');
      Object.assign(save(input.room(), id), { appliedValue: clone(proof.value), appliedDigest: proof.evidenceDigest, status: 'recorded', automatic: true });
      resolve(input.room(), id);
    } else if (proof.state === 'not_applicable' && proof.reason === 'lion_game_ended_before_effect_round') {
      if (saved.status !== 'not_applicable' || record?.status !== 'not_applicable') run(ctx, proof, 'not_applicable');
      Object.assign(save(input.room(), id), { status: 'not_applicable', appliedDigest: proof.evidenceDigest }); resolve(input.room(), id);
    } else {
      saved.status = proof.state === 'conflict' ? 'conflict' : 'pending';
      if (proof.state === 'conflict') review(input.room(), proof, saved);
      else resolve(input.room(), id, 'awaiting_evidence');
    }
  }
  return { evaluations, actions, reviewPlans: lionEvidenceBlockers(input.room()) };
}

/** A real judge board submission takes ownership even for the exact same
 * rows/digest. No comparison of resulting values can infer human intent. */
export function preserveLionManualAction(before, room, payload) {
  if (!active(room) || payload.type !== 'record_lion_survivor_board') return;
  const request = requestFor(room, payload.requestId);
  if (!request || lionSelectionFor(request) !== CURRENT_LION_SELECTION) return;
  const proof = evaluateIngestLionProof({ room, request }), saved = save(room, request.id);
  recordProof(saved, proof);
  Object.assign(saved, { manual: true, withdrawn: false, status: proof.state === 'satisfied' ? 'recorded' : 'pending',
    reviewedDigest: proof.evidenceDigest, appliedDigest: proof.evidenceDigest, appliedValue: clone(proof.value) });
  resolve(room, request.id, 'human_board');
}

/** Public HTTP supplies only an opaque review and its current digest. Complete
 * board candidates remain private and are re-evaluated before every decision. */
export function reviewIngestLionEvidence(ctx, payload, actor, fail) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'reviewId', 'evidenceDigest', 'decision', 'note'].includes(key)))
    fail('狮子证据复核包含不支持的字段', 400);
  if (!['use_current', 'keep', 'withdraw'].includes(payload.decision)) fail('请选择有效的狮子证据复核决定', 400);
  const room = ctx.room(); if (!active(room)) fail('当前对局不可复核狮子证据', 409);
  const item = room.current.ingestLionReviews?.find(value => value.id === payload.reviewId && value.status === 'pending');
  if (!item || item.evidenceDigest !== payload.evidenceDigest) fail('狮子证据已变化，请刷新后核对', 409);
  const proof = evaluateIngestLionProof({ room, requestId: item.requestId }), saved = save(room, item.requestId);
  if (proof.evidenceDigest !== payload.evidenceDigest || saved.currentDigest !== payload.evidenceDigest)
    fail('狮子证据摘要已过期，请核对当前榜', 409);
  let value = null, appliedProof = proof;
  if (payload.decision === 'use_current') {
    if (proof.state === 'satisfied') { value = proof.value; run(ctx, proof, 'active', 'human'); }
    else if (proof.state === 'not_applicable' && proof.reason === 'lion_game_ended_before_effect_round') run(ctx, proof, 'not_applicable', 'human');
    else fail('当前没有可靠完整的狮子生效榜', 409);
  } else if (payload.decision === 'keep') {
    value = validRetained(room, saved); if (!value) fail('保留旧对象须有对应完整原子榜，请重新核对', 409);
    appliedProof = ownedProof(room, item.requestId, value);
    if (appliedProof.state !== 'satisfied') fail('旧完整榜已不满足当前声明与生效边界，请重新核对', 409);
    run(ctx, appliedProof, 'active', 'human', value, 'human_kept_complete_board');
  } else run(ctx, proof, 'suspended', 'human', null, 'human_withdrawal');
  const latest = save(ctx.room(), item.requestId);
  recordProof(latest, appliedProof);
  Object.assign(latest, { manual: true, withdrawn: payload.decision === 'withdraw',
    status: payload.decision === 'withdraw' ? 'withdrawn' : proof.state === 'not_applicable' ? 'not_applicable' : 'recorded',
    reviewedDigest: appliedProof.evidenceDigest, appliedDigest: appliedProof.evidenceDigest,
    ...(value ? { appliedValue: clone(value) } : {}) });
  delete latest.retainedValue;
  const resolved = ctx.room().current.ingestLionReviews.find(value => value.id === item.id);
  Object.assign(resolved, { status: 'resolved', decision: payload.decision,
    note: typeof payload.note === 'string' ? payload.note.trim().slice(0, 1000) : '',
    reviewedAt: now(), reviewedBy: { name: actor?.name ?? '', role: actor?.role ?? '' } });
  return { reviewId: item.id, decision: payload.decision };
}

const safe = (item, review = false) => {
  const result = {};
  for (const key of [...(review ? ['id', 'canUseCurrent', 'canKeep'] : []), 'requestId', 'playerId', 'gameRound', 'state',
    'reason', 'currentTargetId', 'previousTargetId', 'evidenceDigest', 'authority']) if (item[key] !== undefined) result[key] = clone(item[key]);
  return result;
};
export function lionEvidenceBlockers(room) {
  return (room.current?.ingestLionReviews ?? []).filter(item => item.status === 'pending').map(item => safe(item, true));
}
export function lionEvidenceRegistrations(room) {
  return Object.values(room.current?.ingestLionLedger?.registrations ?? {}).map(item => safe({
    requestId: item.requestId, playerId: item.playerId, gameRound: item.gameRound, state: item.status,
    reason: item.reason, currentTargetId: item.currentValue?.targetId ?? null,
    previousTargetId: (item.retainedValue ?? item.appliedValue)?.targetId ?? null,
    evidenceDigest: item.currentDigest, authority: item.manual ? 'human' : 'ingest_auto',
  }));
}
