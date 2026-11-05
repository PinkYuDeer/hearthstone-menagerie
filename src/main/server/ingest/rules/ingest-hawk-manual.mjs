import { eliminationRoundFor, finishedGameRoundFor, runtimeSkillEffect } from "#server/engine/skills.mjs";
import { hawkScope, sameHawkScope, hawkSubjects, hawkEffectSignature, usesIngestHawkExecution } from "./ingest-hawk-rule.mjs";
import { hawkHash as hash, hawkInteger as integer } from "./ingest-hawk-proof.mjs";

const keyFor = (request, playerId) => `execution:${request.id}:${playerId}`;
const terminalKinds = new Set(['none', 'player_eliminated', 'game_ended']);
const roster = room => room.players.filter(player => !player.managed).map(player => player.id);

/** These boundaries are existing domain facts, including a judge's explicit
 * elimination register. A client checkbox never establishes a game ending. */
export function hawkManualTerminals(room, playerId) {
  const result = [], death = eliminationRoundFor(room, playerId), ids = roster(room);
  if (integer(death, 1)) result.push({ kind: 'player_eliminated', throughRound: death });
  const rankings = room.current.rankings ?? [], ended = finishedGameRoundFor(room);
  if (ids.length === 8 && rankings.length === 8 && new Set(rankings).size === 8
    && rankings.every(id => ids.includes(id)) && integer(ended, 1))
    result.push({ kind: 'game_ended', throughRound: ended });
  return result;
}

function context(room, request, playerId) {
  const stored = room.current?.ingestHawkLedger, effect = runtimeSkillEffect(room, request);
  const data = sameHawkScope(stored?.scope, hawkScope(room)) ? stored
    : { scope: hawkScope(room), registrations: {}, snapshot: null };
  if (!usesIngestHawkExecution(room, request) || request.status !== 'approved' || request.ingestHawkSuspended
    || effect.awaitingArmor || effect.awaitingBinding) return null;
  const subject = hawkSubjects(room, request).find(item => item.playerId === playerId);
  if (!subject || !integer(subject.fromRound, 1)) return null;
  return { data, subject, effectSignature: hawkEffectSignature(room, request), key: keyFor(request, playerId) };
}

/** Safe descriptor; no armor, selected gift, source or private proof escapes. */
export function hawkManualEvidenceDraft(room, request, playerId) {
  const ctx = context(room, request, playerId); if (!ctx) return null;
  const saved = ctx.data.registrations?.[ctx.key], terminalOptions = hawkManualTerminals(room, playerId);
  return { requestId: request.id, playerId, fromRound: ctx.subject.fromRound, terminalOptions,
    digest: hash({ scope: hawkScope(room), requestId: request.id, playerId, effectSignature: ctx.effectSignature,
      fromRound: ctx.subject.fromRound, snapshotDigest: ctx.data.snapshot?.digest ?? null,
      manualRevision: saved?.manualRevision ?? 0, terminalOptions,
      rankings: room.current.rankings ?? [], eliminationRounds: room.current.eliminationRounds ?? {} }) };
}

/** Accepted human evidence survives new capture packets, but never survives
 * a changed declaration, reflection scope or corrected actual terminal. */
export function hawkManualEvidenceCurrent(room, request, saved) {
  const ctx = request && context(room, request, saved.playerId), evidence = saved.manualEvidence;
  if (!ctx || ctx.data.registrations?.[ctx.key] !== saved || !saved.applied || saved.applied.effectSignature !== ctx.effectSignature
    || saved.applied.coverage?.fromRound !== ctx.subject.fromRound) return false;
  if (!evidence) return true; // Existing human review of a reliable auto record.
  if (evidence.windowClosed) return hawkManualTerminals(room, saved.playerId).some(terminal =>
    terminal.kind === evidence.terminalKind && terminal.throughRound === evidence.throughRound)
    && !hawkManualTerminals(room, saved.playerId).some(terminal => terminal.throughRound < evidence.throughRound);
  return !hawkManualTerminals(room, saved.playerId).some(terminal => terminal.throughRound < evidence.throughRound);
}

