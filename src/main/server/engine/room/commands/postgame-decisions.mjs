/** @typedef {import('../records/room-record-types.js').DraftRecordPatch} DraftRecordPatch */
/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** Human postgame decisions and supplemental claims. These commands never
 * calculate scores, infer a receipt or approve a rule from a cached verdict. */
import { reject as fail } from '#server/engine/room/authority.mjs';
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';
import { SETTLEMENT_FACT_ACTIONS, applySettlementFactAction } from '#server/engine/settlement-facts.mjs';
import { applyRuleFactAction } from '#server/engine/rule-fact-actions.mjs';
import { roomScope, sameScope } from '#server/engine/rules/facts/support/common.mjs';
import { sameRuleFactScope } from '#server/engine/rules/facts/support/manual-facts.mjs';
import { animalForUse, deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { recordAnimalReviewProof } from '#server/engine/room/records/animal-review-proofs.mjs';
import { bindExecutionPenalty, reviewExecutionPenalty } from '#server/engine/rules/kernel/execution-penalties.mjs';

const clone = structuredClone;
const phases = ['playing', 'postgame', 'settlement'];
function exact(payload, fields) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...fields].includes(key))) fail('人工裁定包含无效字段');
}
function note(value = '', required = false, max = 500) {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u001f\u007f]/u.test(value) || required && !value.trim()) fail('请填写有效的裁定说明');
  return value.trim();
}
const actor = ctx => ({ role: ctx.actor.role, id: ctx.actor.id, name: ctx.session?.name ?? ctx.actor.name ?? null,
  ...(ctx.actor.playerId ? { playerId: ctx.actor.playerId } : {}) });
/** @param {DraftRoom} room */
function early(room, payload, ctx) {
  exact(payload, ['decision', 'gameRound', 'evidenceDigest', 'confirmedComplete', 'note']);
  if (!['confirm', 'withdraw'].includes(payload.decision)) fail('请选择确认或撤回提前终局');
  const candidate = checkEarlyCandidate(room, payload, ctx);
  if (payload.decision === 'confirm' && payload.confirmedComplete !== true) fail('请明确确认完整八人终局及淘汰时点');
  return { candidate, note: note(payload.note) };
}
/** @param {DraftRoom} room */
export function checkEarlyCandidate(room, payload, ctx) {
  const candidate = room.current.earlyGameEndConfirmation;
  if (!candidate || candidate.evidenceDigest !== payload.evidenceDigest || candidate.gameRound !== payload.gameRound
    || candidate.scope && !sameScope(candidate.scope, ctx.scope)) fail('本局终点或事实已变化，请刷新后核对', 409);
  return candidate;
}
/** @param {DraftRoom} room */
function animalDecision(room, payload, ctx, commandType) {
  exact(payload, ['requestId', 'playerId', 'instanceId', 'payload', 'note']);
  const { use, review, grant, definition, registration, previous } = animalDecisionSource(room, payload, ctx, commandType);
  const data = payload.payload;
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length) fail('请填写有效裁定');
  const result = registration.validate(data, { selected: { use, playerId: grant.subject }, players: room.roster.players,
    params: definition.params, previous, fail, note });
  return { review, grant, definition, decision: result, auditKind: registration.decisionAudit, note: note(payload.note) };
}
/** @param {DraftRoom} room */
export function animalDecisionSource(room, payload, ctx, commandType) {
  const rules = ctx.ruleSet ?? ctx.options?.ruleSet ?? productionRuleSet();
  const animal = key => rules.animals.find(row => row.key === key);
  const supports = definition => definition?.registrations?.find(row => row.command === commandType && row.decisionAudit);
  let use = null, review = null, identity = null;
  if (payload.requestId != null) {
    use = declarationUses(room).find(use => use.id === payload.requestId);
    review = declarationReview(room, payload.requestId);
    identity = use ?? review?.abilityRef;
    if (!identity || review?.status !== 'approved' || use && (use.withdrawal.active || use.kind === 'copy'))
      fail('请选择当前有效技能来源', 409);
    let animalKey;
    try { animalKey = use ? animalForUse(room, use, rules) : identity.animalKey; } catch { fail('技能授予来源不明确', 409); }
    if (!supports(animal(animalKey))) fail('当前技能不支持本项裁定', 409);
  }
  const grants = deriveGrants(room, rules).filter(grant => supports(animal(grant.animalKey))
    && grant.state === 'active' && (payload.instanceId == null || grant.instanceId === payload.instanceId)
    && (payload.playerId == null || grant.subject === payload.playerId)
    && (!identity || grant.owner === (identity.actorType === 'god' ? identity.ownerId : identity.playerId)
      && (grant.origin === 'symbiosis') === (identity.actorType === 'god')));
  if (grants.length !== 1) fail('请明确选择唯一实际技能来源', 409);
  const grant = grants[0];
  const definition = animal(grant.animalKey), registration = supports(definition);
  const previous = (room.current.records.decisions.ruleHistory ?? []).findLast(row => row.kind === registration.decisionAudit
    && row.instanceId === grant.instanceId && sameScope(row.scope, ctx.scope));
  return { use, review, grant, definition, registration, previous };
}
/** @param {DraftRoom} room */
function penalty(room, payload, ctx) {
  exact(payload, ['penaltyId', 'active', 'note', 'version']);
  const result = penaltyCandidate(room, payload, ctx);
  if (typeof payload.active !== 'boolean') fail('请明确保留或撤回罚分');
  return { ...result, note: note(payload.note, true) };
}
/** @param {unknown} value @returns {value is Record<string, unknown>} */
const bindingObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @param {unknown} value
 * @returns {value is Pick<import('../records/decision-record-types.js').PenaltyReviewedSource, 'key' | 'digest' | 'generation' | 'source'>} */
