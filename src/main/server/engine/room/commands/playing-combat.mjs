/** Physical combat registrations. Commands append/correct records; the executor
 * alone derives targets, scores and execution obligations. */
import { isDeepStrictEqual } from 'node:util';
import { reject as fail, RoomError } from '#server/engine/room/authority.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import { isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { animalForUse, instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';

import { factRecordRows, factRecordFor, factInput, factId, factPlayerId, factGameRound, factRequestId, factSource,
  factReviewState, factWithdrawn }
  from '#server/engine/rules/shared/fact-records.mjs';
import { originalSource } from '#server/engine/rules/shared/source-inputs.mjs';
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';
/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** @typedef {import('../records/fact-record-types.js').CombatInput} CombatInput */
const clone = structuredClone;
const phases = ['playing', 'postgame', 'settlement'];
const registrationsFor = (definition, command) => (definition.registrations ?? [])
  .filter(row => row.kind === 'battle-record' && row.command === command);
const combatType = 'record_combat';
const battleType = 'record_skill_battle';
export const damageCommandType = (rules, action) => (rules ?? productionRuleSet()).animals
  .flatMap(animal => animal.registrations ?? []).find(registration => registration.damageAction === action)?.command;
const live = row => ['pending', 'approved'].includes(factReviewState(row)) && !factWithdrawn(row);
const activeUse = (room, row) => declarationReview(room, row)?.status === 'approved' && !row.withdrawal.active && row.kind !== 'copy';
const binding = row => row.claim ?? factSource(row)?.binding ?? {};
const identity = factId;
const reportRevision = row => row.review?.reportRevision ?? factInput(row).reportRevision ?? 0;
const eventId = row => row.review ? row.review.eventId : factSource(row)?.reference.identity.eventId;
const metadata = row => row.claim ?? factSource(row)?.metadata ?? {};
const observation = (room, row) => factSource(row) ? clone(originalSource(room, factSource(row))) : null;
const workRoom = cloneObservationRoom;
const eventActive = row => !factWithdrawn(row) && !['withdrawn', 'revoked', 'rejected'].includes(factReviewState(row))
  && (!factSource(row) || factSource(row).sourceState.activity === 'active');
