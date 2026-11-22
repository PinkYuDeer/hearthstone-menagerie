/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
import { reject } from '#server/engine/room/authority.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { deriveGrants, animalForUse } from '#server/engine/rules/kernel/grants.mjs';
import { isPassiveAnimal, validateSchemaValue } from '#server/engine/rules/kernel/declarations.mjs';
import { immutable, canonicalText } from '#server/engine/rules/shared/immutable.mjs';
import { declarationUses, declarationIsActive } from '#server/engine/rules/shared/declaration-records.mjs';

const clone = structuredClone;
const plain = value => value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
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
/** Each active instance can have several real uses; an unqualified command must still name an unambiguous one.
 * @param {DraftRoom} room */
function animalInputSources(room, ruleSet, instanceId = null) {
  const uses = declarationUses(room).filter(use => declarationIsActive(room, use));
  return deriveGrants(room, ruleSet).flatMap(instance => {
    if (instance.state !== 'active' || !instance.subject || instanceId != null && instance.instanceId !== instanceId) return [];
    const definition = ruleSet.animals.find(animal => animal.key === instance.animalKey);
    if (definition?.status !== 'released' || !definition.registrations?.some(row => row.command === 'record_animal_input')) return [];
    if (instance.sourceUseId != null && uses.filter(use => use.id === instance.sourceUseId).length !== 1) return [];
    const matching = uses.filter(use => {
      if (use.kind === 'copy' || use.playerId !== instance.subject) return false;
      if (use.actorType === 'god' ? use.ownerId !== instance.owner || instance.origin !== 'symbiosis'
        : use.playerId !== instance.owner || instance.origin === 'symbiosis') return false;
      try { return animalForUse(room, use, ruleSet) === instance.animalKey; } catch { return false; }
    });
    return (matching.length || !isPassiveAnimal(definition) ? matching : [null]).map(use => ({ instance, definition, use }));
  });
}

/** Prepare this read-only callback boundary once, not once per vote or form field. */
function inputActorContext(room, viewer) {
  const actor = viewer.role === 'observer' ? { role: 'observer' } : actorRecord(viewer);
  const safeRoom = immutable(safeKeys(room));
  return immutable({ room: safeRoom, actor, session: viewer.role === 'observer' ? null : actor,
    players: safeRoom.roster.players, fail: reject });
}

function inputCoordinates(base, source, registration) {
  const context = immutable({ ...base, instance: source.instance, use: source.use ? safeKeys(source.use) : null,
    params: source.definition.params });
  const choices = registration.participants?.(context) ?? [{ participant: null }];
  return choices.map(choice => ({ ...choice, context: immutable({ ...context, participant: choice.participant }) }));
}

/** Authority concerns a person and a coordinate, never the as-yet-unfilled vote or form data. */
function mayRecordInput(registration, context) {
  const { room, actor, instance } = context;
  const allowed = registration.actors.some(role => role === 'judge' ? actor.role === 'judge'
    : role === 'owner' ? instance.origin === 'symbiosis' ? actor.role === 'judge' && actor.name === room.roster?.god?.name
      : actor.role === 'player' && actor.playerId === instance.owner
      : role === 'audience' && actor.role === 'player');
  if (!allowed) return false;
  if (actor.role === 'player' && registration.actors.includes('audience') && !registration.authorize
      && actor.playerId !== instance.owner) return false;
  return !registration.authorize || registration.authorize(context) === true;
}

/** Explicit source IDs cannot be guessed to probe secret grants before settlement, even by a real voter. */
export function visibleInputSource(stage, instance, viewer) {
  return stage === 'settlement' || viewer.role === 'judge' || instance.origin !== 'symbiosis'
    && (viewer.role === 'player' && viewer.playerId === instance.owner
      || instance.selectedAnimalKey === instance.animalKey || instance.origin === 'copy');
}

/** Group the exact coordinates once. References count only this viewer's writable coordinates,
 * never private work someone else can do. The executor requires the revision that offered them. */