function isPenaltyBinding(value) {
  return bindingObject(value) && typeof value.key === 'string' && typeof value.digest === 'string'
    && Number.isSafeInteger(value.generation) && bindingObject(value.source) && typeof value.source.useId === 'string'
    && typeof value.source.instanceId === 'string' && typeof value.source.originalRecipient === 'string';
}
/** @param {DraftRoom} room */
export function penaltyCandidate(room, payload, ctx) {
  const stored = room.observationInputs?.penalties?.find(row => row.id === payload.penaltyId);
  const projected = stored ? undefined : room.current.ruleProjection?.executionPenalties?.find(row => row.id === payload.penaltyId && row.source === 'rules');
  const record = stored ?? projected, bindings = record?.obligationBindings;
  const sourceScope = stored ? room.observationInputs?.scope : projected?.scope;
  if (!record || !sameScope(sourceScope, ctx.scope) || !bindings?.length || !bindings.every(isPenaltyBinding)) fail('罚分来源或范围已变化，不能补造义务绑定', 409);
  const previousReview = room.current.records.decisions.executionPenaltyReviews.find(row => row.id === record.id);
  if (payload.version !== undefined && payload.version !== (previousReview?.version ?? projected?.version ?? 1)) fail('罚分决定已变化，请刷新后复核', 409);
  const definition = productionRuleSet().constraints.find(row => row.penalty.requirement === record.requirement && row.penalty.delta === record.delta);
  if (!definition) fail('罚分种类不受当前规则支持');
  // Current bindings must identify the original source exactly. A retired source
  // can be reviewed explicitly; the kernel binds that review to its full state.
  const obligations = ctx.obligations ?? {};
  for (const binding of bindings) {
    const row = obligations[binding.key];
    if (!row || row.kind !== 'confirmExecution' || row.useId !== binding.source?.useId
      || row.instanceId !== binding.source?.instanceId || row.content.originalRecipient !== binding.source?.originalRecipient
      || !record.sourceRequestIds?.includes(row.useId) || !row.content.instructions?.some(instruction => instruction.playerId === record.playerId
        && instruction.gameRound === record.gameRound && instruction.rule === definition.rule)) fail('罚分原始义务来源缺失', 409);
  }
  const current = bindings.some(binding => {
    const row = obligations[binding.key]; return ['open', 'completed'].includes(row.state)
      && row.digest === binding.digest && row.generation === binding.generation;
  });
  if (current) {
    const expected = bindExecutionPenalty(record, obligations, productionRuleSet().constraints);
    if (expected.obligationBindings.some(binding => !bindings.some(original => original.key === binding.key
      && original.digest === binding.digest && original.generation === binding.generation))) fail('罚分义务来源已变化，请明确复核旧代', 409);
  }
  return { record, previousReview, rule: definition, obligations };
}
/** @param {(room: DraftRoom, payload: any, ctx: any, checked: any) => import('../records/room-record-types.js').DraftRecordPatch} mutate */
function definition(type, authority, recordPaths, check, mutate, allowedPhases = phases) {
  return { type, authority, phases: allowedPhases, recordPaths,
/** @param {DraftRoom} room */
    validate(room, payload, ctx) { check(room, payload, ctx); },
/** @param {DraftRoom} room */
    write(room, payload, ctx) { return { patch: mutate(room, payload, ctx, check(room, payload, ctx)) }; } };
}
/** The old review confirmed a companion-computed cannot-upgrade assessment. The
 * new layer's only source for that decision is the judge's own tavern.affordability
 * rule fact; review keeps one fact with complete version history, never a cache. */
