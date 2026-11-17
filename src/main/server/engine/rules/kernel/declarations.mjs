/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationRoom} DeclarationRoom */
/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationUse} DeclarationUse */
/** One pure declaration boundary: definitions own payloads and policies; records
 * own choices, approvals and history. No synthetic passive use and no derivation. */
import { animalKeyOf, animalDefinitionFor, isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { ANIMAL_ARCHETYPES } from '#server/engine/rules/archetypes.mjs';
import { deriveGrants, animalForUse, approvedCopy, symbiosisWindow } from '#server/engine/rules/kernel/grants.mjs';
import { assertDeclarationAllowed, suppressedRounds } from '#server/engine/rules/kernel/suppression.mjs';
import { contains } from '#server/engine/rules/kernel/windows.mjs';
import { immunityGrants } from '#server/engine/rules/interactions/immunity.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { draftPick, resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import { declarationUses, declarationReview, declarationIsWithdrawn } from '#server/engine/rules/shared/declaration-records.mjs';

export class DeclarationError extends Error {
  constructor(message, status = 400, code = 'invalid_declaration') {
    super(message); this.status = status; this.statusCode = status; this.code = code;
  }
}
const fail = (message, status = 400, code) => { throw new DeclarationError(message, status, code); };
const kindOf = use => use.kind;
const active = (room, use) => !declarationIsWithdrawn(use) && declarationReview(room, use)?.status !== 'rejected';
const sameOwner = (use, owner) => owner.actorType === 'god'
  ? use.actorType === 'god' && use.ownerId === owner.ownerId : use.actorType !== 'god' && use.playerId === owner.playerId;
const plain = value => value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const stageFor = room => ({ pregame: 'pre', playing: 'during', postgame: 'post' })[room.meta?.phase];
export const isPassiveAnimal = definition => definition.activation?.kind === 'passive'
  || ANIMAL_ARCHETYPES[definition.archetype]?.declaration == null;

export function declarationAvailable(definition, { origin, fromRound }) {
  if (!definition.declare?.available) return true;
  const available = definition.declare.available(immutable({ origin, fromRound, params: definition.params }));
  if (typeof available !== 'boolean') throw new TypeError('Declaration availability must return a boolean');
  return available;
}
/** @param {DeclarationRoom} room */
function definitionFor(ruleSet, animalKey, room, ignorePool = false) {
  const definition = ruleSet.animals.find(animal => animal.key === animalKey);
  if (!definition || definition.status !== 'released') fail('该动物未纳入本次发布规则', 409);
  const pool = room.meta?.settings?.allowedAnimalKeys;
  if (!ignorePool && pool && !pool.includes(animalKey)) fail('该动物未纳入本次测试发布池', 409);
  return definition;
}
function schemaValue(value, schema, path = 'payload') {
  if (!schema) return;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const matches = type => type === 'null' ? value === null : type === 'array' ? Array.isArray(value)
    : type === 'object' ? plain(value) : type === 'integer' ? Number.isSafeInteger(value)
      : type === 'number' ? typeof value === 'number' && Number.isFinite(value) : typeof value === type;
  if (schema.type && !types.some(matches)) fail(`${path}类型不符合声明定义`);
  if (schema.enum && !schema.enum.some(item => JSON.stringify(item) === JSON.stringify(value))) fail(`${path}不是允许的选项`);
  if (typeof value === 'number' && (schema.minimum != null && value < schema.minimum || schema.maximum != null && value > schema.maximum)) fail(`${path}超出允许范围`);
  if (typeof value === 'string' && (schema.minLength != null && [...value].length < schema.minLength
    || schema.maxLength != null && [...value].length > schema.maxLength)) fail(`${path}长度不符合要求`);
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems || schema.maxItems != null && value.length > schema.maxItems) fail(`${path}数量不符合要求`);
    if (schema.uniqueItems && new Set(value.map(item => JSON.stringify(item))).size !== value.length) fail(`${path}不能重复`);
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index)) fail(`${path}不能包含缺失元素`);
      if (schema.items) schemaValue(value[index], schema.items, `${path}[${index}]`);
    }
  } else if (plain(value)) {
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) fail(`${path}.${key}为必填字段`);
    for (const [key, item] of Object.entries(value)) {
      const child = schema.properties?.[key];
      if (child) schemaValue(item, child, `${path}.${key}`);
      else if (schema.additionalProperties === false) fail(`${path}.${key}不是本技能声明字段`);
      else if (plain(schema.additionalProperties)) schemaValue(item, schema.additionalProperties, `${path}.${key}`);
    }
  }
}
export function validateSchemaValue(value, schema, path = 'payload') { return schemaValue(value, schema, path); }