export function* animalInputChoices(room, actor, ruleSet, instanceId = null) {
  let base, nextRef = 0;
  for (const source of animalInputSources(room, ruleSet, instanceId)) {
    for (const registration of source.definition.registrations) {
      if (registration.command !== 'record_animal_input' || !registration.phases.includes(room.meta.phase)) continue;
      if (actor.role !== 'judge' && registration.visibility !== 'public' && !registration.actors.includes('audience')
        && !(actor.role === 'player' && source.instance.origin !== 'symbiosis' && actor.playerId === source.instance.owner)) continue;
      base ??= inputActorContext(room, actor);
      const coordinates = inputCoordinates(base, source, registration).map(coordinate => ({ ...coordinate,
        inputRef: mayRecordInput(registration, coordinate.context) ? nextRef++ : null }));
      yield { source, registration, coordinates };
    }
  }
}

/** @param {DraftRoom} room */
function prepare(room, payload, ctx) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', 'instanceId', 'useId', 'registrationId', 'inputRef',
    'participant', 'payload'].includes(key))) reject('能力输入包含无效字段');
  const referenced = Object.hasOwn(payload, 'inputRef');
  const addressValid = referenced
    ? Number.isSafeInteger(payload.inputRef) && payload.inputRef >= 0
      && !Object.hasOwn(payload, 'instanceId') && !Object.hasOwn(payload, 'useId')
    : typeof payload.instanceId === 'string' && payload.instanceId
      && (payload.useId == null || typeof payload.useId === 'string' && payload.useId);
  if (!addressValid || typeof payload.registrationId !== 'string' || !payload.registrationId)
    reject('请明确指定能力来源与登记项');
  if (!plain(payload.payload)) reject('能力输入须为对象');
  const participant = payload.participant ?? null;
  if (participant != null && (!plain(participant) || Object.keys(participant).some(key => !['id', 'kind'].includes(key))
      || typeof participant.id !== 'string' || !participant.id || typeof participant.kind !== 'string' || !participant.kind))
    reject('参与人坐标无效');
  const ruleSet = ctx.options.ruleSet ?? productionRuleSet();
  const groups = [...animalInputChoices(room, ctx.actor, ruleSet, payload.instanceId)].filter(group =>
    group.registration.id === payload.registrationId && (payload.useId == null || group.source.use?.id === payload.useId)
    && (referenced || visibleInputSource(room.meta.phase, group.source.instance, ctx.actor)));
  const matches = groups.flatMap(group => group.coordinates.filter(row => same(row.participant, participant)
    && row.inputRef !== null && (!referenced || row.inputRef === payload.inputRef)).map(row => ({ ...group, context: row.context })));
  if (!groups.length) reject('请选择当前有效且已绑定的能力来源与登记项', 409);
  if (!matches.length) reject('没有权限登记该参与人的输入', 403);
  if (matches.length !== 1) reject('请选择唯一有效技能声明', 409);
  const { source: { instance, use }, registration, context } = matches[0];
  const actor = context.actor;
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
  recordPaths: ['current.records.facts.abilityInputs'],
  /** @param {DraftRoom} room */
  validate(room, payload, ctx) { prepare(room, payload, ctx); },
  /** @param {DraftRoom} room
   * @returns {import('../records/room-record-types.js').DraftCommandResult} */
  write(room, payload, ctx) {
    const value = prepare(room, payload, ctx), previous = room.current.records.facts.abilityInputs ?? [];
    const useId = value.use?.id ?? null;
    const prior = previous.findLast(row => row.instanceId === value.instance.instanceId && row.useId === useId
      && row.registrationId === payload.registrationId && same(row.participant, value.participant) && same(row.scope, ctx.scope));
    const entry = /** @type {import('../records/fact-record-types.js').AbilityInput} */ ({ id: ctx.id(), instanceId: value.instance.instanceId, useId, animalKey: value.instance.animalKey,
      registrationId: payload.registrationId, participant: clone(value.participant), scope: clone(ctx.scope),
      basis: clone(value.basis), payload: clone(value.payload), actor: clone(value.actor), recordedAt: ctx.at,
      supersedesId: prior?.id ?? null });
    return { patch: { 'current.records.facts.abilityInputs': [...clone(previous), entry] } };
  },
};

export const ANIMAL_INPUT_COMMANDS = [record];
