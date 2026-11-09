/** Automatic declarations are record transactions, not notification/execution
 * receipts. Animal legality lives only in kernel/declarations.mjs. */
import { isDeepStrictEqual } from 'node:util';
import { reject as fail } from '#server/engine/room/authority.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { animalKeyFor } from '#server/engine/rules/ruleset.mjs';
import { validateDeclaration } from '#server/engine/rules/kernel/declarations.mjs';
import { approvedCopy, animalForUse } from '#server/engine/rules/kernel/grants.mjs';
import { canAdvance } from '#server/engine/rules/kernel/lifecycle.mjs';

const clone = structuredClone;
const phases = ['pregame', 'playing', 'postgame'];
const active = use => ['approved', 'pending'].includes(use.status) && !use.withdrawn && !use.withdrawnAt;
const kindOf = use => use.kind ?? use.payload?.mode ?? 'use';
function requirePhase(room, allowed = phases) {
  if (!allowed.includes(room.phase)) fail(`当前阶段不能执行此操作（${room.phase}）`, 409);
}
function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label}必须是对象`);
  return value;
}
function exactFields(payload, fields) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...fields].includes(key))) fail('技能命令包含无效字段');
}
function player(room, ctx) {
  const own = room.players.find(item => item.sessionToken === ctx.session?.token && (item.membership ?? 'active') === 'active');
  if (ctx.session?.role !== 'player' || !own) fail('请先以选手身份加入本房间', 403);
  return own;
}
function server(ctx, kind = 'declaration') { return ctx.actor.role === 'companion' && ctx.actor.capability === kind; }
function godOwner(room, ctx) {
  if (server(ctx)) return;
  if (ctx.session?.role !== 'judge' || ctx.session.name !== room.god?.name || ctx.actor.role !== 'judge')
    fail('只有当前上帝本人可以提交自己的共生声明', 403);
}
function source(room, payload, ctx, god) {
  if (god) {
    godOwner(room, ctx);
    if (room.current.god?.boundPlayerId == null && !(room.roundNumber === 1 && room.phase === 'pregame'))
      fail('请先确认本局共生对象', 409);
    return { actorType: 'god', ownerId: room.god?.id, playerId: room.current.god?.boundPlayerId ?? null,
      roleId: room.current.god?.borrowedRoleId, kind: payload.kind ?? payload.payload?.mode, payload: clone(payload.payload ?? {}) };
  }
  const own = player(room, ctx);
  return { playerId: own.id, actorType: 'player', ownerId: own.id, roleId: room.current.picks[own.id],
    kind: payload.kind ?? payload.payload?.mode, payload: clone(payload.payload ?? {}) };
}
function checked(room, envelope, options = {}) {
  const payload = envelope.payload;
  if (payload && Object.hasOwn(payload, 'activate')) {
    let animal;
    try { animal = RULE_SET.animals.find(value => value.key === animalForUse(room, envelope)); }
    catch { /* The canonical validator reports an invalid grant below. */ }
    const schema = animal?.declare?.schema;
    // 阶段 09 删除：现行正式表单和测试机器人仍发送无字段声明的 activate:true。
    if (payload.activate !== true || !schema || Object.keys(schema.properties ?? {}).length || schema.required?.length)
      fail('activate仅允许当前无字段声明的明确发动');
    const { activate: _activate, ...fields } = payload;
    envelope = { ...envelope, payload: fields };
  }
  return validateDeclaration(RULE_SET, room, envelope, options);
}
const koiUse = value => value.animalKey === 'koi' && value.kind !== 'copy';
function koiHistory(room, ownerId) {
  return room.current.skills.some(use => {
    if (kindOf(use) === 'copy' || (use.actorType === 'god' ? use.ownerId : use.playerId) !== ownerId) return false;
    try { return animalForUse(room, use) === 'koi'; } catch { return false; }
  });
}
function validateKoiRequest(room, payload, value) {
  if (!koiUse(value)) return;
  if (typeof payload.operationId !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(payload.operationId)) fail('锦鲤发动须提供有效操作编号');
  if (koiHistory(room, value.ownerId)) fail('本局该技能所有者已经生成锦鲤锁骰，不能重新掷骰', 409);
  if (Object.hasOwn(room.current.locks ?? {}, payload.operationId)) fail('该操作编号已存在锁骰，不能关联其他声明', 409);
}
function requireKoiLock(room, use, value) {
  if (!koiUse(value)) return;
  const dice = use.operationId && Object.hasOwn(room.current.locks ?? {}, use.operationId) ? room.current.locks[use.operationId] : null;
  if (!Array.isArray(dice) || dice.length !== 2 || dice.some(die => !Number.isSafeInteger(die) || die < 1 || die > 6))
    fail('锦鲤声明缺少合法服务器锁骰，不能重验时补掷', 409);
}
function lockedDice(ctx) {
  const result = [];
  for (let index = 0; index < 2; index++) {
    const value = ctx.randomInt(6);
    if (!Number.isSafeInteger(value) || value < 0 || value >= 6) fail('服务器骰子随机数返回无效结果', 500);
    result.push(value + 1);
  }
  return result;
}
function systemAudit(ctx, kind, fields = {}) {
  return { id: ctx.id(), kind, createdAt: ctx.at, source: 'server', recordedBy: { role: 'system', id: 'declaration-validator' }, ...fields };
}
function mutationAudit(ctx, kind, fields = {}) {
  return { id: ctx.id(), kind, createdAt: ctx.at,
    source: server(ctx) ? 'server' : 'human', recordedBy: server(ctx)
      ? { role: 'system', id: 'declaration-validator' } : { role: ctx.session.role, name: ctx.session.name, playerId: ctx.actor.playerId ?? null }, ...fields };
}
function acceptedRecord(room, envelope, validated, ctx) {
  const copy = animalKeyFor(validated.roleId) === 'parrot' && validated.kind !== 'copy' ? approvedCopy(room, envelope) : null;
  return { id: ctx.id(), playerId: validated.subjectId, ownerId: validated.ownerId,
    actorType: envelope.actorType ?? 'player', roleId: validated.roleId, kind: validated.kind,
    payload: clone(validated.payload), status: 'approved', autoAccepted: true, createdAt: ctx.at,
    resolvedAt: ctx.at, approvedAt: ctx.at, declarationPhase: validated.declarationPhase,
    declaredBeforeBinding: validated.declaredBeforeBinding, revision: 0, evidenceRevision: 0,
    ...(copy ? { sourceUseId: copy.id } : {}), replies: [], judgeUpdates: [systemAudit(ctx, 'automatic_acceptance')] };
}
function findUse(room, requestId) {
  const found = room.current.skills.find(use => use.id === requestId);
  if (!found) fail('技能声明不存在', 404);
  return found;
}
function owns(room, use, ctx, allowJudge = false) {
  if (server(ctx)) return;
  if (allowJudge && ctx.actor.role === 'judge' && use.actorType !== 'god') return;
  if (use.actorType === 'god') { godOwner(room, ctx); if (use.ownerId !== room.god?.id) fail('共生声明所有者已变化', 403); }
  else if (player(room, ctx).id !== use.playerId) fail('只能更改自己的技能声明', 403);
}
function withdraw(use, ctx, reason, sourceUseId = null) {
  const previousState = { payload: clone(use.payload), status: use.status,
    approvedAt: use.approvedAt ?? null, evidenceRevision: use.evidenceRevision ?? 0 };
  const actor = server(ctx) ? { role: 'system', id: 'declaration-validator' }
    : { role: ctx.session.role, name: ctx.session.name, playerId: ctx.actor.playerId ?? null };
  use.judgeUpdates ??= [];
  use.judgeUpdates.push({ id: ctx.id(), kind: 'withdrawal', previousStatus: use.status, previousState,
    withdrawnBy: clone(actor), reason, createdAt: ctx.at });
  Object.assign(use, { status: 'rejected', withdrawn: true, withdrawnAt: ctx.at,
    withdrawnBy: actor, withdrawalReason: reason, resolvedAt: ctx.at });
  if (sourceUseId) use.withdrawnWithRequestId = sourceUseId;
}
function withdrawDependents(uses, copy, ctx, reason) {
  for (const dependent of uses) if (active(dependent) && kindOf(dependent) !== 'copy'
    && dependent.sourceUseId === copy.id) withdraw(dependent, ctx, reason, copy.id);
}
function missingDeclarations(room, obligations = room.current.obligations ?? {}) {
  return Object.values(obligations).filter(row => ['open', 'completed'].includes(row.state) && row.state !== 'completed'
    && row.kind === 'review' && row.content?.purpose === 'declaration' && row.content.enforced
    && row.blocks.includes('pregame->playing') && !row.content.uses.some(use => use.status === 'pending'));
}
function startGate(room, derivation, payload) {
  requirePhase(room, ['pregame']);
  const ids = room.players.map(person => person.id);
  if (ids.length !== 8 || new Set(ids).size !== 8 || ids.some(id => room.current.picks[id] == null)) fail('请先完成八位选手的本局选择', 409);
  // Only the confirmation workflow consumes an exact waiver list; other rooms
  // ignore the field exactly like the lifecycle gate's waiveDeclarations.
  if (payload.skipPregamePlayerIds !== undefined && room.settings?.pregameConfirmationVersion === 1) {
    const expected = [...new Set(missingDeclarations(room, derivation.obligationState).map(row => row.content.ownerId))];
    const supplied = payload.skipPregamePlayerIds;
    if (!Array.isArray(supplied) || new Set(supplied).size !== supplied.length || supplied.length !== expected.length
      || supplied.some(id => !expected.includes(id))) fail('未发动名单已变化，请重新确认', 409);
  }
  const gate = canAdvance(room, derivation, 'pregame', 'playing', payload);
  if (!gate.ok) fail(gate.blockers[0]?.message ?? '当前仍有未完成的赛前义务', 409);
}
function command(type, authority, validate, write, advance, allowedPhases = phases) {
  return { type, authority, phases: allowedPhases, recordPaths: ['current.skills', 'current.declarationWaivers', 'current.locks'],
    validate, write, ...(advance ? { advance } : {}) };
}
const request = god => command(god ? 'request_god_skill' : 'request_skill', god ? ['judge', 'capability:declaration'] : ['player'],
  (room, payload, ctx) => {
    exactFields(payload, ['payload', 'kind']); requirePhase(room);
    validateKoiRequest(room, payload, checked(room, source(room, payload, ctx, god)));
  }, (room, payload, ctx) => {
    const envelope = source(room, payload, ctx, god), validated = checked(room, envelope);
    const use = acceptedRecord(room, envelope, validated, ctx);
    if (payload.operationId) use.operationId = payload.operationId;
    const patch = { 'current.skills': [...room.current.skills, use] };
    if (koiUse(validated)) {
      validateKoiRequest(room, payload, validated);
      patch['current.locks'] = { ...(room.current.locks ?? {}), [payload.operationId]: lockedDice(ctx) };
    }
    return { patch };
  });

export const PREGAME_COMMANDS = [request(false), request(true),
  command('withdraw_skill', ['player', 'judge', 'capability:declaration'], (room, payload, ctx) => {
    exactFields(payload, ['requestId']); requirePhase(room, ['pregame']);
    const use = findUse(room, payload.requestId); owns(room, use, ctx);
    if (!active(use)) fail('该声明已经撤回或失效', 409);
  }, (room, payload, ctx) => {
    const skills = clone(room.current.skills), use = skills.find(use => use.id === payload.requestId);
    if (kindOf(use) === 'copy') withdrawDependents(skills, use, ctx, 'copy_withdrawn');
    withdraw(use, ctx, 'self'); return { patch: { 'current.skills': skills } };
  }),
  command('revise_skill', ['player', 'judge', 'capability:declaration'], (room, payload, ctx) => {
    exactFields(payload, ['requestId', 'payload', 'version']); requirePhase(room);
    const use = findUse(room, payload.requestId); owns(room, use, ctx, true);
    if (!active(use)) fail('已撤回声明不能更正', 409);
    if (!Number.isSafeInteger(payload.version) || payload.version !== (use.revision ?? 0)) fail('声明已更新，请刷新后重试', 409);
    requireKoiLock(room, use, checked(room, { ...use, payload: clone(object(payload.payload, '技能更正载荷')) }, { excludeUseId: use.id }));
  }, (room, payload, ctx) => {
    const skills = clone(room.current.skills), use = skills.find(use => use.id === payload.requestId), previousPayload = clone(use.payload);
    const validated = checked(room, { ...use, payload: payload.payload }, { excludeUseId: use.id });
    requireKoiLock(room, use, validated);
    if (kindOf(use) === 'copy' && JSON.stringify(previousPayload) !== JSON.stringify(validated.payload)) withdrawDependents(skills, use, ctx, 'copy_revised');
    use.judgeUpdates ??= [];
    use.judgeUpdates.push(mutationAudit(ctx, 'request_revision', { payload: clone(validated.payload), previousPayload, previousStatus: use.status }));
    Object.assign(use, { payload: clone(validated.payload), status: 'approved', autoAccepted: true,
      resolvedAt: ctx.at, revision: (use.revision ?? 0) + 1, evidenceRevision: (use.evidenceRevision ?? 0) + 1 });
    return { patch: { 'current.skills': skills } };
  }),
  command('resolve_skill', ['judge', 'capability:declaration'], (room, payload, ctx) => {
    exactFields(payload, ['requestId', 'approved', 'payload', 'note']); const use = findUse(room, payload.requestId);
    owns(room, use, ctx, true);
    if (typeof payload.approved !== 'boolean') fail('请明确接受或撤销声明');
    if (!active(use)) fail('已撤回声明不能重新处理', 409);
    if (payload.note !== undefined && (typeof payload.note !== 'string' || payload.note.length > 500)) fail('说明须为500字以内文字');
    if (payload.approved) requireKoiLock(room, use, checked(room, { ...use, payload: payload.payload === undefined ? use.payload
      : { ...use.payload, ...object(payload.payload, '技能补充载荷') } }, { excludeUseId: use.id }));
  }, (room, payload, ctx) => {
    const skills = clone(room.current.skills), use = skills.find(use => use.id === payload.requestId);
    if (!payload.approved) { if (kindOf(use) === 'copy') withdrawDependents(skills, use, ctx, 'copy_invalidated'); withdraw(use, ctx, 'declaration_invalidated'); }
    else {
      const previousPayload = clone(use.payload), validated = checked(room, { ...use, payload: payload.payload === undefined ? use.payload
        : { ...use.payload, ...payload.payload } }, { excludeUseId: use.id });
      requireKoiLock(room, use, validated);
      const changed = !isDeepStrictEqual(previousPayload, validated.payload);
      if (kindOf(use) === 'copy' && changed) withdrawDependents(skills, use, ctx, 'copy_revised');
      Object.assign(use, { payload: clone(validated.payload), status: 'approved', autoAccepted: true, resolvedAt: ctx.at, approvedAt: use.approvedAt ?? ctx.at,
        ...(changed ? { revision: (use.revision ?? 0) + 1, evidenceRevision: (use.evidenceRevision ?? 0) + 1 } : {}) });
      use.judgeUpdates ??= []; use.judgeUpdates.push(mutationAudit(ctx, server(ctx) ? 'automatic_acceptance' : 'request_revision',
        { previousPayload, payload: clone(validated.payload), note: payload.note ?? '' }));
    }
    return { patch: { 'current.skills': skills } };
  }),
  command('start_game', ['judge', 'capability:setup'], (room, payload) => {
    exactFields(payload, ['skipPregamePlayerIds']);
    startGate(room, { obligationState: room.current.obligations }, payload);
  }, (room, payload, ctx) => {
    if (payload.skipPregamePlayerIds === undefined || room.settings?.pregameConfirmationVersion !== 1) return { patch: {} };
    const scope = missingDeclarations(room).map(({ key, digest, generation }) => ({ key, digest, generation, active: true }));
    const audit = { id: ctx.id(), at: ctx.at, actorRole: server(ctx, 'setup') ? 'system' : 'judge',
      actorId: ctx.actor.id, edge: 'pregame->playing', playerIds: [...payload.skipPregamePlayerIds].sort(), scope };
    return { patch: { 'current.declarationWaivers': { ...(room.current.declarationWaivers ?? {}), [audit.id]: audit } } };
  }, (room, payload, ctx) => { startGate(room, ctx.derivation, payload); return 'playing'; }, ['pregame']),
];

function clientError(error) { return Number.isInteger(error.status) && error.status >= 400 && error.status < 500; }
export function acceptFormalDeclarations(engine, id, options = {}, runServer) {
  const actions = [], waiting = [], initial = engine.getPrivateRoom(id);
  if (!initial.settings?.automaticReferee || !phases.includes(initial.phase)) return { actions, waiting };
  const pendingIds = initial.current.skills.filter(use => use.status === 'pending').map(use => use.id);
  for (const requestId of pendingIds) {
    const room = engine.getPrivateRoom(id), use = room.current.skills.find(use => use.id === requestId);
    if (!use || use.status !== 'pending') continue;
    try { runServer(id, { type: 'resolve_skill', requestId, approved: true, revision: room.revision }, 'declaration'); actions.push({ type: 'resolve_skill', requestId }); }
    catch (error) { if (!clientError(error)) throw error; waiting.push({ requestId, code: 'declaration_validation', reason: error.message }); }
  }
  return { actions, waiting };
}
export function advanceFormalRoom(engine, id, options = {}, runServer) {
  const actions = [], result = waiting => ({ room: engine.getRoom(id), advanced: actions.length > 0, actions, waiting });
  let room = engine.getPrivateRoom(id);
  if (!room.settings?.automaticReferee) return result({ code: 'automatic_referee_disabled', reason: '当前房间未启用自动流程' });
  const accepted = acceptFormalDeclarations(engine, id, options, runServer);
  actions.push(...accepted.actions.map(action => action.type));
  if (accepted.waiting.length) return result(accepted.waiting[0]);
  for (let step = 0; step < 4; step++) {
    room = engine.getPrivateRoom(id);
    const actual = room.players.filter(person => !person.managed && (person.membership ?? 'active') === 'active'
      && Number.isInteger(person.seat) && person.seat >= 1 && person.seat <= 8 && engine.findSession(person.sessionToken)?.role === 'player');
    if (actual.length !== 8 || new Set(actual.map(person => person.seat)).size !== 8) return result({ code: 'players_required', reason: '等待八位真实选手入座' });
    let payload;
    if (room.phase === 'lobby') payload = { type: 'begin_ban' };
    else if (room.phase === 'draw') {
      const waiting = actual.filter(person => !room.current.animalDrawConfirmed?.[person.id]);
      if (waiting.length) return result({ code: 'draw_ready', playerIds: waiting.map(person => person.id), reason: '等待选手确认抽签动物' });
      payload = { type: 'advance' };
    } else if (room.phase === 'ban') return result({ code: 'draft_choices', playerIds: [room.current.draftTurnId].filter(Boolean), reason: '等待选手依次确认选择与禁用' });
    else if (room.phase === 'pick') {
      const waiting = actual.filter(person => !room.current.picks[person.id] || !(room.current.lockedPickIds ?? []).includes(person.id)
        && !(room.current.pickReady?.[person.id]?.roundNumber === room.roundNumber && room.current.pickReady[person.id].roleId === room.current.picks[person.id]));
      if (waiting.length) return result({ code: 'pick_ready', playerIds: waiting.map(person => person.id), reason: '等待选手选择动物并确认准备' });
      payload = { type: 'advance' };
    } else if (room.phase === 'pregame') {
      const missing = [...new Set(missingDeclarations(room).map(row => row.content.ownerId))];
      const supplied = options.pregameReadyPlayerIds ?? [];
      if (!Array.isArray(supplied) || new Set(supplied).size !== supplied.length || supplied.some(value => !actual.some(person => person.id === value))
        || missing.some(value => !supplied.includes(value))) return result({ code: 'pregame_confirmation', playerIds: missing, reason: '等待本人声明或确认本局不发动' });
      payload = { type: 'start_game', ...(missing.length ? { skipPregamePlayerIds: missing } : {}) };
    } else return result({ code: room.phase === 'playing' ? 'game_facts' : 'round_review', reason: '等待真实对局事实与回执' });
    try { runServer(id, { ...payload, revision: room.revision }, 'setup'); actions.push(payload.type); }
    catch (error) { if (!clientError(error)) throw error; return result({ code: 'validation_required', reason: error.message }); }
  }
  return result({ code: 'next_event', reason: '等待下一次真实事件' });
}