/** @param {DeclarationRoom} room
 * @param {DeclarationUse | null} [copy] */
function ignoresPool(ruleSet, room, selectedKey, copy = null) {
  const selected = animalDefinitionFor(selectedKey, ruleSet);
  const donor = copy?.payload?.targetId == null ? null : draftPick(room, copy.payload.targetId);
  return !!selected?.selection?.ignoreBans
    || donor != null && !!animalDefinitionFor(donor, ruleSet)?.selection?.ignoreBans;
}
/** @param {DeclarationRoom} room */
function identity(ruleSet, room, declaration) {
  const god = declaration.actorType === 'god';
  const ownerId = god ? room.roster?.god?.id : declaration.playerId;
  if (god && (!ownerId || declaration.ownerId != null && declaration.ownerId !== ownerId)) fail('共生声明所有者无效', 403);
  if (!god && !room.roster.players?.some(player => player.id === ownerId)) fail('声明选手不存在', 403);
  const selected = god ? room.current?.records?.draft?.godAnimalKey : draftPick(room, ownerId);
  let selectedKey;
  try { selectedKey = animalKeyOf(selected, ruleSet); } catch { fail('请先完成本局动物选择', 409); }
  // A declaration always records its holder's original selected ability.
  if (declaration.animalKey != null) {
    let declaredKey; try { declaredKey = animalKeyOf(declaration.animalKey, ruleSet); } catch { fail('声明动物身份无效'); }
    if (declaredKey !== selectedKey) fail('只能发动自己本局所选动物的技能', 403);
  }
  const selectedSource = { ...declaration, animalKey: selectedKey, ...(god ? { ownerId } : {}) };
  const abilityKey = resolveSelectedAbility(room, selectedSource, ruleSet);
  if (abilityKey == null) fail('能力形态须先由裁判确认', 409);
  const provider = isGrantProvider(abilityKey, ruleSet);
  const kind = declaration.kind ?? (provider ? 'copy' : 'use');
  if (!['use', 'copy'].includes(kind) || kind === 'copy' && !provider) fail('声明类型与本局动物不符');
  const source = { ...declaration, animalKey: selectedKey, kind, ...(god ? { ownerId } : {}) };
  let animalKey = abilityKey, copy = null;
  if (provider && kind === 'use') {
    copy = approvedCopy(room, source, source, ruleSet);
    if (!copy || !active(room, copy)) fail('请先完成合法复制，再发动复制的技能', 409);
    try { animalKey = animalForUse(room, source, ruleSet); } catch (error) { fail(error.message, 409); }
  }
  const definition = definitionFor(ruleSet, animalKey, room, ignoresPool(ruleSet, room, selectedKey, copy));
  if (god && [selectedKey, abilityKey, animalKey]
    .some(key => animalDefinitionFor(key, ruleSet)?.interactions.symbiosis === 'forbidden')) {
    fail('该能力不能经共生授予', 409, 'symbiosis_forbidden');
  }
  const subjectId = god ? room.current.god?.boundPlayerId ?? null : ownerId;
  return { source, god, ownerId, subjectId, animalKey, selectedAnimalKey: selectedKey, kind, definition, provider };
}
function declarationTargets(payload, policy) {
  if (policy?.deferred) return [];
  if (policy?.field) {
    const value = payload[policy.field];
    return value == null ? [] : Array.isArray(value) ? value : [value];
  }
  return Array.isArray(payload.targetIds) ? payload.targetIds : payload.targetId == null ? [] : [payload.targetId];
}
/** @param {DeclarationRoom} room */
function currentWindow(room, ruleSet, id) {
  return id.god ? symbiosisWindow(room, ruleSet.params).from : 1;
}
/** @param {DeclarationRoom} room */
function checkTargets(ruleSet, room, id, payload, targets, declaredBeforeBinding) {
  const policy = id.definition.declare.targets;
  if (!policy.deferred && targets.length !== policy.count) fail(`本次声明须指定${policy.count}名目标`);
  if (new Set(targets).size !== targets.length) fail('声明目标不能重复');
  for (const target of targets) {
    if (!room.roster.players.some(player => player.id === target)) fail('目标选手不存在');
    if (!policy.allowSelf && target === id.subjectId
      && !(id.kind === 'copy' && id.god) && !(id.god && declaredBeforeBinding && policy.onBoundSelf)) fail('本技能必须指定其他选手');
  }
  // Copying is not an animal effect on its donor; its definition has no immunity.
  if (!policy.directed || id.definition.interactions.targeting !== 'bearBlocks' || policy.deferred || !targets.length) return;
  const round = payload.effectiveRound ?? payload.gameRound ?? currentWindow(room, ruleSet, id);
  const immunityWindows = immunityGrants(deriveGrants(room, ruleSet), ruleSet);
  for (const target of targets) if (immunityWindows.some(grant => grant.subject === target && contains(grant.grantWindow, round)))
    fail('目标受到熊的巨型保护，不能成为技能作用目标', 409);
}
/** @param {DeclarationRoom} room */
function ownedUses(room, id, excludeUseId, definitions, suppression) {
  return declarationUses(room).filter(use => use.id !== excludeUseId
    && (suppression?.interruptions?.some(row => row.useId === use.id)
      || declarationReview(room, use)?.interruption?.consumesCharge === true
      || !declarationIsWithdrawn(use) && declarationReview(room, use)?.status !== 'rejected')
    && sameOwner(use, id.source) && kindOf(use) === id.kind).filter(use => {
    try { return animalForUse(room, use, definitions) === id.animalKey; } catch { return false; }
  });
}
/** @param {DeclarationRoom} room */
function checkPreviousTarget(room, id, targets, definitions) {
  if (!id.definition.declare.crossGame.noRepeatTarget || !targets.length) return;
  const previous = (room.games ?? []).find(round => round.number === /** @type {number} */ (room.meta?.gameNumber) - 1);
  if (!previous) return;
  const priorRoom = { ...room, current: previous };
  for (const use of declarationUses(priorRoom)) {
    if (!sameOwner(use, id.source) || declarationReview(priorRoom, use)?.status !== 'approved' || !active(priorRoom, use)) continue;
    let key; try { key = animalForUse(priorRoom, use, definitions); } catch { continue; }
    if (key === id.animalKey && declarationTargets(use.payload ?? {}, id.definition.declare.targets).some(target => targets.includes(target)))
      fail('连续两局不能指定同一名目标选手', 409);
  }
}