/** Validate before the ledger performs its existing private domain command. */
export function prepareHawkManualEvidence(room, payload, actor, fail) {
  if (actor?.role !== 'judge' || !(room.judges ?? []).some(judge => judge.name === actor.name))
    fail('苍鹰完整窗口须由本房裁判核对', 403);
  if (!payload || Object.keys(payload).some(key => !['type', 'revision', 'requestId', 'playerId', 'digest',
    'fromRound', 'throughRound', 'used', 'windowClosed', 'terminalKind', 'thirdChoiceRound', 'note'].includes(key)))
    fail('苍鹰人工证据包含未知字段');
  if ((payload.note !== undefined && typeof payload.note !== 'string') || payload.note?.length > 500)
    fail('核对说明最多500字');
  if (!/^[a-f0-9]{64}$/.test(payload.digest ?? '') || !integer(payload.used, 0, 10000)
    || !integer(payload.fromRound, 1) || !integer(payload.throughRound, payload.fromRound)
    || typeof payload.windowClosed !== 'boolean' || !terminalKinds.has(payload.terminalKind))
    fail('请填写具体完整窗口、主动选择次数和真实结束边界');
  const request = room.current.skills.find(item => item.id === payload.requestId);
  const ctx = request && context(room, request, payload.playerId);
  if (!ctx || payload.fromRound !== ctx.subject.fromRound) fail('苍鹰声明或实际作用范围已更新', 409);
  const draft = hawkManualEvidenceDraft(room, request, payload.playerId), saved = ctx.data.registrations?.[ctx.key];
  const commandHash = hash({ ...payload, revision: null, digest: null, note: (payload.note ?? '').trim(),
    actor: { name: actor.name, role: actor.role } });
  if (saved?.status === 'active' && saved.manualEvidence?.submissionDigest === payload.digest
    && saved.manualEvidence.commandHash === commandHash && hawkManualEvidenceCurrent(room, request, saved))
    return { duplicate: true, saved };
  if (payload.digest !== draft.digest) fail('苍鹰证据摘要已过期，请刷新后核对', 409);
  const terminals = hawkManualTerminals(room, payload.playerId);
  if (payload.windowClosed) {
    if (!terminals.some(item => item.kind === payload.terminalKind && item.throughRound === payload.throughRound)
      || terminals.some(item => item.throughRound < payload.throughRound))
      fail('请先登记真实终局或该作用人淘汰边界，再确认完整窗口', 409);
  } else if (payload.terminalKind !== 'none' || payload.used <= 2)
    fail('零至两次主动选择须核对到真实结束边界，才能通过', 409);
  if (terminals.some(item => item.throughRound < payload.throughRound)) fail('主动选择窗口不能超过真实结束边界', 409);
  if (payload.used > 2 && !integer(payload.thirdChoiceRound, payload.fromRound, payload.throughRound))
    fail('请填写真实第 3 次主动选择发生的回合');
  if (payload.used <= 2 && payload.thirdChoiceRound != null) fail('未违规时不能登记第 3 次选择回合');
  const verdictState = payload.used > 2 ? 'violated' : 'satisfied';
  const evidenceDigest = hash({ scope: hawkScope(room), basis: payload.digest, commandHash });
  return { request, key: ctx.key, commandHash, evidenceDigest, result: {
    key: ctx.key, requestId: request.id, playerId: payload.playerId, kind: 'execution',
    effectSignature: ctx.effectSignature, evidenceDigest,
    coverage: { playerId: payload.playerId, fromRound: payload.fromRound, throughRound: payload.throughRound,
      used: payload.used, closed: payload.windowClosed, firstThirdChoiceRound: payload.thirdChoiceRound ?? null,
      choices: [], missing: [], conflicts: [], refs: [], authority: 'human' },
    verdict: { state: verdictState, reason: 'hawk_judge_verified_actual_window' } } };
}