const actor = ctx => ({ name: ctx.actor.name, role: ctx.actor.role, playerId: ctx.actor.playerId ?? null });
function exact(payload, fields) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...fields].includes(key)))
    fail('战斗登记包含无效字段');
}
function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(`${label}须为${min}至${max}的整数`);
  return value;
}
function amount(value, label) {
  if (!Number.isFinite(value) || value < 0) fail(`${label}须为非负有限数字`);
  return value;
}
function bool(value, label) { if (typeof value !== 'boolean') fail(`${label}须为布尔值`); return value; }
function note(value, required = false) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.length > 500 || required && !value.trim()) fail('请填写最多500字的具体说明');
  return value.trim();
}
/** @param {DraftRoom} room */
function player(room, id) {
  const found = room.roster.players.find(row => row.id === id);
  if (!found) fail('选手不在本房间');
  return found;
}
/** @param {DraftRoom} room */
function own(room, ctx) {
  if (ctx.actor.role === 'judge') return null;
  const found = player(room, ctx.actor.playerId);
  if (ctx.actor.role !== 'player'
      || (found.membership ?? 'active') !== 'active') fail('只能以本人选手身份登记', 403);
  return found;
}
function definition(key, rules = productionRuleSet()) {
  const found = rules.animals.find(row => row.key === key);
  if (!found) fail('本局动物能力无效', 409);
  return found;
}
/** @param {DraftRoom} room */
function sourceCandidates(room, payload, ctx, command) {
  const rules = ctx.ruleSet ?? productionRuleSet();
  const owner = own(room, ctx), godSubject = room.current.records.decisions.godBinding?.playerId ?? ctx.projection?.god?.boundPlayerId;
  if (payload.actorType != null && !['player', 'god'].includes(payload.actorType)) fail('技能来源类型无效');
  if (owner && (payload.actorType === 'god' || payload.ownerId != null && payload.ownerId !== owner.id))
    fail('选手只能登记本人非上帝技能', 403);
  if (payload.playerId != null && owner && payload.playerId !== owner.id) fail('只能登记自己的战斗事实', 403);
  const explicit = payload.skillRequestId == null ? null : declarationUses(room).find(row => row.id === payload.skillRequestId);
  if (payload.skillRequestId != null && (!explicit || !activeUse(room, explicit))) fail('请先确认本项有效技能声明', 409);
  const subjectId = explicit?.actorType === 'god' ? godSubject : explicit?.playerId ?? owner?.id ?? payload.playerId;
  player(room, subjectId);
  if (payload.playerId != null && payload.playerId !== subjectId) fail('登记主体与技能归属不一致');
  /** @type {{use: import('../records/declaration-record-types.js').DeclarationUse|null, animalKey: string, instanceId: string, definition: any, playerId: string, actorType: 'player'|'god', ownerId: string}[]} */
  const candidates = [];
  /** @param {'player'|'god'} actorType
   * @param {import('../records/declaration-record-types.js').DeclarationUse|null} use */
  const add = (animalKey, actorType, ownerId, use = null, copied = false) => {
    const animal = definition(animalKey, rules);
    if (!registrationsFor(animal, command).length || !use && !isPassiveAnimal(animal)) return;
    const origin = actorType === 'god' ? 'symbiosis' : copied || use?.sourceUseId ? 'copy' : 'native';
    candidates.push({ use, animalKey, instanceId: instanceIdFor(origin, ownerId, animalKey), definition: animal,
      playerId: subjectId, actorType, ownerId });
  };
  if (explicit) add(animalForUse(room, explicit, rules), explicit.actorType === 'god' ? 'god' : 'player',
    explicit.actorType === 'god' ? explicit.ownerId : subjectId, explicit);
  else {
    // Passive grants are real choices/copies, not synthesized skills[] rows.
    /** @param {'player'|'god'} actorType */
    const choice = (choiceKey, actorType, ownerId) => {
      if (choiceKey == null) return;
      const selected = resolveSelectedAbility(room, { animalKey: choiceKey, playerId: subjectId, actorType, ownerId }, rules);
      if (selected == null) return;
      if (!isGrantProvider(selected, rules)) { add(selected, actorType, ownerId); return; }
      const copies = declarationUses(room).filter(row => declarationReview(room, row)?.status === 'approved'
        && !row.withdrawal.active && row.kind === 'copy'
        && (actorType === 'god' ? row.actorType === 'god' && row.ownerId === ownerId
          : row.actorType !== 'god' && row.playerId === ownerId));
      if (copies.length > 1) fail('多个复制授予来源，请先明确有效声明', 409);
      if (copies.length && copies[0].payload.copiedAnimalKey) add(copies[0].payload.copiedAnimalKey, actorType, ownerId, null, true);
    };
    choice(room.current.records.draft.picks[subjectId], 'player', subjectId);
    if (godSubject === subjectId && room.roster?.god?.id) choice(room.current.records.draft.godAnimalKey, 'god', room.roster?.god?.id);
    for (const use of declarationUses(room).filter(row => activeUse(room, row)
      && (row.actorType === 'god' ? godSubject === subjectId : row.playerId === subjectId))) {
      const animalKey = animalForUse(room, use, rules);
      if (!isPassiveAnimal(definition(animalKey, rules))) add(animalKey, use.actorType === 'god' ? 'god' : 'player',
        use.actorType === 'god' ? use.ownerId : subjectId, use);
    }
  }
  return candidates.filter(row => (!owner || row.actorType !== 'god' && row.ownerId === owner.id)
    && (payload.actorType == null || row.actorType === payload.actorType)
    && (payload.ownerId == null || row.ownerId === payload.ownerId));
}
/** @param {DraftRoom} room */
function source(room, payload, ctx, command) {
  const eligible = sourceCandidates(room, payload, ctx, command);
  const owner = ctx.actor.role === 'player';
  if (eligible.length > 1) fail('多个有效技能来源，请明确actorType、ownerId或skillRequestId', 409);
  if (!eligible.length) fail(owner ? '只能登记本人有效的非上帝技能' : '本项技能不支持此战斗登记', owner ? 403 : 409);
  return eligible[0];
}
/** @param {DraftRoom} room @param {{animalKey:string}|null} selected */
function reportPhase(room, selected = null, command = 'record_combat', rules = productionRuleSet()) {
  if (room.meta?.phase === 'settlement' && (!selected || !registrationsFor(definition(selected.animalKey, rules), command)
    .some(row => row.phases.includes(room.meta?.phase)))) fail('当前阶段不能登记本项战斗事实', 409);
}
function registrationFor(selected, command, metric) {
  const rows = registrationsFor(selected.definition, command);
  return rows.find(row => row.metric === metric) ?? rows.find(row => row.metric == null) ?? rows[0];
}
function registrationSchema(value, schema, path = '登记字段') {
  if (!schema) return value;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const matches = type => type === 'null' ? value === null : type === 'array' ? Array.isArray(value)
    : type === 'object' ? value && typeof value === 'object' && !Array.isArray(value)
      : type === 'integer' ? Number.isSafeInteger(value) : type === 'number' ? Number.isFinite(value) : typeof value === type;
  const label = schema.title ?? path;
  if (schema.type && !types.some(matches)) fail(`${label}类型无效`);
  if (schema.enum && !schema.enum.includes(value)) fail(`${label}不是允许的值`);
  if (typeof value === 'number' && (schema.minimum != null && value < schema.minimum
    || schema.maximum != null && value > schema.maximum)) fail(`${label}超出允许范围`);
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems || schema.maxItems != null && value.length > schema.maxItems
      || schema.uniqueItems && new Set(value).size !== value.length) fail(`${label}数量或重复值无效`);
    return value.map(item => registrationSchema(item, schema.items, label));
  }
  if (value && typeof value === 'object') {
    for (const key of schema.required ?? []) if (value[key] === undefined) fail(`${schema.properties?.[key]?.title ?? key}为必填字段`);
    if (schema.additionalProperties === false && Object.keys(value).some(key => !Object.hasOwn(schema.properties ?? {}, key))) {
      fail(`${label}包含无效字段`);
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
      registrationSchema(item, schema.properties?.[key], key)]));
  }
  return value;
}
function registrationContext(room, selected, ctx) {
  const selectedView = { use: selected.use ?? null, playerId: selected.playerId,
    actorType: selected.actorType, ownerId: selected.ownerId };
  return immutable({ selected: selectedView, players: room.roster.players, params: selected.definition?.params ?? {},
    phase: room.meta?.phase, rankings: room.current.rankings, terminal: ctx.projection?.terminal, fail });
}
function validateRegistration(registration, fields, room, selected, ctx = {}) {
  const cleaned = registrationSchema(fields, registration?.schema);
  return registration?.validate ? registration.validate(immutable(cleaned), registrationContext(room, selected, ctx)) : cleaned;
}
const combatFields = ['skillRequestId', 'killerId', 'victimId', 'gameRound', 'damage', 'lethal',
  'alivePlayerIds', 'killable', 'survivedKillable', 'couldBeKilled', 'hasIceBlock', 'note'];