/** Accept only trusted room-owned identity envelopes; the room command remains
 * responsible for authenticating who may submit/approve that identity. */
/** @param {DeclarationRoom} room */
export function declarationEligibility(ruleSet, room, declaration, options = {}) {
  const id = identity(ruleSet, room, declaration), policy = id.definition.declare;
  if (isPassiveAnimal(id.definition)) fail('该动物自动生效，不接受人工技能申请', 409, 'passive_declaration');
  if (!policy) throw new TypeError('Animal declaration metadata is missing');
  const origin = id.god ? 'symbiosis' : id.provider && id.kind !== 'copy' ? 'copy' : 'native';
  if (!declarationAvailable(id.definition, { origin, fromRound: currentWindow(room, ruleSet, id) })) {
    fail('该能力在本次授予窗口内没有可用声明时机', 409, 'unavailable_declaration');
  }
  const stage = options.stage ?? stageFor(room);
  if (!policy.stages.includes(stage)) fail('当前阶段不能发动本动物技能', 409);
  const excludeUseId = options.excludeUseId ?? null;
  if (declaration.id != null && declaration.id !== excludeUseId
    && declarationUses(room).some(use => use.id === declaration.id)) fail('声明 ID 已存在', 409);
  const previousUses = ownedUses(room, id, excludeUseId, ruleSet, options.suppression);
  if (previousUses.length >= policy.charges) fail('本局技能声明次数已达上限', 409);
  const suppression = options.suppression;
  if (stage === 'during' && !id.god && id.kind !== 'copy' && suppression
    && suppressedRounds({ windows: suppression.windows ?? [], subjectId: id.subjectId, origin, scope: suppression.scope }).size) {
    if (options.clock?.state !== 'known') fail('请先核对当前实际游戏回合', 409, 'suppression_clock_unresolved');
    assertDeclarationAllowed({ windows: options.suppression.windows, scope: options.suppression.scope,
      subjectId: id.subjectId, actorType: 'player', stage, kind: id.kind,
      declarationRound: options.clock.value.gameRound });
  }
  const context = { params: id.definition.params, players: room.roster.players, room, stage,
    subjectId: id.subjectId, ownerId: id.ownerId, clock: options.clock, ownedUses: immutable(previousUses) };
  policy.requireOpportunity?.(context);
  return { id, policy, stage, excludeUseId, context };
}

