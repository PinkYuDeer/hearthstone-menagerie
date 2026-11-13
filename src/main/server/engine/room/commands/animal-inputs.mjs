import { reject } from '#server/engine/room/authority.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { deriveGrants, animalForUse } from '#server/engine/rules/kernel/grants.mjs';
import { isPassiveAnimal, validateSchemaValue } from '#server/engine/rules/kernel/declarations.mjs';
import { immutable, canonicalText } from '#server/engine/rules/shared/immutable.mjs';

const clone = structuredClone;
const plain = value => value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const active = use => use.status === 'approved' && !use.withdrawn && !use.withdrawnAt && !use.withdrawnWithRequestId
  && !(use.judgeUpdates ?? []).some(update => update.kind === 'withdrawal');
const same = (left, right) => canonicalText(left) === canonicalText(right);
const safeKeys = value => {
  if (Array.isArray(value)) return value.map(safeKeys);
  if (!plain(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !/token|password|secret|credential/i.test(key))
    .map(([key, child]) => [key, safeKeys(child)]));
};
function jsonValue(value, label, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean'
      || typeof value === 'number' && Number.isFinite(value)) return;
  if ((!plain(value) && !Array.isArray(value)) || ancestors.has(value)) reject(`${label}须为普通 JSON 数据`);
  ancestors.add(value);
  for (const child of Object.values(value)) jsonValue(child, label, ancestors);
  ancestors.delete(value);
}
function actorRecord(actor) {
  return Object.fromEntries(['role', 'id', 'playerId', 'name'].filter(key => actor[key] !== undefined)
    .map(key => [key, actor[key]]));
}
function selectedSource(room, payload, ruleSet) {
  const grants = deriveGrants(room, ruleSet).filter(instance => instance.instanceId === payload.instanceId
    && instance.state === 'active' && instance.subject != null);
  if (grants.length !== 1) reject('请选择当前有效且已绑定的能力来源', 409);
  const instance = grants[0], definition = ruleSet.animals.find(animal => animal.key === instance.animalKey);
  if (!definition || definition.status !== 'released') reject('当前能力未加载或未发布', 409);
  if (instance.sourceUseId != null) {
    const grants = (room.current.skills ?? []).filter(use => use.id === instance.sourceUseId && active(use));
    if (grants.length !== 1) reject('能力授予记录不完整或已撤销', 409);
  }
  const uses = (room.current.skills ?? []).filter(use => active(use) && (use.kind ?? use.payload?.mode) !== 'copy'
    && (payload.useId == null || use.id === payload.useId)
    && use.playerId === instance.subject
    && (use.actorType === 'god' ? use.ownerId === instance.owner && instance.origin === 'symbiosis'
      : use.playerId === instance.owner && instance.origin !== 'symbiosis')).filter(use => {
    try { return animalForUse(room, use, ruleSet) === instance.animalKey; } catch { return false; }
  });
  if (uses.length > 1 || payload.useId != null && uses.length !== 1 || !isPassiveAnimal(definition) && uses.length !== 1)
    reject('请选择唯一有效技能声明', 409);
  return { instance, definition, use: uses[0] ?? null };
}
function prepare(room, payload, ctx) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', 'instanceId', 'useId', 'registrationId',
    'participant', 'payload'].includes(key))) reject('能力输入包含无效字段');
  if (typeof payload.instanceId !== 'string' || !payload.instanceId || typeof payload.registrationId !== 'string'
      || !payload.registrationId || payload.useId != null && (typeof payload.useId !== 'string' || !payload.useId))
    reject('请明确指定能力来源与登记项');
  if (!plain(payload.payload)) reject('能力输入须为对象');
  const participant = payload.participant ?? null;
  if (participant != null && (!plain(participant) || Object.keys(participant).some(key => !['id', 'kind'].includes(key))
      || typeof participant.id !== 'string' || !participant.id || typeof participant.kind !== 'string' || !participant.kind))
    reject('参与人坐标无效');
  const ruleSet = ctx.options.ruleSet ?? RULE_SET;
  const { instance, definition, use } = selectedSource(room, payload, ruleSet);
  const registration = definition.registrations?.find(row => row.id === payload.registrationId
    && row.command === 'record_animal_input');
  if (!registration || !registration.phases.includes(room.phase)) reject('当前阶段不支持该登记项', 409);
  const actor = actorRecord(ctx.actor);
  const allowed = registration.actors.some(role => role === 'judge' ? actor.role === 'judge'
    : role === 'owner' ? instance.origin === 'symbiosis' ? actor.role === 'judge' && actor.name === room.god?.name
      : actor.role === 'player' && actor.playerId === instance.owner
      : role === 'audience' && actor.role === 'player');
  if (!allowed) reject('没有权限登记本项能力输入', 403);
  if (actor.role === 'player' && registration.actors.includes('audience') && !registration.authorize
      && actor.playerId !== instance.owner) reject('受众输入必须声明明确权限', 403);
  const context = immutable({ room: safeKeys(room), actor, session: ctx.session ? actorRecord(ctx.session) : null,
    instance, use: use ? safeKeys(use) : null, participant: clone(participant), players: safeKeys(room.players), params: definition.params,
    fail: reject });
  if (registration.authorize && registration.authorize(payload.payload, context) !== true)
    reject('没有权限登记该参与人的输入', 403);
  if (registration.schema) validateSchemaValue(payload.payload, registration.schema);
  const normalized = registration.validate?.(payload.payload, context) ?? payload.payload;
  jsonValue(normalized, '能力输入');
  if (registration.schema) validateSchemaValue(normalized, registration.schema);
  const basis = registration.basis?.(context) ?? null;
  jsonValue(basis, '能力输入依据');
  return { instance, use, participant, basis, payload: normalized, actor };
}

const record = {
  type: 'record_animal_input', authority: ['player', 'judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
  recordPaths: ['current.abilityInputs'],
  validate(room, payload, ctx) { prepare(room, payload, ctx); },
  write(room, payload, ctx) {
    const value = prepare(room, payload, ctx), previous = room.current.abilityInputs ?? [];
    const useId = value.use?.id ?? null;
    const prior = previous.findLast(row => row.instanceId === value.instance.instanceId && row.useId === useId
      && row.registrationId === payload.registrationId && same(row.participant, value.participant) && same(row.scope, ctx.scope));
    const entry = { id: ctx.id(), instanceId: value.instance.instanceId, useId, animalKey: value.instance.animalKey,
      registrationId: payload.registrationId, participant: clone(value.participant), scope: clone(ctx.scope),
      basis: clone(value.basis), payload: clone(value.payload), actor: clone(value.actor), recordedAt: ctx.at,
      supersedesId: prior?.id ?? null };
    return { patch: { 'current.abilityInputs': [...clone(previous), entry] } };
  },
};

export const ANIMAL_INPUT_COMMANDS = [record];