/** @param {DraftRoom} room */
/** @returns {CombatInput} */
function combat(room, payload) {
  const killerId = player(room, payload.killerId).id, victimId = player(room, payload.victimId).id;
  if (killerId === victimId) fail('击杀者和被击杀者不能相同');
  const gameRound = integer(payload.gameRound, 1, 100, '游戏回合');
  const result = { killerId, victimId, gameRound, lethal: bool(payload.lethal ?? true, '出局标记') };
  if (payload.damage != null) result.damage = amount(payload.damage, '伤害');
  if (payload.alivePlayerIds !== undefined) {
    const ids = payload.alivePlayerIds;
    if (!Array.isArray(ids) || ids.length > room.roster.players.length || new Set(ids).size !== ids.length) fail('存活名单须为不重复的选手数组');
    ids.forEach(id => player(room, id));
    if (result.lethal && ids.includes(victimId)) fail('存活名单不能包含被淘汰者');
    result.alivePlayerIds = [...ids];
  }
  for (const field of ['killable', 'survivedKillable', 'couldBeKilled', 'hasIceBlock'])
    if (payload[field] !== undefined) result[field] = bool(payload[field], field);
  return result;
}
/** @param {DraftRoom} room */
function combatSource(room, payload, ctx) {
  const rules = ctx.ruleSet ?? productionRuleSet();
  if (ctx.actor.role === 'judge' && payload.skillRequestId == null) {
    const supportsSettlement = key => registrationsFor(definition(key, rules), 'record_combat')
      .some(row => row.phases.includes('settlement'));
    const use = declarationUses(room).find(row => activeUse(room, row) && supportsSettlement(animalForUse(room, row, rules)));
    if (use) return { use, animalKey: animalForUse(room, use, rules) };
    const passiveKey = Object.keys(room.current.records.draft.picks).map(playerId => resolveSelectedAbility(room, { playerId }, rules))
      .find(key => key != null && isPassiveAnimal(definition(key, rules)) && supportsSettlement(key));
    return passiveKey ? { animalKey: passiveKey } : null;
  }
  return source(room, payload, ctx, combatType);
}
/** @param {DraftRoom} room */
function checkCombatFields(room, payload, ctx, fields) {
  const selected = combatSource(room, payload, ctx);
  if (ctx.actor.role === 'judge' && payload.skillRequestId == null) return selected;
  if (!fields.lethal) fail('击杀技能登记只接受真实击杀');
  const registration = registrationFor(selected, combatType);
  requireBattleRegistration(registration, room, selected, ctx.actor);
  validateRegistration(registration, fields, room, selected, ctx);
  return selected;
}
const battleFields = rules => ['skillRequestId', 'playerId', 'actorType', 'ownerId', 'subjectId', 'gameRound', 'metric', 'note',
  ...new Set(rules.animals.flatMap(definition => registrationsFor(definition, 'record_skill_battle')
    .flatMap(registration => Object.keys(registration.schema?.properties ?? {}))))];
function requireBattleRegistration(reg, room, selected, actor) {
  if (!reg.actors.includes(actor.role === 'judge' ? 'judge' : 'owner')) fail('不允许此身份登记本项战斗事实', 403);
  if (!reg.phases.includes(room.meta.phase)) fail('当前阶段不能登记本项战斗事实', 409);
  if (reg.when?.subjectRank && room.current.rankings?.[reg.when.subjectRank - 1] !== selected.playerId)
    fail('只能由符合当前名次的主体登记本项战报', 409);
}
/** @param {DraftRoom} room */
function battle(room, payload, ctx, selected) {
  const { playerId, animalKey } = selected;
  if (payload.subjectId != null && payload.subjectId !== playerId) fail('战斗主体与所选技能不一致');
  const gameRound = integer(payload.gameRound, 1, 100, '游戏回合');
  const fields = { skillRequestId: selected.use?.id ?? null, playerId, subjectId: playerId,
    actorType: selected.actorType, ownerId: selected.ownerId, animalKey, gameRound };
  const registration = registrationFor(selected, 'record_skill_battle', payload.metric);
  requireBattleRegistration(registration, room, selected, ctx.actor);
  const properties = registration.schema?.properties ?? {};
  if (Object.hasOwn(properties, 'opponentId')) {
    const opponentId = player(room, payload.opponentId).id;
    if (opponentId === playerId) fail('实际对手不能是技能主体本人');
    fields.opponentId = opponentId;
  }
  for (const key of Object.keys(properties)) if (key !== 'opponentId' && payload[key] !== undefined) fields[key] = payload[key];
  if (registrationsFor(selected.definition, 'record_skill_battle').length > 1) fields.metric = payload.metric;
  return validateRegistration(registration, fields, room, selected, ctx);
}
/** @param {DraftRoom} room */
function damageSource(room, payload, ctx) {
  const command = damageCommandType(ctx.ruleSet, 'report');
  const selected = source(room, payload, ctx, command);
  requireBattleRegistration(registrationFor(selected, command), room, selected, ctx.actor);
  return selected;
}
/** @param {DraftRoom} room */
function damageEntries(room, selected, entries, noTrigger) {
  const registration = selected.definition.registrations?.find(row => row.damageAction === 'report');
  return validateRegistration(registration, { entries, noTrigger }, room, selected).entries;
}

