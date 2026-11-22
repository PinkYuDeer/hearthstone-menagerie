import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { RULES_VERSION } from '#server/engine/rules/shared/rule-constants.mjs';
import copyAnimal from '#server/engine/rules/animals/parrot.mjs';
import singleHitAnimal from '#server/engine/rules/animals/viper.mjs';

const definitions = new Map(productionRuleSet().animals.map(definition => [definition.key, definition]));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);
const clone = structuredClone;
const pick = (value, keys) => Object.fromEntries(keys.filter(key => own(value, key)).map(key => [key, clone(value[key])]));
const identity = value => typeof value === 'string' && value.length > 0 || typeof value === 'number' && Number.isFinite(value);
const direct = [['createdAt', 'submittedAt'], ['declarationPhase', 'submittedPhase'],
  ['declaredBeforeBinding', 'beforeBinding'], ['declaredRound', 'submittedGameRound']];
const retired = [['withdrawnAt', 'at'], ['withdrawnBy', 'actor'], ['withdrawalReason', 'reason'], ['withdrawnWithRequestId', 'causeUseId']];
const declarationLeaves = ['playerId', 'ownerId', 'actorType', 'animalKey', 'kind', 'revision', 'sourceUseId',
  ...direct.map(([key]) => key), 'withdrawn', ...retired.map(([key]) => key), 'reusedPregameDeclaration', 'koiRoll'];
const computedLeaves = ['summary', 'targetIds', 'effectStartRound', 'effectStatus', 'awaitingBinding', 'ineffectiveReason', 'runtimeEffectSignature'];

