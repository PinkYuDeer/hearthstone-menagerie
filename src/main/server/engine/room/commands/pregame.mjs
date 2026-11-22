import { declarationPreparationContent } from '#server/engine/rules/shared/receipt-records.mjs';
/** @typedef {import('../records/room-record-types.js').DraftRecordPatch} DraftRecordPatch */
/** @typedef {import('../records/declaration-record-types.js').DeclarationRoom} DeclarationRoom
 * @typedef {import('../records/declaration-record-types.js').DeclarationUse} DeclarationUse */
/** Automatic declarations are record transactions, not notification/execution
 * receipts. Animal legality lives only in kernel/declarations.mjs. */
import { isDeepStrictEqual } from 'node:util';
import { reject as fail } from '#server/engine/room/authority.mjs';
import { animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { declarationEligibility, validateDeclaration } from '#server/engine/rules/kernel/declarations.mjs';
import { approvedCopy, animalForUse } from '#server/engine/rules/kernel/grants.mjs';
import { lastLifecycle, PhaseBlocked, gateMessages } from './phase-gates.mjs';
import { canAdvance } from '#server/engine/rules/kernel/lifecycle.mjs';
import { resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import { readGameClock } from '#server/engine/rules/facts/game-clock.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { recordAnimalReviewProof } from '#server/engine/room/records/animal-review-proofs.mjs';

const clone = structuredClone;
const phases = ['pregame', 'playing', 'postgame'];
const active = (room, use) => ['approved', 'pending'].includes(declarationReview(room, use)?.status ?? '') && !use.withdrawal.active;
const kindOf = use => use.kind;
/** @param {DeclarationRoom} room */
function requirePhase(room, allowed = phases) {
  if (!allowed.includes(room.meta?.phase)) fail(`当前阶段不能执行此操作（${room.meta?.phase}）`, 409);
}
function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label}必须是对象`);
  return value;
}
function exactFields(payload, fields) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...fields].includes(key))) fail('技能命令包含无效字段');
}
/** @param {DeclarationRoom} room */
function player(room, ctx) {
  const own = room.roster.players.find(item => item.id === ctx.actor.id && (item.membership ?? 'active') === 'active');
  if (ctx.actor.role !== 'player' || !own) fail('请先以选手身份加入本房间', 403);
  return own;
}
function server(ctx, kind = 'declaration') { return ctx.actor.role === 'companion' && ctx.actor.capability === kind; }
/** @param {DeclarationRoom} room */
function godOwner(room, ctx) {
  if (server(ctx)) return;
  if (ctx.actor.role !== 'judge' || (ctx.session?.name ?? ctx.actor.name) !== room.roster?.god?.name)
    fail('只有当前上帝本人可以提交自己的共生声明', 403);
}
/** @param {DeclarationRoom} room */
function source(room, payload, ctx, god) {
  if (god) {
    godOwner(room, ctx);
    if (room.current.god?.boundPlayerId == null && !(room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame'))
      fail('请先确认本局共生对象', 409);
    return { actorType: 'god', ownerId: room.roster?.god?.id, playerId: room.current.god?.boundPlayerId ?? null,
      animalKey: room.current.records.draft.godAnimalKey, kind: payload.kind ?? payload.payload?.mode, payload: clone(payload.payload ?? {}) };
  }
  const own = player(room, ctx);
  return { playerId: own.id, actorType: 'player', ownerId: own.id, animalKey: room.current.records.draft.picks[own.id],
    kind: payload.kind ?? payload.payload?.mode, payload: clone(payload.payload ?? {}) };
}
const ruleSetFor = ctx => ctx.ruleSet;
/** @param {DeclarationRoom} room */
function declarationContext(room, options = {}) {
  return { clock: readGameClock(room), suppression: room.current.ruleProjection?.suppression, ...options };
}
/** @param {DeclarationRoom} room */
function checked(room, envelope, ctx, options = {}) {
  return validateDeclaration(ruleSetFor(ctx), room, envelope, declarationContext(room, options));
}
const randomFor = (value, ctx) => value.kind === 'copy' ? null
  : ruleSetFor(ctx).animals.find(animal => animal.key === value.animalKey)?.random;
/** @param {DeclarationRoom} room */
function randomHistory(room, ownerId, animalKey, ctx) {
  return declarationUses(room).some(use => {
    if (kindOf(use) === 'copy' || (use.actorType === 'god' ? use.ownerId : use.playerId) !== ownerId) return false;
    try { return animalForUse(room, use, ruleSetFor(ctx)) === animalKey; } catch { return false; }
  });
}
/** @param {DeclarationRoom} room */
function requireUnusedRoll(room, value, ctx) {
  if (randomHistory(room, value.ownerId, value.animalKey, ctx)) fail('本局该技能所有者已经生成锁骰，不能重新掷骰', 409);
}
/** @param {DeclarationRoom} room */
function validateRandomRequest(room, payload, value, ctx) {
  if (!randomFor(value, ctx)) return;
  if (typeof payload.operationId !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(payload.operationId)) {
    fail('随机技能发动须提供有效操作编号');
  }
  requireUnusedRoll(room, value, ctx);
  if (room.current.records.declarations.diceRolls.some(row => row.id === payload.operationId)) fail('该操作编号已存在锁骰，不能关联其他声明', 409);
}
/** @param {DeclarationRoom} room */
function requireRandomLock(room, use, value, ctx) {
  const random = randomFor(value, ctx);
  if (!random) return;
  const rolls = room.current.records.declarations.diceRolls.filter(row => row.useId === use.id);
  const dice = rolls.length === 1 ? rolls[0].dice : null;
  if (!Array.isArray(dice) || dice.length !== random.dice
    || dice.some(die => !Number.isSafeInteger(die) || die < random.minimum || die > random.maximum)) {
    fail('随机声明缺少合法服务器锁骰，不能重验时补掷', 409);
  }
}
/** Read-side projection of the same submission guards, before there are any user-entered fields. No random roll or operation ID.
 * @param {DeclarationRoom} room
 * @param {DeclarationUse | null} [use] */
export function declarationFormPolicy(room, actor, ruleSet, kind, use = null) {
  const ctx = { actor, ruleSet };
  const envelope = use ?? source(room, { kind }, ctx, actor.role === 'judge');
  const { id } = declarationEligibility(ruleSet, room, envelope, declarationContext(room, { excludeUseId: use?.id }));
  if (use) requireRandomLock(room, use, id, ctx);
  else if (randomFor(id, ctx)) requireUnusedRoll(room, id, ctx);
  return id;
}
/** @returns {value is import('../records/declaration-record-types.js').Die} */
function isDie(value) { return Number.isSafeInteger(value) && value >= 1 && value <= 6; }
/** @returns {[import('../records/declaration-record-types.js').Die, import('../records/declaration-record-types.js').Die]} */
function lockedDice(ctx, random) {
  const result = [], range = random.maximum - random.minimum + 1;
  for (let index = 0; index < random.dice; index++) {
    const value = ctx.randomInt(range);
    if (!Number.isSafeInteger(value) || value < 0 || value >= range) fail('服务器骰子随机数返回无效结果', 500);
    result.push(value + random.minimum);
  }
  const [first, second] = result;
  if (result.length !== 2 || !isDie(first) || !isDie(second)) fail('服务器锁骰定义无效', 500);
  return [first, second];
}
function systemAudit(ctx, kind, fields = {}) {
  return { id: ctx.id(), kind, createdAt: ctx.at, source: 'server', recordedBy: { role: 'system', id: 'declaration-validator' }, ...fields };
}
function mutationAudit(ctx, kind, fields = {}) {
  return { id: ctx.id(), kind, createdAt: ctx.at,
    source: server(ctx) ? 'server' : 'human', recordedBy: server(ctx)
      ? { role: 'system', id: 'declaration-validator' } : { role: ctx.session.role, name: ctx.session.name, playerId: ctx.actor.playerId ?? null }, ...fields };
}
/** @param {DeclarationRoom} room */
function requireMutableSuppressionSource(room, use) {
  const unresolved = room.current.ruleProjection?.suppression?.interruptions?.some(row => (row.sourceUseId === use.id
    || row.useId === use.id) && !declarationReview(room, row.useId)?.interruption);
  if (unresolved) fail('请先确认该声明已经造成的真实中断，再更改抑制来源', 409);
}
/** @param {DeclarationRoom} room */
function requireUninterrupted(room, use) {
  if (declarationReview(room, use)?.interruption || room.current.ruleProjection?.suppression?.interruptions?.some(row => row.useId === use.id)) {
    fail('已中断声明不能更正或重新接受', 409);
  }
}
/** @param {DeclarationRoom} room */
function acceptedRecord(room, envelope, validated, ctx) {
  const rules = ruleSetFor(ctx), ability = resolveSelectedAbility(room, envelope, rules);
  const copy = ability != null && isGrantProvider(ability, rules) && validated.kind !== 'copy'
    ? approvedCopy(room, envelope, null, rules) : null;
  const clock = readGameClock(room);
  /** @type {DeclarationUse} */
  const use = { id: ctx.id(), playerId: validated.subjectId, ownerId: validated.ownerId,
    ...(validated.declarationPhase === 'during' && clock.state === 'known' ? { submittedGameRound: clock.value.gameRound } : {}),
    actorType: envelope.actorType ?? 'player', animalKey: validated.selectedAnimalKey, kind: validated.kind,
    payload: clone(validated.payload), submittedAt: ctx.at, submittedPhase: validated.declarationPhase,
    beforeBinding: validated.declaredBeforeBinding, revision: 0, withdrawal: { active: false },
    origin: server(ctx) ? 'server' : 'human', ...(copy ? { sourceUseId: copy.id } : {}) };
  /** @type {import('../records/decision-record-types.js').DeclarationReview} */
  const review = { id: use.id, status: 'approved', reviewAuthority: 'system',
    resolvedAt: ctx.at, approvedAt: ctx.at, evidenceRevision: 0,
    judgeUpdates: [systemAudit(ctx, 'automatic_acceptance')] };
  return { use, review };
}
/** @param {DeclarationUse[]} uses */
function findDeclaration(uses, requestId) {
  const found = uses.find(use => use.id === requestId);
  if (!found) fail('技能声明不存在', 404);
  return found;
}
/** @param {DeclarationRoom} room */
function findUse(room, requestId) { return findDeclaration(declarationUses(room), requestId); }
/** @param {DeclarationRoom} room */
function owns(room, use, ctx, allowJudge = false) {
  if (server(ctx)) return;
  if (allowJudge && ctx.actor.role === 'judge' && use.actorType !== 'god') return;
  if (use.actorType === 'god') { godOwner(room, ctx); if (use.ownerId !== room.roster?.god?.id) fail('共生声明所有者已变化', 403); }
  else if (player(room, ctx).id !== use.playerId) fail('只能更改自己的技能声明', 403);
}
/** Shared by mutation validators and their offered forms. actor is already authenticated for this room.
 * @param {DeclarationRoom} room
 * @param {unknown} [approved] */
export function requireDeclarationChange(room, use, ctx, type, approved = undefined) {
  if (type === 'withdraw_skill') requirePhase(room, ['pregame']);
  owns(room, use, ctx, type !== 'withdraw_skill');
  if (type === 'resolve_skill' && typeof approved !== 'boolean') fail('请明确接受或撤销声明');
  if (!active(room, use)) {
    if (type === 'withdraw_skill') fail('该声明已经撤回或失效', 409);
    fail(type === 'revise_skill' ? '已撤回声明不能更正' : '已撤回声明不能重新处理', 409);
  }
  if (type === 'revise_skill' || approved) requireUninterrupted(room, use);
  requireMutableSuppressionSource(room, use);
}
function withdraw(use, review, ctx, reason, sourceUseId = null) {
  const previousState = { payload: { ...clone(use.payload), ...clone(review.payload ?? {}) }, status: review.status,
    approvedAt: review.approvedAt ?? null, evidenceRevision: review.evidenceRevision ?? 0 };
  const actor = server(ctx) ? { role: 'system', id: 'declaration-validator' }
    : { role: ctx.session.role, name: ctx.session.name, playerId: ctx.actor.playerId ?? null };
  review.judgeUpdates ??= [];
  review.judgeUpdates.push({ id: ctx.id(), kind: 'withdrawal', previousStatus: review.status, previousState,
    withdrawnBy: clone(actor), reason, createdAt: ctx.at });
  Object.assign(review, { status: 'rejected', resolvedAt: ctx.at });
  use.withdrawal = { active: true, at: ctx.at, actor, reason, ...(sourceUseId ? { causeUseId: sourceUseId } : {}) };
}
function withdrawDependents(uses, reviews, copy, ctx, reason) {
  for (const dependent of uses) {
    const review = reviews.find(row => row.id === dependent.id);
    if (review && ['approved', 'pending'].includes(review.status) && !dependent.withdrawal.active
      && kindOf(dependent) !== 'copy' && dependent.sourceUseId === copy.id)
      withdraw(dependent, review, ctx, reason, copy.id);
  }
}
/** @param {DeclarationRoom} room */
export function missingDeclarations(room, obligations = room.current.obligations ?? {}) {
  return Object.values(obligations).flatMap(row => {
    const content = declarationPreparationContent(row.content);
    return ['open', 'completed'].includes(row.state) && row.state !== 'completed'
      && row.kind === 'review' && content?.enforced && row.blocks.includes('pregame->playing')
      && !content.uses.some(use => use.status === 'pending') ? [{ ...row, content }] : [];
  });
}
/** @param {DeclarationRoom} room */
function startGate(room, derivation, payload) {
  requirePhase(room, ['pregame']);
  const ids = room.roster.players.map(person => person.id);
  if (ids.length !== 8 || new Set(ids).size !== 8 || ids.some(id => room.current.records.draft.picks[id] == null)) fail('请先完成八位选手的本局选择', 409);
  // Only the confirmation workflow consumes an exact waiver list; other rooms
  // ignore the field exactly like the lifecycle gate's waiveDeclarations.
  if (payload.skipPregamePlayerIds !== undefined) {
    const expected = [...new Set(missingDeclarations(room, derivation.obligationState).map(row => row.content.ownerId))];
    const supplied = payload.skipPregamePlayerIds;
    if (!Array.isArray(supplied) || new Set(supplied).size !== supplied.length || supplied.length !== expected.length
      || supplied.some(id => !expected.includes(id))) fail('未发动名单已变化，请重新确认', 409);
  }
  const gate = canAdvance(room, derivation, 'pregame', 'playing', payload);
  if (!gate.ok) throw new PhaseBlocked(gateMessages(gate, '当前仍有未完成的赛前义务'));
}
/** @param {import('../records/room-record-types.js').DraftCommandCallback} validate
 * @param {import('../records/room-record-types.js').DraftCommandCallback<import('../records/room-record-types.js').DraftCommandResult, import('../records/room-record-types.js').RoomCommandInput & {skipPregamePlayerIds?: string[], payload?: import('../records/declaration-record-types.js').DeclarationPayload}>} write
 * @param {import('../records/room-record-types.js').DraftCommandCallback<unknown, import('../records/room-record-types.js').RoomCommandInput, import('../records/room-record-types.js').RoomCommandContext & {derivation: import('../records/rule-projection-types.js').RuleProjection['lifecycle'] & {obligationState: import('../records/receipt-record-types.js').RAMProjectedObligations}}>} [advance] */
function command(type, authority, validate, write, advance, allowedPhases = phases) {
  return { type, authority, phases: allowedPhases, recordPaths: ['current.records.receipts.declarationReceipts', 'current.records.decisions.declarationReviews',
     'current.records.decisions.declarationWaivers', 'current.records.declarations.uses', 'current.records.declarations.diceRolls'],
    validate, write, ...(advance ? { advance } : {}) };
}
const request = god => command(god ? 'request_god_skill' : 'request_skill', god ? ['judge', 'capability:declaration'] : ['player'],
  (room, payload, ctx) => {
    exactFields(payload, ['payload', 'kind']); requirePhase(room);
    validateRandomRequest(room, payload, checked(room, source(room, payload, ctx, god), ctx), ctx);
  }, (room, payload, ctx) => {
    const envelope = source(room, payload, ctx, god), validated = checked(room, envelope, ctx);
    const { use, review } = acceptedRecord(room, envelope, validated, ctx);
    /** @type {import('../records/room-record-types.js').DraftRecordPatch} */
    const patch = /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.declarations.uses': [...declarationUses(room), use],
      'current.records.decisions.declarationReviews': [...(room.current.records.decisions.declarationReviews ?? []), review] }
);
    if (payload.operationId) patch['current.records.receipts.declarationReceipts'] = [...room.current.records.receipts.declarationReceipts, { id: use.id, operationId: payload.operationId }];
    const random = randomFor(validated, ctx);
    if (random) {
      validateRandomRequest(room, payload, validated, ctx);
      /** @type {import('../records/declaration-record-types.js').DiceRoll} */
      const roll = { useId: use.id, id: payload.operationId, dice: lockedDice(ctx, random),
        rolledAt: ctx.at, source: 'server', authority: 'server' };
      patch['current.records.declarations.diceRolls'] = [...room.current.records.declarations.diceRolls, roll];
    }
    return { patch };
  });

export const PREGAME_COMMANDS = [request(false), request(true),
  command('withdraw_skill', ['player', 'judge', 'capability:declaration'], (room, payload, ctx) => {
    exactFields(payload, ['requestId']);
    requireDeclarationChange(room, findUse(room, payload.requestId), ctx, 'withdraw_skill');
  }, (room, payload, ctx) => {
    const uses = clone(declarationUses(room)), skills = clone(room.current.records.decisions.declarationReviews),
       use = findDeclaration(uses, payload.requestId);
    const review = /** @type {import('../records/decision-record-types.js').DeclarationReview} */
      (skills.find(row => row.id === use.id));
    if (kindOf(use) === 'copy') withdrawDependents(uses, skills, use, ctx, 'copy_withdrawn');
    withdraw(use, review, ctx, 'self');
    return { patch: /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.declarations.uses': uses, 'current.records.decisions.declarationReviews': skills }
) };
  }),
  command('revise_skill', ['player', 'judge', 'capability:declaration'], (room, payload, ctx) => {
    exactFields(payload, ['requestId', 'payload', 'version']); requirePhase(room);
    const use = findUse(room, payload.requestId);
    requireDeclarationChange(room, use, ctx, 'revise_skill');
    if (!Number.isSafeInteger(payload.version) || payload.version !== (use.revision ?? 0)) fail('声明已更新，请刷新后重试', 409);
    requireRandomLock(room, use, checked(room, { ...use, payload: clone(object(payload.payload, '技能更正载荷')) }, ctx,
      { excludeUseId: use.id }), ctx);
  }, (room, payload, ctx) => {
    const uses = clone(declarationUses(room)), skills = clone(room.current.records.decisions.declarationReviews),
       use = findDeclaration(uses, payload.requestId);
    const review = /** @type {import('../records/decision-record-types.js').DeclarationReview} */
      (skills.find(row => row.id === use.id));
    const previousPayload = { ...clone(use.payload), ...clone(review.payload ?? {}) };
    const validated = checked(room, { ...use, payload: payload.payload }, ctx, { excludeUseId: use.id });
    requireRandomLock(room, use, validated, ctx);
    if (kindOf(use) === 'copy' && JSON.stringify(previousPayload) !== JSON.stringify(validated.payload)) withdrawDependents(uses, skills, use, ctx, 'copy_revised');
    review.judgeUpdates ??= [];
    const audit = mutationAudit(ctx, 'request_revision', { payload: clone(validated.payload), previousPayload, previousStatus: review.status });
    review.judgeUpdates.push(audit);
    Object.assign(review, recordAnimalReviewProof(review, audit, ruleSetFor(ctx).animals.find(animal => animal.key === validated.animalKey)));
    Object.assign(use, { payload: clone(validated.payload), revision: use.revision + 1 });
    delete review.payload;
    Object.assign(review, { status: 'approved', reviewAuthority: 'system', resolvedAt: ctx.at, approvedAt: review.approvedAt ?? ctx.at,
      evidenceRevision: (review.evidenceRevision ?? 0) + 1 });
    return { patch: /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.declarations.uses': uses, 'current.records.decisions.declarationReviews': skills }
) };
  }),
  command('resolve_skill', ['judge', 'capability:declaration'], (room, payload, ctx) => {
    exactFields(payload, ['requestId', 'approved', 'payload', 'note']); const use = findUse(room, payload.requestId);
    requireDeclarationChange(room, use, ctx, 'resolve_skill', payload.approved);
    if (payload.note !== undefined && (typeof payload.note !== 'string' || payload.note.length > 500)) fail('说明须为500字以内文字');
    if (payload.approved) requireRandomLock(room, use, checked(room, { ...use, payload: payload.payload === undefined ? use.payload
      : { ...use.payload, ...object(payload.payload, '技能补充载荷') } }, ctx, { excludeUseId: use.id }), ctx);
  }, (room, payload, ctx) => {
    const uses = clone(declarationUses(room)), skills = clone(room.current.records.decisions.declarationReviews),
       use = findDeclaration(uses, payload.requestId);
    const review = /** @type {import('../records/decision-record-types.js').DeclarationReview} */
      (skills.find(row => row.id === use.id));
    if (!payload.approved) {
      if (kindOf(use) === 'copy') withdrawDependents(uses, skills, use, ctx, 'copy_invalidated');
      withdraw(use, review, ctx, 'declaration_invalidated');
    } else {
      const previousPayload = { ...clone(use.payload), ...clone(review.payload ?? {}) };
      const validated = checked(room, { ...use, payload: payload.payload === undefined ? use.payload
        : { ...use.payload, ...payload.payload } }, ctx, { excludeUseId: use.id });
      requireRandomLock(room, use, validated, ctx);
      const changed = !isDeepStrictEqual(previousPayload, validated.payload);
      if (kindOf(use) === 'copy' && changed) withdrawDependents(uses, skills, use, ctx, 'copy_revised');
      Object.assign(use, { payload: clone(validated.payload), ...(changed ? { revision: use.revision + 1 } : {}) });
      delete review.payload;
      Object.assign(review, { status: 'approved', reviewAuthority: 'system', resolvedAt: ctx.at, approvedAt: review.approvedAt ?? ctx.at,
        ...(changed ? { evidenceRevision: (review.evidenceRevision ?? 0) + 1 } : {}) });
      const audit = mutationAudit(ctx, server(ctx) ? 'automatic_acceptance' : 'request_revision',
        { previousPayload, payload: clone(validated.payload), note: payload.note ?? '' });
      (review.judgeUpdates ??= []).push(audit);
      Object.assign(review, recordAnimalReviewProof(review, audit, ruleSetFor(ctx).animals.find(animal => animal.key === validated.animalKey)));
    }
    return { patch: /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.declarations.uses': uses, 'current.records.decisions.declarationReviews': skills }
) };
  }),
  command('start_game', ['judge', 'capability:setup'], (room, payload) => {
    exactFields(payload, ['skipPregamePlayerIds']);
    startGate(room, lastLifecycle(room), payload);
  }, (room, payload, ctx) => {
    if (payload.skipPregamePlayerIds === undefined) return { patch: {} };
    const scope = missingDeclarations(room).map(({ key, digest, generation }) => ({ key, digest, generation, active: true }));
    /** @type {import('../records/decision-record-types.js').DeclarationWaiver} */
    const audit = { id: ctx.id(), at: ctx.at, actorRole: server(ctx, 'setup') ? 'system' : 'judge',
      actorId: ctx.actor.id, edge: 'pregame->playing', playerIds: [...payload.skipPregamePlayerIds].sort(), scope };
    return { patch: /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.decisions.declarationWaivers': { ...(room.current.records.decisions.declarationWaivers ?? {}),
       [audit.id]: audit } }
) };
  }, (room, payload, ctx) => { startGate(room, ctx.derivation, payload); return 'playing'; }, ['pregame']),
];

function clientError(error) { return Number.isInteger(error.status) && error.status >= 400 && error.status < 500; }
export function acceptDeclarations(engine, id, options = {}, runServer) {
  const actions = [], waiting = [], initial = engine.storedRoom(id);
  if (!initial.meta?.settings?.automaticReferee || !phases.includes(initial.meta?.phase)) return { actions, waiting };
  const pendingIds = declarationUses(initial).filter(use => declarationReview(initial, use)?.status === 'pending').map(use => use.id);
  for (const requestId of pendingIds) {
    const room = engine.storedRoom(id), use = declarationUses(room).find(use => use.id === requestId);
    if (!use || declarationReview(room, use)?.status !== 'pending') continue;
    try { runServer(id, { type: 'resolve_skill', requestId, approved: true, revision: room.meta.revision }, 'declaration'); actions.push({ type: 'resolve_skill', requestId }); }
    catch (error) { if (!clientError(error)) throw error; waiting.push({ requestId, code: 'declaration_validation', reason: error.message }); }
  }
  return { actions, waiting };
}
export function advanceRoom(engine, id, options = {}, runServer) {
  const actions = [], result = waiting => ({ advanced: actions.length > 0, actions, waiting });
  let room = engine.storedRoom(id);
  if (!room.meta?.settings?.automaticReferee) return result({ code: 'automatic_referee_disabled', reason: '当前房间未启用自动流程' });
  const accepted = acceptDeclarations(engine, id, options, runServer);
  actions.push(...accepted.actions.map(action => action.type));
  if (accepted.waiting.length) return result(accepted.waiting[0]);
  for (let step = 0; step < 4; step++) {
    room = engine.storedRoom(id);
    const actual = room.roster.players.filter(person => !person.managed && (person.membership ?? 'active') === 'active'
      && Number.isInteger(person.seat) && person.seat >= 1 && person.seat <= 8 && engine.findSession(person.sessionToken)?.role === 'player');
    if (actual.length !== 8 || new Set(actual.map(person => person.seat)).size !== 8) return result({ code: 'players_required', reason: '等待八位真实选手入座' });
    let payload;
    if (room.meta?.phase === 'lobby') payload = { type: 'begin_ban' };
    else if (room.meta?.phase === 'draw') {
      const waiting = actual.filter(person => !room.current.records.draft.drawConfirmations?.[person.id]);
      if (waiting.length) return result({ code: 'draw_ready', playerIds: waiting.map(person => person.id), reason: '等待选手确认抽签动物' });
      payload = { type: 'advance' };
    } else if (room.meta?.phase === 'ban') return result({ code: 'draft_choices', playerIds: [room.current.draftTurnId].filter(Boolean), reason: '等待选手依次确认选择与禁用' });
    else if (room.meta?.phase === 'pick') {
      const waiting = actual.filter(person => !room.current.records.draft.picks[person.id] || !(room.current.lockedPickIds ?? []).includes(person.id)
        && !(room.current.records.draft.pickConfirmations?.[person.id]?.roundNumber === room.meta?.gameNumber && room.current.records.draft.pickConfirmations[person.id].animalKey === room.current.records.draft.picks[person.id]));
      if (waiting.length) return result({ code: 'pick_ready', playerIds: waiting.map(person => person.id), reason: '等待选手选择动物并确认准备' });
      payload = { type: 'advance' };
    } else if (room.meta?.phase === 'pregame') {
      const missing = [...new Set(missingDeclarations(room).map(row => row.content.ownerId))];
      const supplied = options.pregameReadyPlayerIds ?? [];
      if (!Array.isArray(supplied) || new Set(supplied).size !== supplied.length || supplied.some(value => !actual.some(person => person.id === value))
        || missing.some(value => !supplied.includes(value))) return result({ code: 'pregame_confirmation', playerIds: missing, reason: '等待本人声明或确认本局不发动' });
      payload = { type: 'start_game', ...(missing.length ? { skipPregamePlayerIds: missing } : {}) };
    } else return result({ code: room.meta?.phase === 'playing' ? 'game_facts' : 'round_review', reason: '等待真实对局事实与回执' });
    try { runServer(id, { ...payload, revision: room.meta.revision }, 'setup'); actions.push(payload.type); }
    catch (error) { if (!clientError(error)) throw error; return result({ code: 'validation_required', reason: error.message }); }
  }
  return result({ code: 'next_event', reason: '等待下一次真实事件' });
}