/** @param {DraftRoom} room */
function affordability(room, payload) {
  exact(payload, ['requestId', 'playerId', 'gameRound', 'acceptedCannotUpgrade', 'evidenceDigest', 'note']);
  if (typeof payload.acceptedCannotUpgrade !== 'boolean') fail('请选择裁判复核结论');
  const record = affordabilityCandidate(room, payload);
  return { record, note: note(payload.note), reviewedValue: { canUpgrade: false,
    exceptionAccepted: payload.acceptedCannotUpgrade, shortfall: record.value.shortfall ?? null } };
}
/** @param {DraftRoom} room */
export function affordabilityCandidate(room, payload) {
  const use = declarationUses(room).find(row => row.id === payload.requestId);
  if (!use || declarationReview(room, use)?.status !== 'approved' || use.withdrawal.active || use.kind === 'copy')
    fail('请选择当前有效的升本技能声明', 409);
  let animalKey; try { animalKey = animalForUse(room, use); } catch { fail('升本技能授予来源不明确', 409); }
  const definition = productionRuleSet().animals.find(row => row.key === animalKey);
  if (!definition?.registrations?.some(row => row.command === payload.type)) fail('当前技能不支持升本能力复核', 409);
  const gameRound = use.payload?.effectiveRound ?? Number(use.payload?.gameRound) + 1;
  if (!Number.isSafeInteger(gameRound) || payload.gameRound !== gameRound) fail('资源观察须对应声明生效回合', 409);
  if (!(room.roster.players ?? []).some(player => player.id === payload.playerId)) fail('请选择本局受影响的选手');
  if (payload.evidenceDigest !== undefined && (typeof payload.evidenceDigest !== 'string'
    || payload.evidenceDigest.length > 128)) fail('证据摘要无效');
  const scope = roomScope(room);
  const rows = (room.current.records.facts.entries ?? []).filter(row => row.kind === 'tavern.affordability'
    && row.status === 'accepted' && sameRuleFactScope(row.scope, scope)
    && row.key?.playerId === payload.playerId && row.key?.gameRound === payload.gameRound);
  if (rows.length !== 1) fail('没有当前回合的升本能力事实', 409);
  const record = rows[0];
  if (record.kind !== 'tavern.affordability' || record.value.canUpgrade !== false) fail('当前升本能力事实不是无法升本', 409);
  return record;
}
const commands = [
  definition('review_upgrade_affordability', ['judge'],
    ['current.records.facts.entries', 'current.records.receipts.ruleFactOperations', 'current.records.decisions.ruleHistory'], affordability,
    (room, payload, ctx, value) => {
      const work = cloneObservationRoom(room);
      const result = applyRuleFactAction(work, { type: 'revise_rule_fact', factId: value.record.id,
        version: value.record.version, key: clone(value.record.key), value: value.reviewedValue,
        note: value.note || '裁判复核升本条件', operationId: `upgrade-review-${ctx.id()}` },
      { isJudge: true, name: ctx.session?.name ?? ctx.actor.name }, fail, { now: () => ctx.at, id: ctx.id });
      const review = { id: ctx.id(), kind: 'upgrade_affordability_review', type: payload.type,
        requestId: payload.requestId, playerId: payload.playerId, gameRound: payload.gameRound,
        acceptedCannotUpgrade: payload.acceptedCannotUpgrade, factId: result.factId,
        fromVersion: value.record.version, note: value.note, at: ctx.at, actor: actor(ctx),
        scope: clone(ctx.scope) };
      work.current.records.decisions.ruleHistory = [...(work.current.records.decisions.ruleHistory ?? []), review];
      return /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.facts.entries': work.current.records.facts.entries ?? [],
        'current.records.receipts.ruleFactOperations': work.current.records.receipts.ruleFactOperations ?? [],
        'current.records.decisions.ruleHistory': work.current.records.decisions.ruleHistory }
);
    }),
  definition('review_early_game_end', ['judge'], ['current.records.decisions.earlyEndDecision',
     'current.records.decisions.earlyEndHistory', 'current.records.decisions.earlyEndGeneration'], early,
    (room, payload, ctx, value) => {
      /** @type {import('../records/decision-record-types.js').EarlyEndDecision} */
      const saved = { id: ctx.id(), authority: 'human', scope: clone(ctx.scope), gameRound: value.candidate.gameRound,
        evidenceDigest: value.candidate.evidenceDigest, decision: payload.decision, note: value.note,
        reviewedAt: ctx.at, reviewedBy: actor(ctx) };
      return /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.decisions.earlyEndDecision': saved,
         'current.records.decisions.earlyEndHistory': [...(room.current.records.decisions.earlyEndHistory ?? []), clone(saved)],
        'current.records.decisions.earlyEndGeneration': (room.current.records.decisions.earlyEndGeneration ?? 0) + (payload.decision === 'withdraw' ? 1 : 0) }
);
    }),
  definition('review_execution_penalty', ['judge'], ['current.records.decisions.executionPenaltyReviews'], penalty,
    (room, payload, ctx, value) => {
      const review = { id: ctx.id(), at: ctx.at, actorRole: 'judge', actorId: ctx.actor.id,
        active: payload.active, note: value.note, scope: clone(ctx.scope) };
      const next = reviewExecutionPenalty(value.record, value.obligations, review, value.previousReview);
      const records = clone(room.current.records.decisions.executionPenaltyReviews);
      const previous = records.findIndex(row => row.id === value.record.id);
      const saved = { ...clone(next), version: (value.previousReview?.version ?? value.record.version ?? 0) + 1, reviewedAt: ctx.at };
      if (previous < 0) records.push(saved); else records[previous] = saved;
      return /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.decisions.executionPenaltyReviews': records }
);
    }),
];
for (const type of SETTLEMENT_FACT_ACTIONS) commands.push({ type,
  authority: type === 'review_settlement_fact' ? ['judge'] : type === 'submit_settlement_fact' ? ['player'] : ['player', 'judge'],
  phases: ['postgame', 'settlement'], recordPaths: ['current.records.facts.settlementClaims', 'current.records.decisions.reportReviews',
     'current.records.receipts.settlementFactOperations'],
/** @param {DraftRoom} room */
  validate(room, payload, ctx) { settlement(room, payload, { ...ctx, id: () => 'validate-settlement-fact' }); },
/** @param {DraftRoom} room */
  write(room, payload, ctx) { return settlement(room, payload, ctx); } });
