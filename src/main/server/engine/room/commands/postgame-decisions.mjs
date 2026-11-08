/** Human postgame decisions and supplemental claims. These commands never
 * calculate scores, infer a receipt or approve a rule from a cached verdict. */
import { reject as fail } from '#server/engine/room/authority.mjs';
import { SETTLEMENT_FACT_ACTIONS, applySettlementFactAction } from '#server/engine/settlement-facts.mjs';
import { applyRuleFactAction } from '#server/engine/rule-fact-actions.mjs';
import { roomScope, sameScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { sameRuleFactScope } from '#server/engine/rules/adapters/manual-facts.mjs';
import { animalForUse, deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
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
function early(room, payload, ctx) {
  exact(payload, ['decision', 'gameRound', 'evidenceDigest', 'confirmedComplete', 'note']);
  if (!['confirm', 'withdraw'].includes(payload.decision)) fail('请选择确认或撤回提前终局');
  const candidate = room.current.earlyGameEndConfirmation;
  if (!candidate || candidate.evidenceDigest !== payload.evidenceDigest || candidate.gameRound !== payload.gameRound
    || candidate.scope && !sameScope(candidate.scope, ctx.scope)) fail('本局终点或事实已变化，请刷新后核对', 409);
  if (payload.decision === 'confirm' && payload.confirmedComplete !== true) fail('请明确确认完整八人终局及淘汰时点');
  return { candidate, note: note(payload.note) };
}
function panda(room, payload, ctx) {
  exact(payload, ['requestId', 'playerId', 'instanceId', 'payload', 'note']);
  let use = null, animalKey;
  if (payload.requestId != null) {
    use = room.current.skills?.find(use => use.id === payload.requestId);
    if (!use || use.status !== 'approved' || use.withdrawn || use.withdrawnAt || use.withdrawnWithRequestId
      || (use.kind ?? use.payload?.mode) === 'copy') fail('请选择当前有效熊猫来源', 409);
    try { animalKey = animalForUse(room, use); } catch { fail('熊猫授予来源不明确', 409); }
    if (animalKey !== 'panda') fail('当前技能不是熊猫团宠', 409);
  }
  const grants = deriveGrants(room).filter(grant => grant.animalKey === 'panda' && grant.state === 'active'
    && (payload.instanceId == null || grant.instanceId === payload.instanceId)
    && (payload.playerId == null || grant.subject === payload.playerId)
    && (!use || grant.owner === (use.actorType === 'god' ? use.ownerId : use.playerId)
      && (grant.origin === 'symbiosis') === (use.actorType === 'god')));
  if (grants.length !== 1) fail('请明确选择唯一实际熊猫能力来源', 409);
  const grant = grants[0], data = payload.payload;
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length
    || Object.keys(data).some(key => !['overrides', 'simultaneousPlayerIds'].includes(key))) fail('团宠仅接受同时淘汰名单及人工修正');
  const previous = (room.current.manualRuleHistory ?? []).findLast(row => row.kind === 'panda_adjudication'
    && row.instanceId === grant.instanceId && sameScope(row.scope, ctx.scope));
  const overrides = clone(data.overrides ?? previous?.overrides ?? use?.payload?.overrides ?? []);
  const simultaneousPlayerIds = clone(data.simultaneousPlayerIds ?? previous?.simultaneousPlayerIds ?? use?.payload?.simultaneousPlayerIds ?? []);
  const player = id => room.players.some(player => player.id === id), params = RULE_SET.animals.find(row => row.key === 'panda').params;
  if (data.overrides === null || data.simultaneousPlayerIds === null || !Array.isArray(overrides) || overrides.length > 8
    || !Array.isArray(simultaneousPlayerIds) || simultaneousPlayerIds.length > 8
    || new Set(simultaneousPlayerIds).size !== simultaneousPlayerIds.length || simultaneousPlayerIds.some(id => !player(id))
    || new Set(overrides.map(row => row?.playerId)).size !== overrides.length) fail('团宠裁定选手无效或重复');
  for (const row of overrides) {
    if (!row || Object.keys(row).some(key => !['playerId', 'delta', 'reason'].includes(key)) || !player(row.playerId)
      || row.playerId === grant.subject || ![params.penalty, 0, params.reward].includes(row.delta)) fail('团宠不能覆盖自身，修正仅允许−1、0、+1');
    row.reason = note(row.reason ?? '裁判确认淘汰时点', false, 300);
  }
  return { use, grant, overrides, simultaneousPlayerIds, note: note(payload.note) };
}
function penalty(room, payload, ctx) {
  exact(payload, ['penaltyId', 'active', 'note', 'version']);
  const record = room.current.formalExecutionPenalties?.find(row => row.id === payload.penaltyId)
    ?? room.current.ruleProjection?.executionPenalties?.find(row => row.id === payload.penaltyId && row.source === 'rules');
  if (!record || !sameScope(record.scope, ctx.scope) || !record.obligationBindings?.length) fail('罚分来源或范围已变化，不能补造义务绑定', 409);
  if (payload.version !== undefined && payload.version !== (record.version ?? 1)) fail('罚分决定已变化，请刷新后复核', 409);
  if (typeof payload.active !== 'boolean') fail('请明确保留或撤回罚分');
  const definition = RULE_SET.constraints.find(row => row.penalty.requirement === record.requirement && row.penalty.delta === record.delta);
  if (!definition) fail('罚分种类不受当前规则支持');
  // Current bindings must identify the original source exactly. A retired source
  // can be reviewed explicitly; the kernel binds that review to its full state.
  const obligations = ctx.obligations ?? {};
  for (const binding of record.obligationBindings) {
    const row = obligations[binding.key];
    if (!row || row.kind !== 'confirmExecution' || row.useId !== binding.source?.useId
      || row.instanceId !== binding.source?.instanceId || row.content.originalRecipient !== binding.source?.originalRecipient
      || !record.sourceRequestIds?.includes(row.useId) || !row.content.instructions?.some(instruction => instruction.playerId === record.playerId
        && instruction.gameRound === record.gameRound && instruction.rule === definition.rule)) fail('罚分原始义务来源缺失', 409);
  }
  const current = record.obligationBindings.some(binding => {
    const row = obligations[binding.key]; return ['open', 'completed'].includes(row.state)
      && row.digest === binding.digest && row.generation === binding.generation;
  });
  if (current) {
    const expected = bindExecutionPenalty(record, obligations, RULE_SET.constraints);
    if (expected.obligationBindings.some(binding => !record.obligationBindings.some(original => original.key === binding.key
      && original.digest === binding.digest && original.generation === binding.generation))) fail('罚分义务来源已变化，请明确复核旧代', 409);
  }
  return { record, note: note(payload.note, true), obligations };
}
function definition(type, authority, recordPaths, check, mutate, allowedPhases = phases) {
  return { type, authority, phases: allowedPhases, recordPaths,
    validate(room, payload, ctx) { check(room, payload, ctx); },
    write(room, payload, ctx) { return { patch: mutate(room, payload, ctx, check(room, payload, ctx)) }; } };
}
/** The old review confirmed a companion-computed cannot-upgrade assessment. The
 * new layer's only source for that decision is the judge's own tavern.affordability
 * rule fact; review keeps one fact with complete version history, never a cache. */
function affordability(room, payload) {
  exact(payload, ['requestId', 'playerId', 'gameRound', 'acceptedCannotUpgrade', 'evidenceDigest', 'note']);
  if (typeof payload.acceptedCannotUpgrade !== 'boolean') fail('请选择裁判复核结论');
  const use = room.current.skills?.find(row => row.id === payload.requestId);
  if (!use || use.status !== 'approved' || use.withdrawn || use.withdrawnAt || use.withdrawnWithRequestId
    || (use.kind ?? use.payload?.mode) === 'copy') fail('请选择当前有效的小猫或兔子声明', 409);
  let animalKey; try { animalKey = animalForUse(room, use); } catch { fail('升本技能授予来源不明确', 409); }
  if (!['cat', 'rabbit'].includes(animalKey)) fail('当前技能不是小猫或兔子', 409);
  const gameRound = use.payload?.effectiveRound ?? Number(use.payload?.gameRound) + 1;
  if (!Number.isSafeInteger(gameRound) || payload.gameRound !== gameRound) fail('资源观察须对应声明生效回合', 409);
  if (!(room.players ?? []).some(player => player.id === payload.playerId)) fail('请选择本局受影响的选手');
  if (payload.evidenceDigest !== undefined && (typeof payload.evidenceDigest !== 'string'
    || payload.evidenceDigest.length > 128)) fail('证据摘要无效');
  const scope = roomScope(room);
  const rows = (room.current.ruleFacts ?? []).filter(row => row.kind === 'tavern.affordability'
    && row.status === 'accepted' && sameRuleFactScope(row.scope, scope)
    && row.key?.playerId === payload.playerId && row.key?.gameRound === payload.gameRound);
  if (rows.length !== 1) fail('没有当前回合的升本能力事实', 409);
  const record = rows[0];
  if (record.value?.canUpgrade !== false) fail('当前升本能力事实不是无法升本', 409);
  return { record, note: note(payload.note), reviewedValue: { canUpgrade: false,
    exceptionAccepted: payload.acceptedCannotUpgrade, shortfall: record.value.shortfall ?? null } };
}
const commands = [
  definition('review_formal_upgrade_affordability', ['judge'],
    ['current.ruleFacts', 'current.ruleFactOperations', 'current.manualRuleHistory'], affordability,
    (room, payload, ctx, value) => {
      const work = clone(room);
      const result = applyRuleFactAction(work, { type: 'revise_rule_fact', factId: value.record.id,
        version: value.record.version, key: clone(value.record.key), value: value.reviewedValue,
        note: value.note || '裁判复核升本条件', operationId: `upgrade-review-${ctx.id()}` },
      { isJudge: true, name: ctx.session?.name ?? ctx.actor.name }, fail, { now: () => ctx.at, id: ctx.id });
      const review = { id: ctx.id(), kind: 'upgrade_affordability_review', type: payload.type,
        requestId: payload.requestId, playerId: payload.playerId, gameRound: payload.gameRound,
        acceptedCannotUpgrade: payload.acceptedCannotUpgrade, factId: result.factId,
        fromVersion: value.record.version, note: value.note, at: ctx.at, actor: actor(ctx),
        scope: clone(ctx.scope) };
      work.current.manualRuleHistory = [...(work.current.manualRuleHistory ?? []), review];
      return { 'current.ruleFacts': work.current.ruleFacts ?? [],
        'current.ruleFactOperations': work.current.ruleFactOperations ?? [],
        'current.manualRuleHistory': work.current.manualRuleHistory };
    }),
  definition('review_early_game_end', ['judge'], ['current.manualEarlyGameEnd', 'current.manualEarlyGameEndHistory', 'current.manualEarlyGameEndGeneration'], early,
    (room, payload, ctx, value) => {
      const saved = { id: ctx.id(), authority: 'human', scope: clone(ctx.scope), gameRound: value.candidate.gameRound,
        evidenceDigest: value.candidate.evidenceDigest, decision: payload.decision, note: value.note,
        reviewedAt: ctx.at, reviewedBy: actor(ctx) };
      return { 'current.manualEarlyGameEnd': saved, 'current.manualEarlyGameEndHistory': [...(room.current.manualEarlyGameEndHistory ?? []), clone(saved)],
        'current.manualEarlyGameEndGeneration': (room.current.manualEarlyGameEndGeneration ?? 0) + (payload.decision === 'withdraw' ? 1 : 0) };
    }),
  definition('adjudicate_panda', ['judge'], ['current.skills', 'current.manualRuleHistory'], panda,
    (room, payload, ctx, value) => {
      const saved = { id: ctx.id(), kind: 'panda_adjudication', type: payload.type, instanceId: value.grant.instanceId,
        scope: clone(ctx.scope), overrides: value.overrides, simultaneousPlayerIds: value.simultaneousPlayerIds,
        at: ctx.at, actor: actor(ctx), note: value.note };
      const skills = clone(room.current.skills ?? []);
      if (value.use) {
        const use = skills.find(use => use.id === value.use.id);
        use.payload = { ...use.payload, overrides: clone(value.overrides), simultaneousPlayerIds: clone(value.simultaneousPlayerIds) };
        use.judgeUpdates = [...(use.judgeUpdates ?? []), { id: saved.id, kind: saved.kind, payload: clone(use.payload),
          createdAt: ctx.at, scope: clone(ctx.scope), actor: actor(ctx), note: value.note }];
      }
      return { 'current.skills': skills, 'current.manualRuleHistory': [...(room.current.manualRuleHistory ?? []), saved] };
    }),
  definition('review_formal_execution_penalty', ['judge'], ['current.formalExecutionPenalties'], penalty,
    (room, payload, ctx, value) => {
      const review = { id: ctx.id(), at: ctx.at, actorRole: 'judge', actorId: ctx.actor.id,
        active: payload.active, note: value.note, scope: clone(ctx.scope) };
      const next = reviewExecutionPenalty(value.record, value.obligations, review);
      const records = clone(room.current.formalExecutionPenalties ?? []);
      const previous = records.findIndex(row => row.id === value.record.id);
      const saved = { ...clone(next), version: (value.record.version ?? 0) + 1, reviewedAt: ctx.at };
      if (previous < 0) records.push(saved); else records[previous] = saved;
      return { 'current.formalExecutionPenalties': records };
    }),
];
for (const type of SETTLEMENT_FACT_ACTIONS) commands.push({ type,
  authority: type === 'review_settlement_fact' ? ['judge'] : type === 'submit_settlement_fact' ? ['player'] : ['player', 'judge'],
  phases: ['postgame', 'settlement'], recordPaths: ['current.settlementFacts', 'current.settlementFactOperations'],
  validate(room, payload, ctx) { settlement(room, payload, { ...ctx, id: () => 'validate-settlement-fact' }); },
  write(room, payload, ctx) { return settlement(room, payload, ctx); } });
function settlement(room, payload, ctx) {
  const work = clone(room), context = { isJudge: ctx.actor.role === 'judge', name: ctx.session?.name ?? ctx.actor.name, playerId: ctx.actor.playerId ?? null };
  const existing = work.current.settlementFacts?.find(row => row.id === payload.factId);
  if (existing?.scope && !sameScope(existing.scope, ctx.scope)) fail('结算补充事实范围已变化', 409);
  const result = applySettlementFactAction(work, payload, context, fail, { now: () => ctx.at, id: ctx.id });
  if (result.changed) work.current.settlementFacts.find(row => row.id === result.factId).scope = clone(ctx.scope);
  return { patch: { 'current.settlementFacts': work.current.settlementFacts ?? [],
    'current.settlementFactOperations': work.current.settlementFactOperations ?? [] } };
}
export const POSTGAME_DECISION_COMMANDS = commands;
