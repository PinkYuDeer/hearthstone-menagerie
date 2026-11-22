/** @typedef {import('../records/room-record-types.js').DraftRecordPatch} DraftRecordPatch */
/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** Manual observations enter canonical fact coordinates; declarations and
 * execution/notification conclusions are never rewritten by these commands. */
import { appendFactHistory } from '#server/engine/room/records/facts.mjs';
import { isDeepStrictEqual } from 'node:util';
import { applyRuleFactAction, RULE_FACT_ACTIONS, RULE_FACT_PHASES } from '#server/engine/rule-fact-actions.mjs';
import { reject as fail } from '#server/engine/room/authority.mjs';
import { animalForUse } from '#server/engine/rules/kernel/grants.mjs';
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';
import { roomScope, integer } from '#server/engine/rules/facts/support/common.mjs';
import { sameRuleFactScope } from '#server/engine/rules/facts/support/manual-facts.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { resourceFields } from '#server/engine/rules/shared/observation-forms.mjs';

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const inputObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @param {Record<string, unknown>} value
 * @returns {value is Record<string, unknown> & Record<typeof resourceFields[number], number>} */
const hasResources = value => resourceFields.every(name => integer(value[name], 0, 1000));

const clone = structuredClone;
const recordPaths = ['current.records.facts.entries', 'current.records.receipts.ruleFactOperations', 'current.records.decisions.ruleHistory'];