function requireDamagePhase(room) {
  if (room.meta.phase === 'settlement') fail('当前阶段不能新增伤害申报', 409);
}
function requireReviewedDamage(record) {
  if (!['approved', 'rejected', 'withdrawn'].includes(factReviewState(record))) fail('待确认登记请先确认或退回', 409);
}
function damageMeasurements(record) {
  const data = factInput(record);
  return record.claim ? data.entries : data.entries?.map(entry => Object.fromEntries(
    ['id', 'gameRound', 'killerId', 'targetId', 'damage', 'outcome', 'occurrence']
      .filter(key => Object.hasOwn(entry, key)).map(key => [key, clone(entry[key])])));
}

const collections = ['combatEvents', 'combatClaims', 'battleClaims', 'damageClaims'];
/** @param {DraftRoom} room */
function review(room, collection, id) {
  const rows = room.current.records.decisions.reportReviews[collection] ??= [];
  let row = rows.find(value => value.id === id);
  if (!row) { row = { id }; rows.push(row); }
  return row;
}
/** @param {DraftRoom} room */
function findReport(room, collection, id) {
  const row = factRecordFor(room, collection, id);
  if (!row) fail('战斗登记不存在', 404);
  return row;
}
/** @param {DraftRoom} room */
function audit(room, collection, record, ctx, kind) {
  const id = ctx.id(), common = { id, kind, at: ctx.at, actor: actor(ctx) };
  if (record.claim) {
    const previous = clone(record.claim); delete previous.manualHistory;
    (record.claim.manualHistory ??= []).push({ ...clone(common), previous });
  }
  const previousReview = record.review && clone(record.review);
  const previousObservation = observation(room, record);
  record.review = review(room, collection, identity(record));
  if (previousReview) {
    delete previousReview.manualHistory;
    (record.review.manualHistory ??= []).push({ ...clone(common), previous: previousReview });
  }
  if (previousObservation) {
    (record.review.observationHistory ??= []).push({ ...clone(common), previous: previousObservation });
  }
}
/** @param {DraftRoom} room @param {CombatInput} fields @param {string|null} reportId */
function addEvent(room, fields, ctx, reportId = null) {
  const existing = fields.lethal ? factRecordRows(room, 'combatEvents').find(row => eventActive(row)
    && factInput(row).lethal !== false && factInput(row).killerId === fields.killerId
    && factInput(row).victimId === fields.victimId && factGameRound(row) === fields.gameRound) : null;
  const id = existing ? identity(existing) : ctx.id();
  if (existing) audit(room, 'combatEvents', existing, ctx, 'combat_source_added');
  let event = existing?.claim;
  if (!event) {
    const data = existing && factInput(existing);
    event = { id, ...clone(fields), createdAt: existing ? metadata(existing).createdAt ?? ctx.at : ctx.at,
      ...(data && Object.hasOwn(data, 'reportIds') ? { reportIds: clone(data.reportIds) } : {}),
      ...(data && Object.hasOwn(data, 'directRecorded') ? { directRecorded: data.directRecorded } : {}) };
    room.current.records.facts.combatEvents.push(event);
  }
  const decision = review(room, 'combatEvents', id);
  if (ctx.actor.role === 'judge') {
    Object.assign(event, clone(fields));
  }
  if (reportId) {
    event.reportIds ??= []; if (!event.reportIds.includes(reportId)) event.reportIds.push(reportId);
    Object.assign(review(room, 'combatClaims', reportId), { eventId: event.id, status: 'approved', resolvedAt: ctx.at });
  } else Object.assign(event, { directRecorded: true, recordedBy: actor(ctx) });
  return event;
}
/** @param {DraftRoom} room */
function requireReportCapacity(room, type, role) {
  if (type === battleType && factRecordRows(room, 'battleClaims').length >= 200) fail('每局最多保留200条技能战斗登记', 409);
  if (type === combatType && role === 'player' && factRecordRows(room, 'combatClaims').length >= 200) fail('每局最多保留200条击杀登记', 409);
}
/** @param {DraftRoom} room */
function validateCombat(room, payload, ctx) {
  exact(payload, combatFields); const fields = combat(room, payload);
  const selected = checkCombatFields(room, payload, ctx, fields); reportPhase(room, selected, combatType, ctx.ruleSet); note(payload.note);
  if (ctx.actor.role === 'player') {
    const selectedSource = source(room, payload, ctx, combatType);
    const automatic = selectedSource.definition.declare?.acceptance === 'selfRegistered';
    const rows = factRecordRows(room, 'combatClaims');
    if (rows.some(row => (factReviewState(row) === 'pending' || automatic && factReviewState(row) === 'approved')
      && factRequestId(row) === (selectedSource.use?.id ?? null) && factPlayerId(row) === selectedSource.playerId
      && factInput(row).killerId === fields.killerId && factInput(row).victimId === fields.victimId
      && factGameRound(row) === fields.gameRound)) fail('这次击杀已经登记', 409);
    requireReportCapacity(room, combatType, ctx.actor.role);
  }
}
/** @param {DraftRoom} room */
function reportSource(room, record, ctx, allowed) {
  const original = binding(record);
  const selected = source(room, { skillRequestId: factRequestId(record) ?? undefined, playerId: factPlayerId(record),
    actorType: original.actorType, ownerId: original.ownerId }, { ...ctx, actor: { ...ctx.actor, role: 'judge' } }, allowed);
  if (original.actorType != null && (original.actorType !== selected.actorType || original.ownerId !== selected.ownerId))
    fail('战斗登记的技能归属已不一致', 409);
  return selected;
}
/** @param {DraftRoom} room */
function pending(room, payload, collection) {
  const record = findReport(room, collection, payload.reportId);
  if (factReviewState(record) !== 'pending') fail('这条战斗登记已处理', 409);
  bool(payload.approved, '确认结果'); note(payload.note); return record;
}
function requireWithdrawal(record, ctx) {
  if (!live(record)) fail('这条登记已经退回或撤回', 409);
  const original = binding(record), owner = ctx.actor.role === 'player' ? ctx.actor.playerId : null;
  if (owner && (original.actorType === 'god' || factPlayerId(record) !== owner || original.ownerId != null && original.ownerId !== owner
    || factReviewState(record) !== 'pending')) fail('只能撤回自己待确认的登记', 403);
}
/** @param {DraftRoom} room */
function withdrawReport(room, collection, record, ctx) {
  requireWithdrawal(record, ctx);
  Object.assign(review(room, collection, identity(record)), { status: 'withdrawn', withdrawnAt: ctx.at, withdrawnBy: actor(ctx) });
}
/** @param {DraftRoom} room */
function adoptedBattle(room, fields, ctx) {
  return ctx.actor.role === 'judge' ? factRecordRows(room, 'battleClaims').find(row => factReviewState(row) === 'approved'
    && factSource(row)?.authority === 'automatic' && eventActive(row)
    && factGameRound(row) === fields.gameRound && factRequestId(row) === fields.skillRequestId
    && factPlayerId(row) === fields.playerId && binding(row).subjectId === fields.subjectId
    && binding(row).actorType === fields.actorType && binding(row).ownerId === fields.ownerId
    && binding(row).animalKey === fields.animalKey
    && Object.entries(fields).filter(([key]) => !['gameRound', 'skillRequestId', 'playerId', 'subjectId', 'actorType',
      'ownerId', 'animalKey'].includes(key)).every(([key, value]) => isDeepStrictEqual(factInput(row)[key], value))) : null;
}
/** @param {DraftRoom} room */
function matchingBattles(room, fields, registration) {
  return factRecordRows(room, 'battleClaims').filter(row => live(row)
    && factPlayerId(row) === fields.playerId && factRequestId(row) === fields.skillRequestId
    && binding(row).actorType === fields.actorType && binding(row).ownerId === fields.ownerId
    && factInput(row).metric === fields.metric
    && (!registration.schema?.properties?.opponentId || factGameRound(row) === fields.gameRound));
}
/** @param {DraftRoom} room */
function duplicateBattle(room, fields, ignored = null, rules = productionRuleSet()) {
  const registration = registrationFor({ definition: definition(fields.animalKey, rules) }, battleType, fields.metric);
  if (matchingBattles(room, fields, registration).some(row => identity(row) !== ignored))
    fail('本回合已有有效或待确认战斗登记，请先撤回', 409);
}
/** @param {DraftRoom} room */
function combatPatch(room) {
  return { patch: Object.fromEntries(collections.flatMap(collection => [
    ['current.records.facts.' + collection, room.current.records.facts[collection]],
    ['current.records.decisions.reportReviews', room.current.records.decisions.reportReviews],
  ])) };
}
/** @typedef {Pick<import('../records/room-record-types.js').RoomCommandContext, 'actor' | 'ruleSet' | 'projection'>} CombatValidationContext */
/** @param {import('../records/room-record-types.js').DraftCommandCallback<unknown, import('../records/room-record-types.js').RoomCommandInput, CombatValidationContext>} validate
 * @param {import('../records/room-record-types.js').DraftCommandCallback} write */