/** @param {DeclarationRoom} room */
export function validateDeclaration(ruleSet, room, declaration, options = {}) {
  if (!plain(declaration) || !plain(declaration.payload ?? {})) fail('声明与载荷必须是对象');
  const { id, policy, stage, excludeUseId, context } = declarationEligibility(ruleSet, room, declaration, options);
  let payload = structuredClone(declaration.payload ?? {});
  // mode/copiedAnimalKey are current transport/grant coordinates, not animal input.
  if (Object.hasOwn(payload, 'mode') && payload.mode !== id.kind) fail('载荷声明类型不符');
  delete payload.mode;
  const copied = payload.copiedAnimalKey; delete payload.copiedAnimalKey;
  let copiedKey = null;
  if (copied != null) {
    try { copiedKey = animalKeyOf(copied, ruleSet); } catch { fail('复制动物身份无效'); }
    if (!id.provider) fail('非复制声明不得提交复制动物');
    if (copiedKey !== id.animalKey && id.kind !== 'copy') fail('复制动物与已确认授予不符');
  }
  schemaValue(payload, policy.schema);
  let normalized;
  try { normalized = policy.validate?.(payload, context); }
  catch (error) { if (error instanceof DeclarationError) throw error; fail(error.message); }
  if (plain(normalized)) { payload = structuredClone(normalized); schemaValue(payload, policy.schema); }
  if (id.kind === 'copy') {
    const target = payload.targetId;
    const donor = resolveSelectedAbility(room, { playerId: target }, ruleSet);
    let key; try { key = animalKeyOf(donor, ruleSet); } catch { fail('复制目标尚未选择或确认动物形态', 409); }
    const selectedDonor = draftPick(room, target);
    if (definitionFor(ruleSet, key, room,
      !!animalDefinitionFor(selectedDonor, ruleSet)?.selection?.ignoreBans).interactions.copy === 'forbidden') {
      fail('该动物能力不能被复制');
    }
    if (id.god && animalDefinitionFor(key, ruleSet)?.interactions.symbiosis === 'forbidden') {
      fail('该能力不能经共生授予', 409, 'symbiosis_forbidden');
    }
    if (copied != null && copiedKey !== key) fail('不能伪造复制动物');
    payload.copiedAnimalKey = key;
  } else if (id.provider) { payload.copiedAnimalKey = id.animalKey; }
  const prior = excludeUseId == null ? null : declarationUses(room).find(use => use.id === excludeUseId);
  if (prior && !sameOwner(prior, id.source)) fail('不能更正其他所有者的声明', 403);
  const declaredBeforeBinding = id.god && (prior?.beforeBinding ?? id.subjectId == null);
  const targets = declarationTargets(payload, policy.targets);
  checkTargets(ruleSet, room, id, payload, targets, declaredBeforeBinding);
  checkPreviousTarget(room, id, targets, ruleSet);
  let effectStatus = id.god && id.subjectId == null ? 'awaiting_binding' : 'active';
  let ineffectiveReason = '';
  if (id.god && declaredBeforeBinding && id.subjectId != null && targets.includes(id.subjectId)
    && policy.targets.onBoundSelf === 'ineffective') {
    effectStatus = 'ineffective'; ineffectiveReason = '预先指定的目标后来成为共生者，本项声明不生效';
  }
  return immutable({ record: true, animalKey: id.animalKey, selectedAnimalKey: id.selectedAnimalKey, ownerId: id.ownerId,
    subjectId: id.subjectId, playerId: id.subjectId, kind: id.kind, payload,
    targetIds: id.god && declaredBeforeBinding && policy.targets.onBoundSelf === 'omitSelf'
      ? targets.filter(target => target !== id.subjectId) : targets,
    acceptance: policy.acceptance, declarationPhase: stage, declaredBeforeBinding,
    effectiveFromRound: currentWindow(room, ruleSet, id), effectStatus, ineffectiveReason });
}

/** Legal automatic grants are observable without manufacturing a skills[] row. */
/** @param {DeclarationRoom} room */
export function validatePassiveGrant(ruleSet, room, request) {
  const source = { playerId: request.subjectId ?? request.ownerId, animalKey: request.animalKey,
    ...(request.origin === 'symbiosis' ? { actorType: 'god', ownerId: request.ownerId } : {}) };
  const key = resolveSelectedAbility(room, source, ruleSet);
  if (key == null) fail('能力形态须先由裁判确认', 409);
  const grant = deriveGrants(room, ruleSet).find(grant => grant.animalKey === key
    && grant.owner === request.ownerId && (request.subjectId === undefined || grant.subject === request.subjectId)
    && (request.origin == null || grant.origin === request.origin) && ['active', 'pendingBinding'].includes(grant.state));
  if (!grant) fail('不存在该动物的合法自动授予', 409);
  const copy = grant.sourceUseId == null ? null : declarationUses(room).find(use => use.id === grant.sourceUseId);
  const definition = definitionFor(ruleSet, key, room, ignoresPool(ruleSet, room, grant.selectedAnimalKey, copy));
  if (!isPassiveAnimal(definition)) fail('该动物需要主动声明', 409);
  return immutable({ record: false, animalKey: grant.animalKey, ownerId: grant.owner, subjectId: grant.subject,
    origin: grant.origin, state: grant.state, acceptance: 'auto' });
}