function fields(payload, allowed) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', 'expectedScope', 'version', ...allowed].includes(key))) fail('登记命令包含无效字段');
}
function note(payload) {
  if (payload.note !== undefined && (typeof payload.note !== 'string' || payload.note.length > 500 || /[\u0000-\u001f]/u.test(payload.note))) fail('核对说明须为500字以内文字');
  return (payload.note ?? '').trim();
}
function actor(ctx) { return { isJudge: ctx.actor.role === 'judge', name: ctx.session?.name ?? ctx.actor.name }; }
/** @param {DraftRoom} room */
export function observationSource(room, use, rules = {}) {
  const review = use && declarationReview(room, use);
  if (review?.status !== 'approved' || use.withdrawal.active || use.kind === 'copy') return null;
  try {
    const definition = animalDefinitionFor(animalForUse(room, use, rules), rules);
    return definition ? { use, definition, review } : null;
  } catch (error) { if (error instanceof RangeError) return null; throw error; }
}
/** @param {DraftRoom} room */
export function requireObservationSource(room, id, commandType, rules = {}) {
  const source = observationSource(room, declarationUses(room).find(row => row.id === id), rules);
  if (!source) return fail('请选择本局有效动物声明', 409);
  const registration = source.definition.registrations?.find(row => row.command === commandType);
  if (!registration) return fail('动物声明类型不符', 409);
  return { ...source, registration };
}
function request(room, payload, ctx) { return requireObservationSource(room, payload.requestId, payload.type, ctx.ruleSet).use; }
export const observationSubject = (room, use) => use.actorType === 'god' ? room.current.god?.boundPlayerId : use.playerId;
export const observationOwner = (use, playerId, viewer) => use.actorType !== 'god' && viewer.role === 'player' && viewer.playerId === playerId;
/** @param {DraftRoom} room */
function subject(room, use) {
  const id = observationSubject(room, use);
  if (id == null || !room.roster.players.some(player => player.id === id)) fail('请先完成技能实际主体绑定', 409);
  return id;
}
/** @param {DraftRoom} room */
function player(room, id) { if (!room.roster.players.some(player => player.id === id)) fail('选手不存在'); return id; }
export const observationEffectRound = use => use.payload.effectiveRound ?? use.payload.gameRound + 1;
function effectRound(use) {
  const value = observationEffectRound(use);
  if (!integer(value)) fail('声明生效回合无效', 409); return value;
}
/** @param {DraftRoom} room */
function observationClockLimit(room) {
  const clocks = room.current.records.facts.entries.filter(row => row.kind === 'game.clock' && row.status === 'accepted'
    && sameRuleFactScope(row.scope, roomScope(room)));
  return Math.min(100, ...clocks.map(row => row.kind === 'game.clock' ? row.value.gameRound : 100));
}
export function lastObservableRound(room) {
  const terminal = room.current.ruleProjection?.terminal;
  return Math.min(observationClockLimit(room), terminal?.state === 'known' ? terminal.value : 100);
}
function checkObservedRound(room, gameRound) {
  if (!integer(gameRound)) fail('实际游戏回合无效');
  const terminal = room.current.ruleProjection?.terminal;
  if (terminal?.state === 'known' && terminal.value < gameRound) fail('不能登记真实终局之后的观察', 409);
  if (gameRound > observationClockLimit(room)) fail('尚未到实际观察回合', 409);
}
export function currentObservationEntry(entries, kind, key, scope) {
  return entries.find(row => row.kind === kind && row.status !== 'withdrawn' && sameRuleFactScope(row.scope, scope)
    && isDeepStrictEqual(row.key, key));
}
/** @param {DraftRoom} work */
function audit(work, payload, ctx, facts = [], detail = {}) {
  work.current.records.decisions.ruleHistory ??= [];
  work.current.records.decisions.ruleHistory.push({ id: ctx.id(), type: payload.type, at: ctx.at,
     source: ctx.session?.role ?? ctx.actor.role,
    scope: clone(roomScope(work)), actor: { role: ctx.session?.role ?? ctx.actor.role, name: ctx.session?.name ?? ctx.actor.name,
      ...(ctx.actor.playerId ? { playerId: ctx.actor.playerId } : {}) },
    note: note(payload), requestId: payload.requestId ?? null, factIds: facts.map(row => row.factId),
    observation: clone(detail) });
}
/** @param {DraftRoom} work */
function factOperation(work, payload, ctx, fact, ordinal = 0) {
  const operationId = payload.operationId ? `${payload.operationId}${ordinal ? `-${ordinal}` : ''}` : `manual-fact-${ctx.id()}-${ordinal}`;
  const existing = currentObservationEntry(work.current.records.facts.entries, fact.kind, fact.key, roomScope(work));
  if (existing && payload.version !== existing.version) fail('事实已变化，请刷新后以当前版本更正', 409);
  const action = { type: existing ? 'revise_rule_fact' : 'record_rule_fact', operationId,
    ...(payload.expectedScope ? { expectedScope: payload.expectedScope } : {}),
    ...(existing ? { factId: existing.id, version: existing.version } : { kind: fact.kind }),
    key: fact.key, value: fact.value, note: note(payload) || '人工实际观测' };
  return applyRuleFactAction(work, action, actor(ctx), fail, { now: () => ctx.at, id: ctx.id });
}
/** @param {DraftRoom} work */
function pendingArmor(work, payload, ctx, value) {
  if (payload.expectedScope && !sameRuleFactScope(payload.expectedScope, roomScope(work))) fail('对局已变化，请刷新后填写', 409);
  const fact = FACT_DEFINITIONS.find(row => row.kind === 'armor.initial');
  let data; try { data = fact.manual.validate(work, { key: {}, value }); } catch (error) { fail(error.message); }
  const records = clone(work.current.records.facts.entries ?? []), scope = roomScope(work);
  /** @type {Extract<import('../records/fact-record-types.js').FactEntry, {kind:'armor.initial'}>|undefined} */
  let record = records.filter(row => row.kind === 'armor.initial')
    .find(row => row.status !== 'withdrawn' && sameRuleFactScope(row.scope, scope));
  if (record && (record.status !== 'pending' || payload.version !== record.version)) fail('已核实或已变更初甲只能由裁判以当前版本更正', 409);
  const operationId = payload.operationId ?? `manual-fact-${ctx.id()}-0`;
/** @type {import('../records/receipt-record-types.js').PendingArmorOperation['actor']} */
  const by = { role: 'player', name: ctx.session.name, playerId: ctx.actor.playerId };
  if (!record) { record = /** @type {Extract<import('../records/fact-record-types.js').FactEntry, {kind:'armor.initial'}>} */ ({
    id: ctx.id(), kind: 'armor.initial', scope, ...clone(data), status: 'pending', version: 0, authority: 'human', createdAt: ctx.at, history: [] }); records.push(record); }
  Object.assign(record, clone(data), { version: record.version + 1, status: 'pending', updatedAt: ctx.at });
  appendFactHistory(record, { actor: by, at: ctx.at, note: note(payload), operationId });
  work.current.records.facts.entries = records;
  work.current.records.receipts.ruleFactOperations = [...(work.current.records.receipts.ruleFactOperations ?? []), { id: operationId, actor: by, factId: record.id }];
  return { factId: record.id };
}
function patch(work) { return { patch: /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.facts.entries': work.current.records.facts.entries ?? [],
  'current.records.receipts.ruleFactOperations': work.current.records.receipts.ruleFactOperations ?? [],
     'current.records.decisions.ruleHistory': work.current.records.decisions.ruleHistory ?? [] }
) }; }
/** @param {import('../records/room-record-types.js').DraftCommandCallback} mutate */
function command(type, mutate, authority = ['judge'], allowedPhases = RULE_FACT_PHASES) {
  return { type, authority, phases: allowedPhases, recordPaths,
    validate(previous, payload, ctx) { mutate(clone(previous), payload, { ...ctx, id: () => 'validation-fact-operation-0001' }); },
    write(previous, payload, ctx) { const work = clone(previous); mutate(work, payload, ctx); return patch(work); } };
}
const generic = RULE_FACT_ACTIONS.map(type => command(type, (room, payload, ctx) => {
  applyRuleFactAction(room, payload, actor(ctx), fail, { now: () => ctx.at, id: ctx.id });
}));