function command(type, authority, validate, write) {
  return { type, authority, phases, recordPaths: ['current.records.decisions.reportReviews',
     ...collections.map(key => 'current.records.facts.' + key)],
    validate, write(room, payload, ctx) { const work = workRoom(room); write(work, payload, ctx); return combatPatch(work); } };
}
export const PLAYING_COMBAT_COMMANDS = [
  command('record_combat', ['judge', 'player'], validateCombat, (room, payload, ctx) => {
    const fields = combat(room, payload), selected = checkCombatFields(room, payload, ctx, fields);
    if (ctx.actor.role === 'player') {
      const selectedSource = source(room, payload, ctx, combatType);
      const report = { id: ctx.id(), skillRequestId: selectedSource.use?.id ?? null, playerId: selectedSource.playerId, ...fields,
        submittedBy: actor(ctx), note: note(payload.note), createdAt: ctx.at };
      room.current.records.facts.combatClaims.push(report);
      const decision = review(room, 'combatClaims', report.id);
      Object.assign(decision, { status: 'pending', eventId: null, resolvedAt: null, judgeNote: '' });
      if (selectedSource.definition.declare?.acceptance === 'selfRegistered') { decision.automatic = true; addEvent(room, fields, ctx, report.id); }
    } else addEvent(room, fields, ctx);
  }),
  command('resolve_combat_report', ['judge'], (room, payload, ctx) => {
    exact(payload, ['reportId', 'approved', 'note']); const record = pending(room, payload, 'combatClaims');
    const selected = reportSource(room, record, ctx, combatType); reportPhase(room, selected, combatType, ctx.ruleSet);
    const input = factInput(record);
    if (payload.approved) checkCombatFields(room, { ...input, skillRequestId: factRequestId(record) ?? undefined }, ctx,
      combat(room, { ...input, gameRound: factGameRound(record) }));
  }, (room, payload, ctx) => {
    const record = findReport(room, 'combatClaims', payload.reportId), decision = review(room, 'combatClaims', identity(record));
    if (payload.approved) addEvent(room, combat(room, { ...factInput(record), gameRound: factGameRound(record) }), ctx, identity(record));
    else Object.assign(decision, { status: 'rejected', resolvedAt: ctx.at });
    decision.judgeNote = note(payload.note);
  }),
  command('remove_combat_report', ['judge', 'player'], (room, payload, ctx) => {
    exact(payload, ['reportId']); own(room, ctx); requireWithdrawal(findReport(room, 'combatClaims', payload.reportId), ctx);
  }, (room, payload, ctx) => {
    const record = findReport(room, 'combatClaims', payload.reportId), linkedEventId = eventId(record);
    const decision = review(room, 'combatClaims', identity(record));
    const event = factRecordFor(room, 'combatEvents', linkedEventId), input = event?.claim;
    if (event && input?.reportIds?.includes(identity(record))) {
      if (record.claim && event.claim) record.claim.eventSnapshot = clone(event.claim);
      decision.eventSnapshot = { review: clone(event.review), observation: observation(room, event) };
      input.reportIds = input.reportIds.filter(id => id !== identity(record));
      if (!input.reportIds.length && !input.directRecorded) {
        room.current.records.facts.combatEvents = room.current.records.facts.combatEvents.filter(row => row.id !== identity(event));
        if (factSource(event)) Object.assign(review(room, 'combatEvents', identity(event)), { status: 'withdrawn', withdrawnAt: ctx.at, withdrawnBy: actor(ctx) });
        if (!factSource(event)) room.current.records.decisions.reportReviews.combatEvents =
          (room.current.records.decisions.reportReviews.combatEvents ?? []).filter(row => row.id !== identity(event));
      }
    }
    withdrawReport(room, 'combatClaims', record, ctx);
  }),
  command('remove_combat', ['judge'], (room, payload) => {
    exact(payload, ['eventId']); if (!factRecordFor(room, 'combatEvents', payload.eventId)) fail('战斗记录不存在', 404);
  }, (room, payload, ctx) => {
    const event = findReport(room, 'combatEvents', payload.eventId), input = factInput(event);
    let linked = false;
    for (const record of factRecordRows(room, 'combatClaims')) if (factReviewState(record) === 'approved'
      && eventId(record) === identity(event)) {
      linked = true;
      if (record.claim && event.claim) record.claim.eventSnapshot = clone(event.claim);
      Object.assign(review(room, 'combatClaims', identity(record)), { status: 'revoked', eventId: null, revokedAt: ctx.at,
         revokedBy: actor(ctx),
        eventSnapshot: { review: clone(event.review), observation: observation(room, event) } });
    }
    if (!linked || input.directRecorded) {
      const id = ctx.id();
      if (event.claim) room.current.records.facts.combatClaims.push({ ...clone(event.claim), id,
        sourceType: 'directCombatWithdrawal', directEventId: identity(event), eventSnapshot: clone(event.claim) });
      const decision = review(room, 'combatClaims', id);
      Object.assign(decision, { sourceType: 'directCombatWithdrawal', directEventId: identity(event), eventId: null,
        status: 'withdrawn', withdrawnAt: ctx.at, withdrawnBy: actor(ctx),
        eventSnapshot: { review: clone(event.review), observation: observation(room, event) } });
    }
    room.current.records.facts.combatEvents = room.current.records.facts.combatEvents.filter(row => row.id !== identity(event));
    if (factSource(event)) Object.assign(review(room, 'combatEvents', identity(event)), { status: 'withdrawn', withdrawnAt: ctx.at, withdrawnBy: actor(ctx) });
  }),
  command('record_skill_battle', ['judge', 'player'], (room, payload, ctx) => {
    exact(payload, battleFields(ctx.ruleSet ?? productionRuleSet())); const selected = source(room, payload, ctx, battleType); reportPhase(room, selected, battleType, ctx.ruleSet);
    const fields = battle(room, payload, ctx, selected); const adopted = adoptedBattle(room, fields, ctx);
    duplicateBattle(room, fields, adopted ? identity(adopted) : null, ctx.ruleSet); note(payload.note);
    requireReportCapacity(room, battleType, ctx.actor.role);
  }, (room, payload, ctx) => {
    const selected = source(room, payload, ctx, battleType), fields = battle(room, payload, ctx, selected), judge = ctx.actor.role === 'judge';
    const adopted = adoptedBattle(room, fields, ctx);
    if (adopted) {
      audit(room, 'battleClaims', adopted, ctx, 'battle_manual_adoption');
      const input = /** @type {import('../records/fact-record-types.js').BattleClaim} */ ({ id: identity(adopted),
        ...clone(fields), ...(metadata(adopted).createdAt != null ? { createdAt: metadata(adopted).createdAt } : {}),
        ...(metadata(adopted).submittedBy != null ? { submittedBy: clone(metadata(adopted).submittedBy) } : {}) });
      room.current.records.facts.battleClaims.push(input);
      Object.assign(review(room, 'battleClaims', identity(adopted)), { resolvedAt: ctx.at, judgeNote: note(payload.note) });
      return;
    }
    const input = /** @type {import('../records/fact-record-types.js').BattleClaim} */ ({ id: ctx.id(), ...fields,
      actorType: selected.actorType, ownerId: selected.ownerId, submittedBy: actor(ctx), note: note(payload.note), createdAt: ctx.at });
    room.current.records.facts.battleClaims.push(input);
    Object.assign(review(room, 'battleClaims', input.id), { status: judge ? 'approved' : 'pending', resolvedAt: judge ? ctx.at : null, judgeNote: '' });
  }),
  command('resolve_skill_battle', ['judge'], (room, payload, ctx) => {
    exact(payload, ['reportId', 'approved', 'note']); const record = pending(room, payload, 'battleClaims');
    const selected = reportSource(room, record, ctx, battleType); reportPhase(room, selected, battleType, ctx.ruleSet);
    if (payload.approved) duplicateBattle(room, battle(room, { ...factInput(record), gameRound: factGameRound(record), subjectId: binding(record).subjectId }, ctx, selected), identity(record), ctx.ruleSet);
  }, (room, payload, ctx) => {
    const record = findReport(room, 'battleClaims', payload.reportId);
    if (payload.approved) {
      const fields = battle(room, { ...factInput(record), gameRound: factGameRound(record), subjectId: binding(record).subjectId },
        ctx, reportSource(room, record, ctx, battleType));
      if (record.claim) Object.assign(record.claim, fields);
      else room.current.records.facts.battleClaims.push({ id: identity(record), ...fields,
        ...(metadata(record).createdAt != null ? { createdAt: metadata(record).createdAt } : {}),
        ...(metadata(record).updatedAt != null ? { updatedAt: metadata(record).updatedAt } : {}),
        ...(metadata(record).submittedBy != null ? { submittedBy: clone(metadata(record).submittedBy) } : {}) });
    }
    Object.assign(review(room, 'battleClaims', identity(record)), { status: payload.approved ? 'approved' : 'rejected', resolvedAt: ctx.at, judgeNote: note(payload.note) });
  }),
  command('remove_skill_battle', ['judge', 'player'], (room, payload, ctx) => {
    exact(payload, ['reportId']); own(room, ctx); requireWithdrawal(findReport(room, 'battleClaims', payload.reportId), ctx);
  }, (room, payload, ctx) => { withdrawReport(room, 'battleClaims', findReport(room, 'battleClaims', payload.reportId), ctx); }),

];