function ability(section, row, label) {
  let key = row.animalKey;
  if (definitions.get(key)?.selection) {
    const ownerId = row.actorType === 'god' ? row.ownerId : row.playerId;
    const form = section.records.draft.abilitySelections?.[ownerId];
    assert.ok(form?.status === 'confirmed' && form.animalKey === key && form.options?.includes(form.chosenAnimalKey),
      label + ' missing original confirmed form');
    key = form.chosenAnimalKey;
  }
  return row.kind !== 'copy' && definitions.get(key)?.grants ? row.payload?.copiedAnimalKey : key;
}
function actualAuditOrReceipt(row) {
  return !!row.acknowledgedAt || !!row.notificationConfirmation || !!row.judgeNotificationConfirmation
    || !!row.executionConfirmed || (row.replies ?? []).length > 0
    || (row.collaboration?.acknowledgements ?? []).length > 0 || (row.collaboration?.completions ?? []).length > 0
    || (row.judgeUpdates ?? []).some(update => !String(update.kind ?? '').startsWith('automatic_'));
}
function sourceLink(section, row, label) {
  const matches = section.skills.filter(candidate => candidate.kind === 'copy'
    && (row.actorType === 'god' ? candidate.actorType === 'god' && candidate.ownerId === row.ownerId
      : candidate.actorType !== 'god' && candidate.playerId === row.playerId)
    && candidate.payload?.copiedAnimalKey === row.payload?.copiedAnimalKey
    && (!candidate.createdAt || !row.createdAt || candidate.createdAt <= row.createdAt));
  if (row.sourceUseId != null) {
    assert.equal(matches.filter(candidate => candidate.id === row.sourceUseId).length, 1, label + ' invalid saved copy FK');
    return row.sourceUseId;
  }
  // A rejected copy grants nothing: when the same copy was declared again and approved, the use comes from that one.
  const granting = matches.length > 1 ? matches.filter(candidate => candidate.status !== 'rejected') : matches;
  assert.equal(granting.length, 1, label + (matches.length ? ' ambiguous_copy_source' : ' missing_copy_source'));
  return granting[0].id;
}
function convertUse(section, row, label) {
  assert.ok(object(row), label + ' must be an object');
  const key = ability(section, row, label), definition = definitions.get(key);
  assert.ok(definition, label + ' has no recorded resolved ability');
  assert.ok(!own(row, 'payload') || object(row.payload), label + ' cannot represent non-object payload');
  const passive = row.kind !== 'copy' && (!definition.declare?.stages?.length || definition.declare?.charges === 0);
  const review = clone(row), payload = clone(row.payload ?? {});
  for (const field of [...declarationLeaves, ...computedLeaves]) delete review[field];
  if (passive) {
    if (actualAuditOrReceipt(row)) review.abilityRef = pick(row, ['playerId', 'ownerId', 'actorType', 'animalKey', 'sourceUseId']);
    delete payload.mode; delete payload.copiedAnimalKey;
    if (own(row, 'payload')) review.payload = payload;
    return { declaration: null, review };
  }
  for (const field of ['actorType', 'ownerId', 'revision', 'withdrawn'])
    assert.ok(!own(row, field) || row[field] !== null, label + ' cannot represent null ' + field);
  const actorType = row.actorType ?? 'player', ownerId = row.ownerId ?? (actorType === 'player' ? row.playerId : undefined);
  assert.ok(['player', 'god'].includes(actorType) && (identity(row.playerId) || actorType === 'god' && row.playerId === null), label + ' missing subject');
  assert.ok(identity(ownerId), label + ' missing owner; do not guess god identity');
  assert.ok(!own(row, 'revision') || Number.isSafeInteger(row.revision) && row.revision >= 0, label + ' invalid revision');
  assert.ok(!own(row, 'withdrawn') || typeof row.withdrawn === 'boolean', label + ' invalid withdrawal');
  const declaration = { id: row.id, playerId: row.playerId, ownerId, actorType, animalKey: row.animalKey, kind: row.kind,
    payload: {}, revision: row.revision ?? 0, withdrawal: { active: row.withdrawn === true } };
  assert.ok(identity(declaration.id) && ['copy', 'use'].includes(declaration.kind), label + ' missing declaration identity');
  for (const [from, to] of direct) if (own(row, from)) declaration[to] = clone(row[from]);
  for (const [from, to] of retired) if (own(row, from)) declaration.withdrawal[to] = clone(row[from]);
  if (own(row, 'automatic')) declaration.origin = row.automatic === true ? 'server' : 'human';
  if (own(row, 'automaticReason')) { declaration.originReason = clone(row.automaticReason); delete review.automaticReason; }
  const schema = row.kind === 'copy' ? definitions.get(copyAnimal.key).declare.schema : definition.declare.schema;
  for (const field of Object.keys(schema.properties)) if (own(payload, field)) {
    declaration.payload[field] = clone(payload[field]); delete payload[field];
  }
  if (own(row.payload ?? {}, 'copiedAnimalKey')) {
    declaration.payload.copiedAnimalKey = clone(row.payload.copiedAnimalKey); delete payload.copiedAnimalKey;
  }
  delete payload.mode;
  // The former single-hit Viper mirror is removable only after proving its input.
  if (key === singleHitAnimal.key && own(payload, 'hits')) {
    assert.ok(Array.isArray(payload.hits) && payload.hits.length === 1, label + ' needs an explicit multi-hit conversion decision');
    const hit = payload.hits[0];
    for (const field of ['gameRound', 'targetRank']) assert.equal(hit[field], declaration.payload[field], label + ' conflicting Viper input');
    if (hit.targetId != null) {
      assert.ok(payload.targetId == null || payload.targetId === hit.targetId, label + ' conflicting Viper J target');
      payload.targetId = hit.targetId;
    }
    delete payload.hits;
  }
  delete payload.dice;
  if (Object.keys(payload).length) review.payload = payload;
  else delete review.payload;
  if (own(row, 'sourceUseId')) declaration.sourceUseId = clone(row.sourceUseId);
  const selected = definitions.get(row.animalKey)?.selection
    ? section.records.draft.abilitySelections?.[ownerId]?.chosenAnimalKey : row.animalKey;
  if (row.kind !== 'copy' && definitions.get(selected)?.grants) declaration.sourceUseId = sourceLink(section, row, label);
  return { declaration, review };
}
function validateExisting(section, label) {
  const existing = section.records.declarations;
  assert.ok(object(existing), label + '.records.declarations must be an object');
  for (const field of ['uses', 'diceRolls'])
    assert.ok(!own(existing, field) || existing[field] === null || Array.isArray(existing[field]), label + ' invalid declarations.' + field);
  const byId = new Map();
  for (const row of existing.uses ?? []) {
    assert.ok(object(row) && identity(row.id) && identity(row.ownerId) && definitions.has(row.animalKey)
      && ['player', 'god'].includes(row.actorType) && ['copy', 'use'].includes(row.kind) && object(row.payload)
      && Number.isSafeInteger(row.revision) && row.revision >= 0 && typeof row.withdrawal?.active === 'boolean', label + ' invalid existing declaration');
    assert.ok(!byId.has(row.id), label + ' duplicate existing declaration id'); byId.set(row.id, row);
  }
  for (const roll of existing.diceRolls ?? []) assert.ok(object(roll) && byId.has(roll.useId)
    && ['server', 'recorded'].includes(roll.authority) && Array.isArray(roll.dice) && roll.dice.length === 2
    && roll.dice.every(n => Number.isSafeInteger(n) && n >= 1 && n <= 6), label + ' invalid existing dice roll');
  assert.ok(!own(section, 'locks'), label + ' has both declarations and legacy dice locks');
  assert.ok(!own(section, 'skills') || Array.isArray(section.skills), label + ' unconverted non-array skills');
  assert.ok(!Array.isArray(section.skills) || !section.skills.some(row => object(row) && (own(row, 'animalKey') || own(row, 'kind'))),
    label + ' has both declarations and legacy declarations');
}

