import { createHash } from 'node:crypto';
import { createAnimalVerdict } from "#server/ingest/service/animal-verdict.mjs";
import { manualRuleRequirements, normalizeManualRuleEvidence } from "#server/ingest/integration/ingest-manual-rule.mjs";
import { hawkRegistrationRequirements, hawkRegistrationRecords } from "#server/ingest/rules/ingest-hawk-display.mjs";
import { prepareHawkManualEvidence } from "#server/ingest/rules/ingest-hawk-manual.mjs";
import { hawkScope } from "#server/ingest/rules/ingest-hawk-rule.mjs";
import { combatRegistrationRequirements, combatRegistrationRecords } from "#server/ingest/combat/ingest-combat-display.mjs";
import { combatAnimalKey } from "#server/ingest/combat/ingest-combat-scope.mjs";
import { reviewCombatManualScope, applyCombatManualScopes } from "#server/ingest/combat/ingest-combat-manual-scope.mjs";
import { combatScope } from "#server/ingest/combat/ingest-combat-state.mjs";
import { runtimeSkillEffect, godSkillEffectState } from "#server/engine/skills.mjs";

const clone = value => structuredClone(value);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stages = ['playing', 'postgame', 'settlement'];
export const DEMO_MANUAL_FACT_ACTIONS = new Set(['record_manual_rule_evidence',
  'record_hawk_manual_evidence', 'review_combat_manual_scope', 'review_early_game_end']);
const basisFor = room => hash({ id: room.id, round: room.roundNumber, phase: room.phase,
  picks: room.current.picks, skills: room.current.skills, god: room.current.god,
  rankings: room.current.rankings, eliminationRounds: room.current.eliminationRounds,
  battles: room.current.battleReports, kills: room.current.combatEvents,
  damage: room.current.damageReports, checks: room.current.postgameCombatChecks });

/** Teaching data is created only in this throwaway clone. Its clock and unknown
 * capture windows are explicitly simulated; they never enter an engine, a
 * collector, a receipt of player execution, or a real score/asset store. */