const damageHandlers = {
  report: [ (room, payload, ctx) => {
    exact(payload, ['skillRequestId', 'playerId', 'actorType', 'ownerId', 'entries', 'noTrigger']);
    requireDamagePhase(room);
    const selected = damageSource(room, payload, ctx), noTrigger = bool(payload.noTrigger ?? false, '无触发确认');
    damageEntries(room, selected, payload.entries ?? (noTrigger ? [] : undefined), noTrigger);
  }, (room, payload, ctx) => {
    const selected = damageSource(room, payload, ctx), noTrigger = payload.noTrigger === true, judge = ctx.actor.role === 'judge';
    const input = { id: ctx.id(), skillRequestId: selected.use?.id ?? null, playerId: selected.playerId,
      actorType: selected.actorType, ownerId: selected.ownerId, noTrigger,
      entries: damageEntries(room, selected, payload.entries ?? [], noTrigger), eventIds: [], submittedBy: actor(ctx), createdAt: ctx.at };
    room.current.records.facts.damageClaims.push(input);
    Object.assign(review(room, 'damageClaims', input.id), { status: judge ? 'approved' : 'pending', resolvedAt: judge ? ctx.at : null, judgeNote: '' });
  }],
  resolve: [ (room, payload, ctx) => {
    exact(payload, ['reportId', 'approved', 'note']); const record = pending(room, payload, 'damageClaims');
    if (room.meta?.phase === 'settlement') fail('当前阶段不能审批伤害申报', 409);
    const input = factInput(record);
    if (payload.approved) damageEntries(room, reportSource(room, record, ctx, damageCommandType(ctx.ruleSet, 'report')), damageMeasurements(record), input.noTrigger);
  }, (room, payload, ctx) => {
    Object.assign(review(room, 'damageClaims', payload.reportId), { status: payload.approved ? 'approved' : 'rejected', resolvedAt: ctx.at, judgeNote: note(payload.note) });
  }],
  revise: [ (room, payload, ctx) => {
    exact(payload, ['reportId', 'reportRevision', 'decision', 'entries', 'noTrigger', 'note']);
    const record = findReport(room, 'damageClaims', payload.reportId);
    requireReviewedDamage(record);
    if (payload.reportRevision !== reportRevision(record) || !Number.isSafeInteger(payload.reportRevision)) fail('反甲登记已更新，请刷新后核对', 409);
    note(payload.note, true);
    if (payload.decision === 'revise') damageEntries(room, reportSource(room, record, ctx, damageCommandType(ctx.ruleSet, 'report')), payload.entries, bool(payload.noTrigger, '无触发确认'));
    else if (payload.decision !== 'withdraw' || payload.entries !== undefined || payload.noTrigger !== undefined) fail('撤回不填写新的伤害事实');
  }, (room, payload, ctx) => {
    const record = findReport(room, 'damageClaims', payload.reportId), decision = review(room, 'damageClaims', identity(record)), input = factInput(record);
    const audit = { id: ctx.id(), decision: payload.decision, actor: actor(ctx), at: ctx.at, note: note(payload.note) };
    const previousRevision = reportRevision(record), previousStatus = factReviewState(record);
    if (!record.claim) {
      const original = binding(record), data = factInput(record);
      const entries = damageMeasurements(record);
      record.claim = { id: identity(record), skillRequestId: factRequestId(record), playerId: factPlayerId(record),
        actorType: original.actorType, ownerId: original.ownerId,
        ...(original.subjectId != null ? { subjectId: original.subjectId } : {}),
        noTrigger: data.noTrigger, entries, eventIds: clone(data.eventIds ?? []),
        ...(Object.hasOwn(data, 'reportRevision') ? { reportRevision: data.reportRevision } : {}),
        ...(metadata(record).createdAt != null ? { createdAt: metadata(record).createdAt } : {}),
        ...(metadata(record).updatedAt != null ? { updatedAt: metadata(record).updatedAt } : {}),
        ...(metadata(record).submittedBy != null ? { submittedBy: clone(metadata(record).submittedBy) } : {}) };
      room.current.records.facts.damageClaims.push(record.claim);
      (decision.observationHistory ??= []).push({ ...clone(audit), previous: observation(room, record) });
    }
    (record.claim.manualRevisionHistory ??= []).push({ ...clone(audit), previous: { entries: clone(record.claim.entries), noTrigger: input.noTrigger } });
    (decision.manualRevisionHistory ??= []).push({ ...clone(audit), previous: { status: previousStatus,
      reportRevision: previousRevision, judgeNote: decision.judgeNote } });
    decision.reportRevision = previousRevision + 1;
    record.claim.updatedAt = ctx.at; decision.resolvedAt = ctx.at; decision.judgeNote = note(payload.note);
    if (payload.decision === 'withdraw') Object.assign(decision, { status: 'withdrawn', withdrawnAt: ctx.at, withdrawnBy: actor(ctx) });
    else {
      Object.assign(record.claim, { entries: damageEntries(room, reportSource(room, record, ctx, damageCommandType(ctx.ruleSet, 'report')), payload.entries, payload.noTrigger), noTrigger: payload.noTrigger });
      decision.status = 'approved';
    }
  }],
};
export function animalDamageCommand(registration, authority) {
  const [validate, write] = damageHandlers[registration.damageAction];
  return command(registration.command, authority, validate, write);
}