/** @param {DraftRoom} room */
function settlement(room, payload, ctx) {
  const work = cloneObservationRoom(room), context = { isJudge: ctx.actor.role === 'judge', name: ctx.session?.name ?? ctx.actor.name, playerId: ctx.actor.playerId ?? null };
  const existing = work.current.records.facts.settlementClaims.find(row => row.id === payload.factId);
  if (existing?.scope && !sameScope(existing.scope, ctx.scope)) fail('结算补充事实范围已变化', 409);
  const result = applySettlementFactAction(work, payload, context, fail, { now: () => ctx.at, id: ctx.id });
  if (result.changed) {
    const saved = /** @type {import('../records/fact-record-types.js').SettlementClaim} */
      (work.current.records.facts.settlementClaims.find(row => row.id === result.factId));
    saved.scope = clone(ctx.scope);
  }
  return { patch: /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.facts.settlementClaims': work.current.records.facts.settlementClaims,
    'current.records.decisions.reportReviews': work.current.records.decisions.reportReviews,
    'current.records.receipts.settlementFactOperations': work.current.records.receipts.settlementFactOperations ?? [] }
) };
}
export function animalDecisionCommand(registration, authority) {
  return definition(registration.command, authority, ['current.records.decisions.declarationReviews', 'current.records.decisions.ruleHistory'],
    (room, payload, ctx) => animalDecision(room, payload, ctx, registration.command),
    (room, payload, ctx, value) => {
      const saved = { id: ctx.id(), kind: value.auditKind, type: payload.type, instanceId: value.grant.instanceId,
        scope: clone(ctx.scope), ...value.decision,
        at: ctx.at, actor: actor(ctx), note: value.note };
      const reviews = clone(room.current.records.decisions.declarationReviews);
      if (value.review) {
        const use = /** @type {import('../records/decision-record-types.js').DeclarationReview} */
          (reviews.find(use => use.id === value.review.id));
        use.payload = { ...use.payload, ...clone(value.decision) };
        const audit = { id: saved.id, kind: saved.kind, payload: clone(use.payload),
          createdAt: ctx.at, scope: clone(ctx.scope), actor: actor(ctx), note: value.note };
        use.judgeUpdates = [...(use.judgeUpdates ?? []), audit];
        Object.assign(use, recordAnimalReviewProof(use, audit, value.definition));
      }
      return /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.decisions.declarationReviews': reviews,
         'current.records.decisions.ruleHistory': [...(room.current.records.decisions.ruleHistory ?? []), saved] }
);
    }, registration.phases);
}
export const POSTGAME_DECISION_COMMANDS = commands;