export const PLAYING_FACT_COMMANDS = [...generic,
  command('record_lion_survivor_board', (room, payload, ctx) => {
    fields(payload, ['requestId', 'gameRound', 'players', 'confirmed', 'note']);
    if (payload.confirmed !== true || typeof payload.note !== 'string') fail('请明确确认真实招募开始的完整榜并填写说明');
    const use = request(room, payload, ctx); subject(room, use);
    const gameRound = effectRound(use);
    if (payload.gameRound !== gameRound) fail('存活榜必须对应声明的下一回合', 409);
    checkObservedRound(room, gameRound);
    const facts = [{ kind: 'board.recruitStart', key: { gameRound }, value: { players: clone(payload.players) } }];
    const results = facts.map((fact, index) => factOperation(room, payload, ctx, fact, index));
    audit(room, payload, ctx, results, { gameRound, players: payload.players });
  }, ['judge'], ['playing', 'postgame', 'settlement']),
  command('bind_fox_opponent', (room, payload, ctx) => {
    fields(payload, ['requestId', 'targetId', 'gameRound', 'source', 'evidenceFactIds', 'corpse', 'note']);
    if (payload.source !== undefined && payload.source !== 'manual') fail('人工补录不能冒充伴侣采集来源', 403);
    const use = request(room, payload, ctx), playerId = subject(room, use), gameRound = effectRound(use);
    if (payload.gameRound !== gameRound) fail('实际对手必须对应原声明生效回合', 409);
    checkObservedRound(room, gameRound); const opponentId = player(room, payload.targetId);
    if (opponentId === playerId) fail('请选择另一位真实对手');
    if (payload.corpse !== undefined && typeof payload.corpse !== 'boolean') fail('打尸体标记须为布尔值');
    if (payload.evidenceFactIds !== undefined && (!Array.isArray(payload.evidenceFactIds)
      || payload.evidenceFactIds.some(id => typeof id !== 'string' || !id))) fail('证据编号无效');
    const result = factOperation(room, payload, ctx, { kind: 'opponent.actual', key: { playerId, gameRound },
      value: { opponentId, corpse: payload.corpse ?? false } });
    audit(room, payload, ctx, [result], { playerId, gameRound, opponentId, corpse: payload.corpse ?? false,
      evidenceFactIds: payload.evidenceFactIds ?? [] });
  }, ['judge'], ['playing', 'postgame', 'settlement']),
  command('declare_hawk_armor', (room, payload, ctx) => {
    fields(payload, ['requestId', 'payload', 'note']);
    const use = request(room, payload, ctx), playerId = subject(room, use);
    if (ctx.actor.role !== 'judge' && !observationOwner(use, playerId, ctx.actor)) fail('只能登记自己的鹰眼初始护甲', 403);
    if (!inputObject(payload.payload) || Object.keys(payload.payload).some(key => key !== 'initialArmorByPlayer')) fail('请填写规范全员初始护甲');
    const value = { initialArmorByPlayer: payload.payload.initialArmorByPlayer };
    const result = ctx.actor.role === 'judge' ? factOperation(room, payload, ctx, { kind: 'armor.initial', key: {}, value })
      : pendingArmor(room, payload, ctx, value);
    audit(room, payload, ctx, [result], { initialArmorByPlayer: payload.payload.initialArmorByPlayer });
  }, ['judge', 'player'], ['playing', 'postgame', 'settlement']),
  command('record_hawk_manual_evidence', (room, payload, ctx) => {
    fields(payload, ['requestId', 'playerId', 'digest', 'fromRound', 'throughRound', 'used', 'windowClosed', 'terminalKind', 'thirdChoiceRound', 'note']);
    request(room, payload, ctx); player(room, payload.playerId);
    if (payload.digest !== undefined && (typeof payload.digest !== 'string' || !/^[a-f0-9]{64}$/.test(payload.digest))
      || !integer(payload.fromRound) || !integer(payload.throughRound)
      || payload.fromRound > payload.throughRound || !integer(payload.used, 0, 10000) || typeof payload.windowClosed !== 'boolean'
      || typeof payload.terminalKind !== 'string' || !['none', 'player_eliminated', 'game_ended'].includes(payload.terminalKind)) fail('请填写实际完整窗口及主动使用次数');
    if (payload.used > 2 && !integer(payload.thirdChoiceRound, payload.fromRound, payload.throughRound)
      || payload.used <= 2 && payload.thirdChoiceRound != null) fail('第三次主动选择回合与实际次数不符');
    checkObservedRound(room, payload.throughRound);
    const results = payload.fromRound === payload.throughRound ? [factOperation(room, payload, ctx,
      { kind: 'darkGift.count', key: { playerId: payload.playerId, gameRound: payload.fromRound }, value: { used: payload.used } })] : [];
    // A cumulative manual observation is an audit input, never invented per-turn counts.
    audit(room, payload, ctx, results, { playerId: payload.playerId, fromRound: payload.fromRound, throughRound: payload.throughRound,
      used: payload.used, terminalKind: payload.terminalKind, windowClosed: payload.windowClosed,
      thirdChoiceRound: payload.thirdChoiceRound ?? null, ...(payload.digest !== undefined && { evidenceDigest: payload.digest }) });
  }, ['judge'], ['playing', 'postgame', 'settlement']),
  command('record_upgrade_affordability', (room, payload, ctx) => {
    fields(payload, ['requestId', 'playerId', 'gameRound', 'assessment', 'acceptedCannotUpgrade', 'note']);
    const use = request(room, payload, ctx);
    player(room, payload.playerId);
    if (payload.gameRound !== effectRound(use)) fail('资源观察须对应声明生效回合', 409);
    checkObservedRound(room, payload.gameRound);
    const value = payload.assessment;
    if (!inputObject(value)) fail('请填写真实资源观测');
    const resources = hasResources(value);
    const maximum = value.atMaximumTier === true && integer(value.tavernTier, 1, 7) && integer(value.maximumTavernTier, 1, 7)
      && value.tavernTier >= value.maximumTavernTier;
    if (!resources && !maximum && payload.acceptedCannotUpgrade !== true) fail('缺少完整资源原值或明确人工不能升本决定');
    const shortfall = resources ? Math.max(0, value.upgradeCost - value.availableCoins - value.boardMinionCount - value.handMinionCount
      - value.coinSpellCount - value.bloodCoinSpellCount - 2 * value.corruptedCoinSpellCount) : null;
    const canUpgrade = !maximum && resources && shortfall === 0;
    if (value.canUpgrade !== undefined && value.canUpgrade !== canUpgrade) fail('观测资源与是否可升本矛盾');
    const result = factOperation(room, payload, ctx, { kind: 'tavern.affordability', key: { playerId: payload.playerId, gameRound: payload.gameRound },
      value: { canUpgrade, exceptionAccepted: !canUpgrade && payload.acceptedCannotUpgrade === true, shortfall } });
    audit(room, payload, ctx, [result], { playerId: payload.playerId, gameRound: payload.gameRound,
      resources: clone(value), acceptedCannotUpgrade: payload.acceptedCannotUpgrade ?? null });
  }, ['judge'], ['playing', 'postgame', 'settlement']),
];