function context(room, saved) {
  const basis = basisFor(room), stored = saved.manualFacts?.basis === basis ? clone(saved.manualFacts) : {
    basis, rules: [], hawk: {}, combat: {}, history: [] };
  const teaching = clone(room), round = room.roundNumber;
  const gameUuid = `demo-manual-${room.id}-${round}`, gameRound = room.phase === 'playing' ? 6 : 12;
  teaching.workflowVersion = 2;
  teaching.formalCompanion = { enabled: true, version: 2, roomRound: round, gameUuid,
    gameClock: { gameRound, phase: room.phase === 'playing' ? 'combat' : 'complete', evidenceFactId: 'demo-only-clock' },
    gameClockRevision: 1, gameClockBinding: { roomRound: round, gameUuid } };
  teaching.current.rulesVersion ??= '1013';
  teaching.current.companionAttemptId = 'demo-only-manual-facts';
  teaching.current.formalExecutionEvidence = [...(teaching.current.formalExecutionEvidence ?? []).filter(row =>
    !stored.rules.some(item => item.requestId === row.requestId && item.playerId === row.playerId
      && item.gameRound === row.gameRound && item.requirement === row.requirement)), ...clone(stored.rules)];
  teaching.current.ingestHawkLedger = { scope: hawkScope(teaching), registrations: clone(stored.hawk), evaluations: [] };
  const data = teaching.current.ingestCombatLedger = { scope: combatScope(teaching), registrations: {},
    rawEvaluations: [], evaluations: [], manualScopeConfirmations: clone(stored.combat), manualScopeHistory: [] };
  for (const request of teaching.current.skills ?? []) {
    const animalKey = combatAnimalKey(teaching, request);
    if (!animalKey || request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy') continue;
    const effect = runtimeSkillEffect(teaching, request), god = godSkillEffectState(teaching, request);
    if (effect.awaitingBinding || god.awaitingBinding || effect.ineffective) continue;
    const metrics = animalKey === 'rooster' ? ['courage', 'armor', 'ren'] : [{ wolf: 'kills', spider: 'kills',
      hedgehog: 'damage', owl: 'battles', flamingo: 'kills', pufferfish: 'blast', dog: 'survival' }[animalKey]];
    for (const metric of metrics) {
      const fromRound = god.effectStartRound ?? 1, throughRound = Math.max(fromRound, gameRound);
      const subjectId = ['spider', 'flamingo'].includes(animalKey) ? request.payload.targetId : request.playerId;
      const verdict = createAnimalVerdict({ animalKey, rulesVersion: String(teaching.current.rulesVersion),
        declarationId: request.id, state: 'pending_evidence',
        window: { scope: 'alive', fromRound, throughRound, closed: false, closedBy: null },
        evidence: { refs: [], complete: false, missing: [`round:${throughRound}:demo_no_collector`], conflicts: [] },
        reason: 'demo_missing_capture' });
      data.rawEvaluations.push({ key: `demo-manual:${request.id}:${metric}`, requestId: request.id,
        playerId: request.playerId, animalKey, metric, verdict, evidenceDigest: hash({ basis, requestId: request.id, metric }),
        privateDependencies: { coverage: { subjectId, terminalRound: null } } });
    }
  }
  data.evaluations = applyCombatManualScopes(teaching, clone(data.rawEvaluations));
  return { teaching, stored, basis };
}

export function demoManualFactRequirements(room, saved, requirements = []) {
  if (!stages.includes(room.phase)) return requirements;
  const { teaching } = context(room, saved);
  // The separate scope form must not swallow the existing actual-trigger
  // forms: a complete-range confirmation never records a missing battle.
  const wrapped = manualRuleRequirements(teaching,
    [...hawkRegistrationRequirements(teaching, requirements), ...combatRegistrationRequirements(teaching)]);
  const manualIds = new Set(wrapped.filter(item => item.kind === 'ingest_manual_rule').map(item => item.skillRequestId));
  const hawkSaved = id => Object.values(teaching.current.ingestHawkLedger.registrations).some(item => item.requestId === id);
  return wrapped.filter(item => !(manualIds.has(item.skillRequestId)
    && ['execution', 'pending_collaboration', 'manual_evidence'].includes(item.kind)))
    .filter(item => item.source !== 'ingest_hawk' || item.registrationForms?.length || item.hawkManualEvidence?.length || hawkSaved(item.skillRequestId))
    .map(item => item.source?.startsWith('ingest_') ? { ...item, simulated: true,
      ...(item.source === 'ingest_hawk' && !item.registrationForms?.length && !item.hawkManualEvidence?.length
        ? { humanConfirmed: true } : {}),
      reason: `模拟缺证练习：${item.reason}` } : item);
}

export function demoManualFactRecords(room, saved) {
  if (!stages.includes(room.phase)) return [];
  const { teaching, stored } = context(room, saved);
  return [...hawkRegistrationRecords(teaching), ...combatRegistrationRecords(teaching).filter(row => row.reviewed),
    ...stored.rules.map(record => ({ key: `demo-manual-rule:${record.requestId}:${record.playerId}:${record.gameRound}`,
      playerId: record.playerId, source: 'judge', reviewed: true, finalized: true, visibility: 'owner_and_judge',
      type: 'ingest_domain_registration', title: '裁判已核对模拟事实', payload: { requestId: record.requestId,
        gameRound: record.gameRound, requirement: record.requirement, verdict: record.verdict } }))]
    .map(item => ({ ...item, simulated: true, title: `模拟 · ${item.title}` }));
}

/** The public demo action uses the same production validators. Only the small
 * independent teaching state is returned; the supplied room stays unchanged. */
export function applyDemoManualFact({ room, saved, viewer, mode, payload, fail }) {
  if (!viewer.isJudge || !['judge', 'test'].includes(mode)) fail(403, '仅演示裁判或测试视角的当前裁判可补齐模拟事实');
  if (!stages.includes(room.phase)) fail(409, '请在模拟对局或局后核对事实');
  const { teaching, stored } = context(room, saved);
  const reject = (message, status = 400) => fail(status, message);
  const actor = { name: teaching.judges?.[0]?.name ?? teaching.judgeName ?? '演示裁判', role: 'judge' };
  teaching.judges ??= [{ name: actor.name }];
  if (payload.type === 'record_manual_rule_evidence') {
    const normalized = normalizeManualRuleEvidence(teaching, payload, reject);
    const same = row => row.requestId === normalized.requestId && row.playerId === normalized.playerId
      && row.gameRound === normalized.gameRound && row.requirement === normalized.requirement;
    stored.rules = stored.rules.filter(row => !same(row));
    stored.rules.push({ ...normalized, source: 'judge', reviewedAt: `demo-review-${stored.history.length + 1}` });
  } else if (payload.type === 'record_hawk_manual_evidence') {
    const value = prepareHawkManualEvidence(teaching, payload, actor, reject);
    if (!value.duplicate) stored.hawk[value.key] = { key: value.key, kind: 'execution',
      requestId: value.request.id, playerId: payload.playerId, status: 'active', authority: 'human',
      applied: clone(value.result), manualRevision: (stored.hawk[value.key]?.manualRevision ?? 0) + 1,
      manualEvidence: { ...clone(payload), submissionDigest: payload.digest, commandHash: value.commandHash } };
  } else if (payload.type === 'review_combat_manual_scope') {
    reviewCombatManualScope(teaching, payload, actor, reject);
    stored.combat = clone(teaching.current.ingestCombatLedger.manualScopeConfirmations);
  } else fail(400, '不支持的模拟事实动作');
  stored.history.push({ type: payload.type, requestId: payload.requestId, simulated: true });
  return stored;
}