// Read-only counterparts: each choice uses the registered command's source and phase gates.
// Approvals validate the actual saved measurement, never a fabricated field value.
export function battleCheck(check) {
  try { return check(); }
  catch (error) { if (error instanceof RoomError && error.status < 500) return null; throw error; }
}
export function* battleFormChoices(room, ctx) {
  const judge = ctx.actor.role === 'judge';
  const players = judge ? room.roster.players : [own(room, ctx)];
  if (judge && battleCheck(() => { reportPhase(room, combatSource(room, {}, ctx), combatType, ctx.ruleSet); return true; })) {
    yield { type: combatType, payload: {}, selected: null, registration: null, form: null };
  }
  const damageType = damageCommandType(ctx.ruleSet, 'report');
  for (const type of [combatType, battleType, damageType].filter(Boolean)) {
    if (!battleCheck(() => { requireReportCapacity(room, type, ctx.actor.role); if (type === damageType) requireDamagePhase(room); return true; })) continue;
    for (const { id: playerId } of players) {
      const candidates = battleCheck(() => sourceCandidates(room, { playerId }, ctx, type)) ?? [];
      for (const selected of candidates) for (const registration of registrationsFor(selected.definition, type)) {
        if (type === combatType && judge && !selected.use) continue; // A judge uses the generic physical event in this case.
        const { use, actorType, ownerId } = selected;
        const payload = { ...(use && { skillRequestId: use.id }), ...(type !== combatType && { playerId, actorType, ownerId }),
          ...(registration.metric && { metric: registration.metric }) };
        if (!battleCheck(() => {
          source(room, payload, ctx, type);
          requireBattleRegistration(registration, room, selected, ctx.actor);
          return true;
        })) continue;
        if (type === battleType && !registration.schema?.properties?.opponentId) {
          const existing = matchingBattles(room, { ...payload, skillRequestId: use?.id ?? null }, registration);
          if (existing.length) continue; // A singleton already has a claim (see the actual report's review/withdraw controls).
        }
        const form = registration.form?.(registrationContext(room, selected, ctx));
        yield { type, payload, selected, registration, form };
      }
    }
  }
}

export function battleRecordSource(room, collection, record, ctx) {
  const type = { combatClaims: combatType, battleClaims: battleType, damageClaims: damageCommandType(ctx.ruleSet, 'report') }[collection];
  return type && battleCheck(() => reportSource(room, record, ctx, type));
}
export function battleDamageRevision(room, record, ctx, decision) {
  return battleCheck(() => {
    requireReviewedDamage(record);
    if (decision === 'revise') reportSource(room, record, ctx, damageCommandType(ctx.ruleSet, 'report'));
    return { reportId: identity(record), reportRevision: reportRevision(record), decision };
  });
}