/** Split old skills into authentic S inputs and residual J/Q carriers, without any IO. */
export function convertDeclarationsSection(section, { label = 'section' } = {}) {
  assert.ok(object(section) && object(section.records?.draft), label + ' needs draft records first');
  if (own(section.records, 'declarations')) { validateExisting(section, label); return false; }
  const version = section.records.draft.rulesVersion;
  // Games of older rules versions are frozen archives: the split is lossless (fields today's schema does not name stay
  // in the review carrier) and the version label is kept, so nothing is re-read under the wrong rules.
  assert.ok(version == null || version === RULES_VERSION || /^\d{4}$/.test(version), label + ' unsupported declaration rules version: ' + version);
  const hasSkills = own(section, 'skills'), hasLocks = own(section, 'locks');
  assert.ok(!hasSkills || section.skills === null || Array.isArray(section.skills), label + ' invalid legacy skills');
  assert.ok(!hasLocks || object(section.locks), label + ' cannot represent non-object locks');
  const uses = [], reviews = [], diceRolls = [], byId = new Map();
  for (const [index, row] of (section.skills ?? []).entries()) {
    const result = convertUse(section, row, label + '.skills[' + index + ']');
    if (result.declaration) {
      assert.ok(!byId.has(row.id), label + ' duplicate declaration id');
      uses.push(result.declaration); byId.set(row.id, result.declaration);
    }
    reviews.push(result.review);
  }
  const addRoll = (useId, raw, authority) => {
    assert.ok(object(raw) && Object.keys(raw).every(key => ['dice', 'id', 'rolledAt', 'source'].includes(key)), label + ' unrepresented dice source fields');
    assert.ok(byId.has(useId), label + ' dice has no proven declaration');
    assert.ok(Array.isArray(raw.dice) && raw.dice.length === 2 && raw.dice.every(n => Number.isSafeInteger(n) && n >= 1 && n <= 6), label + ' invalid original dice');
    diceRolls.push({ useId, dice: clone(raw.dice), authority, ...pick(raw, ['id', 'rolledAt', 'source']) });
  };
  for (const [operationId, dice] of Object.entries(section.locks ?? {})) {
    const matching = (section.skills ?? []).filter(row => row.operationId === operationId && byId.has(row.id));
    assert.equal(matching.length, 1, label + ' orphan or ambiguous operation lock');
    addRoll(matching[0].id, { dice, id: operationId, source: 'server' }, 'server');
  }
  for (const row of section.skills ?? []) {
    if (own(row, 'koiRoll') && row.koiRoll === null) throw new TypeError(label + ' cannot represent null koiRoll');
    if (row.koiRoll != null) addRoll(row.id, row.koiRoll, 'server');
    if (own(row.payload ?? {}, 'dice')) {
      assert.ok(Array.isArray(row.payload.dice), label + ' invalid original payload dice');
      const mirrors = diceRolls.some(roll => roll.useId === row.id && roll.authority === 'server' && isDeepStrictEqual(roll.dice, row.payload.dice));
      if (!mirrors) addRoll(row.id, { dice: row.payload.dice, source: 'persisted' }, 'recorded');
    }
  }
  const declarations = {};
  if (hasSkills) declarations.uses = section.skills === null ? null : uses;
  if (hasLocks || Array.isArray(section.skills)) declarations.diceRolls = diceRolls;
  section.records = { ...section.records, declarations };
  if (Array.isArray(section.skills)) section.skills = reviews;
  else if (hasSkills) delete section.skills;
  if (hasLocks) delete section.locks;
  return true;
}
