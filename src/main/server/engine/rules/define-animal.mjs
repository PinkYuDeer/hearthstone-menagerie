/** Pure animal-definition validation and detached immutable presets.
 * Source: architecture §§5,15 / checklist 2.5a, 2026-11-03. */
import { ANIMAL_ARCHETYPES } from '#server/engine/rules/archetypes.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { constraintDefinitionErrors } from '#server/engine/rules/constraints/define.mjs';

export const ANIMAL_STATUSES = Object.freeze(['draft', 'testing', 'released', 'retired']);
export const REGISTRATION_KINDS = Object.freeze([
  'declaration', 'execution', 'battle-record', 'fact-record', 'review', 'settlement',
]);
export const INTERACTION_POLICIES = immutable({
  targeting: ['bearBlocks', 'notDirected'], immunity: ['perRecipient', 'none'],
  reflection: ['flipScore', 'constraint', 'none'], armor: ['perRecipient', 'none'],
  copy: ['allowed', 'forbidden'], symbiosis: ['window', 'forbidden'],
});
const FACETS = ['declare', 'window', 'resolve', 'emit', 'placement', 'intercept', 'finalize', 'grants', 'execution', 'random', 'coverageRequests'];
const FUNCTION_FACETS = ['window', 'resolve', 'emit', 'grants', 'coverageRequests'];
const RECORD_READERS = ['payloadInput', 'decisionPayload', 'decisions', 'resolutions', 'instanceResolutions', 'locks',
  'preparation', 'requiredTimings', 'godEffectState', 'archiveEffectInput', 'effectRound', 'prepareEffect', 'finishEffect',
  'finishedGameRound', 'evaluateBoard', 'binding', 'armorOwner', 'renSurvivorIds', 'skillState', 'eliminationRound', 'isArmorSkill',
  'reviewInputs', 'executionState', 'pendingState', 'registrationInput', 'reviewProof', 'recordFields', 'proofMetadata', 'signaturePath'];
const TYPES = ['null', 'boolean', 'object', 'array', 'number', 'integer', 'string'];
const SCHEMA_KEYS = ['type', 'required', 'properties', 'additionalProperties', 'enum', 'minimum', 'maximum', 'items',
  'title', 'description', 'placeholder', 'minItems', 'maxItems', 'uniqueItems', 'minLength', 'maxLength', 'optionLabels'];
const own = (value, key) => Object.hasOwn(value, key);
const record = value => value !== null && typeof value === 'object'
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const text = value => typeof value === 'string' && value.trim().length > 0;
const factKind = value => typeof value === 'string' && /^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)*$/.test(value);
const strings = value => Array.isArray(value) && Array.from(value).every(text)
  && new Set(value).size === value.length;

function treeErrors(value, path, errors, ancestors = new Set(), functions = true) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean'
    || (functions && typeof value === 'function') || (typeof value === 'number' && Number.isFinite(value))) return;
  if ((!record(value) && !Array.isArray(value)) || ancestors.has(value)) {
    errors.push(`${path} must contain acyclic plain data${functions ? ' or functions' : ''}`); return;
  }
  ancestors.add(value);
  if (Object.getOwnPropertySymbols(value).length) errors.push(`${path} cannot contain symbol keys`);
  if (Array.isArray(value)) Array.from(value).forEach((child, index) => treeErrors(child, `${path}[${index}]`, errors, ancestors, functions));
  else for (const [key, child] of Object.entries(value)) treeErrors(child, `${path}.${key}`, errors, ancestors, functions);
  ancestors.delete(value);
}

function sameValue(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length
    && left.every((child, index) => sameValue(child, right[index]));
  if (record(left) && record(right)) return Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every(key => own(right, key) && sameValue(left[key], right[key]));
  return false;
}

function schemaErrors(schema, path, errors, ancestors = new Set()) {
  if (!record(schema) || ancestors.has(schema)) { errors.push(`${path} must be an acyclic schema object`); return; }
  ancestors.add(schema);
  for (const key of Object.keys(schema)) if (!SCHEMA_KEYS.includes(key)) errors.push(`${path}.${key} is not supported`);
  if (own(schema, 'type')) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.length || new Set(types).size !== types.length || Array.from(types).some(type => !TYPES.includes(type)))
      errors.push(`${path}.type is invalid`);
  }
  if (own(schema, 'required') && !strings(schema.required)) errors.push(`${path}.required must be a unique string array`);
  if (own(schema, 'properties')) {
    if (!record(schema.properties)) errors.push(`${path}.properties must be an object`);
    else for (const [key, child] of Object.entries(schema.properties)) schemaErrors(child, `${path}.properties.${key}`, errors, ancestors);
  }
  if (own(schema, 'additionalProperties') && typeof schema.additionalProperties !== 'boolean')
    schemaErrors(schema.additionalProperties, `${path}.additionalProperties`, errors, ancestors);
  for (const key of ['minimum', 'maximum']) if (own(schema, key)
    && (typeof schema[key] !== 'number' || !Number.isFinite(schema[key]))) errors.push(`${path}.${key} must be finite`);
  if (schema.minimum > schema.maximum) errors.push(`${path}.minimum cannot exceed maximum`);
  for (const key of ['title', 'description', 'placeholder']) if (own(schema, key) && !text(schema[key])) errors.push(`${path}.${key} must be text`);
  for (const key of ['minItems', 'maxItems', 'minLength', 'maxLength']) if (own(schema, key)
    && (!Number.isSafeInteger(schema[key]) || schema[key] < 0)) errors.push(`${path}.${key} must be a nonnegative integer`);
  for (const [min, max] of [['minItems', 'maxItems'], ['minLength', 'maxLength']])
    if (schema[min] > schema[max]) errors.push(`${path}.${min} cannot exceed ${max}`);
  if (own(schema, 'uniqueItems') && typeof schema.uniqueItems !== 'boolean') errors.push(`${path}.uniqueItems must be boolean`);
  if (own(schema, 'items')) schemaErrors(schema.items, `${path}.items`, errors, ancestors);
  if (own(schema, 'enum')) {
    if (!Array.isArray(schema.enum) || !schema.enum.length) errors.push(`${path}.enum must be a nonempty array`);
    else {
      const invalid = []; treeErrors(schema.enum, `${path}.enum`, invalid, new Set(), false);
      errors.push(...invalid);
      if (!invalid.length && schema.enum.some((value, index) => schema.enum.slice(0, index).some(other => sameValue(value, other))))
        errors.push(`${path}.enum cannot contain duplicate values`);
    }
  }
  // Display labels for enum values; only listed options can be labelled.
  if (own(schema, 'optionLabels') && (!record(schema.optionLabels) || !Array.isArray(schema.enum)
    || Object.entries(schema.optionLabels).some(([key, label]) => !text(label)
      || !schema.enum.some(value => String(value) === key)))) errors.push(`${path}.optionLabels must label enum options with text`);
  ancestors.delete(schema);
}

function matchesType(value, type) {
  if (type === 'null') return value === null;
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return record(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'integer') return Number.isInteger(value);
  return typeof value === type;
}

function parameterErrors(value, schema, path, errors) {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (own(schema, 'type') && !types.some(type => matchesType(value, type))) {
    errors.push(`${path} has an invalid type`); return;
  }
  if (schema.enum && !schema.enum.some(candidate => sameValue(value, candidate))) errors.push(`${path} is not in enum`);
  if (typeof value === 'number') {
    if (own(schema, 'minimum') && value < schema.minimum) errors.push(`${path} is below minimum`);
    if (own(schema, 'maximum') && value > schema.maximum) errors.push(`${path} exceeds maximum`);
  }
  if (Array.isArray(value) && schema.items)
    value.forEach((child, index) => parameterErrors(child, schema.items, `${path}[${index}]`, errors));
  if (!record(value)) return;
  for (const key of schema.required ?? []) if (!own(value, key)) errors.push(`${path}.${key} is required`);
  for (const [key, child] of Object.entries(value)) {
    if (own(schema.properties ?? {}, key)) parameterErrors(child, schema.properties[key], `${path}.${key}`, errors);
    else if (schema.additionalProperties === false) errors.push(`${path}.${key} is not allowed`);
    else if (record(schema.additionalProperties)) parameterErrors(child, schema.additionalProperties, `${path}.${key}`, errors);
  }
}

function declarationErrors(declare, archetype, errors) {
  if (!record(declare)) { errors.push('declare must be an object'); return; }
  const passive = archetype.declaration == null;
  const stages = own(declare, 'stages') ? declare.stages : archetype.declaration?.stages;
  const charges = own(declare, 'charges') ? declare.charges : archetype.declaration?.charges;
  if (!strings(stages) || (passive ? stages.length !== 0 : !stages.length
      || stages.some(stage => !archetype.declaration?.stages.includes(stage)))) errors.push('declare.stages are incompatible with archetype');
  if (!Number.isSafeInteger(charges) || (passive ? charges !== 0 : charges < 1)) errors.push('declare.charges are incompatible with archetype');
  if (own(declare, 'acceptance') && !['auto', 'judge', 'selfRegistered'].includes(declare.acceptance)) errors.push('declare.acceptance is invalid');
  if (passive && (declare.acceptance !== 'auto' || declare.targets?.count !== 0
      || declare.schema?.type !== 'object' || declare.schema?.additionalProperties !== false
      || Object.keys(declare.schema?.properties ?? {}).length)) errors.push('passive declaration metadata cannot accept a request');
  if (own(declare, 'targets') && !record(declare.targets)) errors.push('declare.targets must be an object');
  if (record(declare.targets)) {
    for (const key of ['allowSelf', 'directed', 'deferred']) if (own(declare.targets, key) && typeof declare.targets[key] !== 'boolean')
      errors.push(`declare.targets.${key} must be boolean`);
    if (own(declare.targets, 'count') && (!Number.isSafeInteger(declare.targets.count) || declare.targets.count < 0)) errors.push('declare.targets.count is invalid');
    if (own(declare.targets, 'field') && !text(declare.targets.field)) errors.push('declare.targets.field must be text');
    if (own(declare.targets, 'onBoundSelf') && !['ineffective', 'omitSelf'].includes(declare.targets.onBoundSelf)) errors.push('declare.targets.onBoundSelf is invalid');
  }
  if (own(declare, 'crossGame') && (!record(declare.crossGame) || typeof declare.crossGame.noRepeatTarget !== 'boolean')) errors.push('declare.crossGame.noRepeatTarget must be boolean');
  if (own(declare, 'validate') && typeof declare.validate !== 'function') errors.push('declare.validate must be a function');
  for (const slot of ['available', 'requireOpportunity']) if (own(declare, slot) && (typeof declare[slot] !== 'function'
    || Object.prototype.toString.call(declare[slot]) !== '[object Function]')) {
    errors.push(`declare.${slot} must be a synchronous function`);
  }
  if (own(declare, 'schema')) schemaErrors(declare.schema, 'declare.schema', errors);
}

function facetErrors(definition, archetype, errors) {
  for (const facet of FACETS) if (own(definition, facet) && !archetype.allowedFacets.includes(facet)
      && !(facet === 'declare' && archetype.declaration == null)) errors.push(`${facet} is incompatible with ${definition.archetype}`);
  for (const facet of archetype.requiredFacets) if (facet !== 'declare' && !own(definition, facet)) errors.push(`${facet} is required`);
  for (const facet of FUNCTION_FACETS) if (own(definition, facet) && typeof definition[facet] !== 'function')
    errors.push(`${facet} must be a function`);
  for (const facet of ['placement', 'intercept', 'finalize', 'execution', 'random'])
    if (own(definition, facet) && !record(definition[facet])) errors.push(`${facet} must be an object`);
  for (const [facet, slots] of Object.entries({ placement: ['placement'], intercept: ['immunity', 'reflection', 'armor'], finalize: ['share'] })) {
    const hook = definition[facet];
    if (!record(hook)) continue;
    if (!slots.includes(hook.slot)) errors.push(`${facet}.slot is unknown`);
    if (typeof hook.apply !== 'function') errors.push(`${facet}.apply must be a function`);
    if (facet === 'intercept' && typeof hook.target !== 'function') errors.push('intercept.target must be a function');
    for (const key of Object.keys(hook)) if (!['slot', 'apply', ...(facet === 'intercept' ? ['target'] : [])].includes(key))
      errors.push(`${facet}.${key} is not supported`);
  }
  if (archetype.declaration || own(definition, 'declare')) declarationErrors(own(definition, 'declare') ? definition.declare : {}, archetype, errors);
  if (record(definition.random)) {
    if (!Number.isSafeInteger(definition.random.dice) || definition.random.dice < 1) errors.push('random.dice must be a positive integer');
    for (const field of ['minimum', 'maximum']) if (own(definition.random, field)
      && !Number.isSafeInteger(definition.random[field])) errors.push(`random.${field} must be an integer`);
    if (definition.random.minimum > definition.random.maximum) errors.push('random.minimum cannot exceed maximum');
  }
  if (record(definition.execution) && own(definition.execution, 'obligations')
    && typeof definition.execution.obligations !== 'function') errors.push('execution.obligations must be a function');
}

// 登记能力只声明谁在何时登记什么；页面待办与事实存在性由各自装配层生成。
function registrationErrors(registrations, errors) {
  if (!Array.isArray(registrations)) {
    errors.push('registrations must be an array');
    return;
  }
  const ids = new Set();
  const fields = ['id', 'kind', 'actors', 'phases', 'command', 'factKind', 'metric', 'obligationSlot', 'schema', 'when',
    'validate', 'authorize', 'participants', 'form', 'basis', 'visibility',
    'observe', 'decisionAudit', 'targetConfirmationAudit', 'reviewCategory', 'damageAction', 'demoCompanionAction'];
  for (const [index, registration] of registrations.entries()) {
    const path = `registrations[${index}]`;
    if (!record(registration)) {
      errors.push(`${path} must be an object`);
      continue;
    }
    if (Object.keys(registration).some(key => !fields.includes(key))) errors.push(`${path} has an unsupported field`);
    if (!text(registration.id) || ids.has(registration.id)) errors.push(`${path}.id must be nonempty and unique`);
    ids.add(registration.id);
    if (!REGISTRATION_KINDS.includes(registration.kind)) errors.push(`${path}.kind is unknown`);
    if (!strings(registration.actors) || !registration.actors.length
      || registration.actors.some(actor => !['owner', 'judge', 'audience'].includes(actor))) errors.push(`${path}.actors are invalid`);
    if (!strings(registration.phases) || !registration.phases.length
      || registration.phases.some(phase => !['pregame', 'playing', 'postgame', 'settlement'].includes(phase))) {
      errors.push(`${path}.phases are invalid`);
    }
    if (typeof registration.command !== 'string' || !/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(registration.command)) {
      errors.push(`${path}.command must name one command`);
    }
    if (own(registration, 'factKind') && !factKind(registration.factKind)) errors.push(`${path}.factKind is invalid`);
    for (const key of ['metric', 'obligationSlot', 'decisionAudit', 'targetConfirmationAudit', 'reviewCategory']) {
      if (own(registration, key) && !text(registration[key])) errors.push(`${path}.${key} must be text`);
    }
    if (own(registration, 'schema')) schemaErrors(registration.schema, `${path}.schema`, errors);
    if (own(registration, 'validate') && typeof registration.validate !== 'function') {
      errors.push(`${path}.validate must be a function`);
    }
    const executable = ['observe', 'decisionAudit', 'targetConfirmationAudit', 'reviewCategory', 'damageAction'];
    if (executable.filter(key => own(registration, key)).length > 1) errors.push(`${path} may define only one room command handler`);
    if (own(registration, 'observe') && !factKind(registration.factKind)) errors.push(`${path}.observe requires a fact kind`);
    if ((registration.decisionAudit || registration.targetConfirmationAudit) && typeof registration.validate !== 'function')
      errors.push(`${path} requires a command validator`);
    if (own(registration, 'damageAction') && !['report', 'resolve', 'revise'].includes(registration.damageAction))
      errors.push(`${path}.damageAction is invalid`);
    if (own(registration, 'demoCompanionAction') && typeof registration.demoCompanionAction !== 'boolean')
      errors.push(`${path}.demoCompanionAction must be boolean`);
    for (const slot of ['authorize', 'participants', 'form', 'basis', 'observe']) if (own(registration, slot)) {
      if (typeof registration[slot] !== 'function'
        || Object.prototype.toString.call(registration[slot]) !== '[object Function]')
        errors.push(`${path}.${slot} must be a synchronous function`);
    }
    if (own(registration, 'visibility') && !['public', 'owner_private', 'judge'].includes(registration.visibility))
      errors.push(`${path}.visibility is invalid`);
    if (own(registration, 'when')) {
      const when = registration.when;
      if (!record(when) || !Object.keys(when).length
        || Object.keys(when).some(key => !['activationFromAfter', 'subjectRank'].includes(key))) {
        errors.push(`${path}.when is invalid`);
      } else {
        if (own(when, 'activationFromAfter') && (!Number.isSafeInteger(when.activationFromAfter)
          || when.activationFromAfter < 1 || when.activationFromAfter > 100)) errors.push(`${path}.when.activationFromAfter is invalid`);
        if (own(when, 'subjectRank') && (!Number.isSafeInteger(when.subjectRank)
          || when.subjectRank < 1 || when.subjectRank > 8)) errors.push(`${path}.when.subjectRank is invalid`);
      }
    }
  }
}

function demoErrors(demo, errors) {
  if (!record(demo)) { errors.push('demo must be an object'); return; }
  const slots = ['opening', 'declarations', 'plans', 'lesson'];
  for (const [slot, value] of Object.entries(demo)) {
    const path = `demo.${slot}`;
    if (!slots.includes(slot)) { errors.push(`${path} is not supported`); continue; }
    if (slot === 'declarations' || slot === 'plans') {
      if (typeof value !== 'function') errors.push(`${path} must be a function`);
      continue;
    }
    if (slot === 'lesson' && typeof value === 'function') continue;
    if (!record(value) && !Array.isArray(value)) errors.push(`${path} must contain plain data`);
    else treeErrors(value, path, errors, new Set(), false);
  }
}

function achievementErrors(achievements, errors) {
  if (!record(achievements)) { errors.push('achievements must be an object'); return; }
  const slots = ['definitions', 'roundOrder', 'perRound', 'forUse'];
  if (Object.keys(achievements).some(key => !slots.includes(key))) errors.push('achievements has an unsupported field');
  if (!Array.isArray(achievements.definitions)) errors.push('achievements.definitions must be an array');
  else {
    const ids = new Set(), orders = new Set();
    for (const [index, definition] of Array.from(achievements.definitions).entries()) {
      const path = `achievements.definitions[${index}]`;
      if (!record(definition)) { errors.push(`${path} must be an object`); continue; }
      if (Object.keys(definition).some(key => !['id', 'title', 'description', 'order'].includes(key))) {
        errors.push(`${path} has an unsupported field`);
      }
      for (const field of ['id', 'title', 'description']) if (!text(definition[field])) errors.push(`${path}.${field} must be text`);
      if (ids.has(definition.id)) errors.push(`${path}.id must be unique`);
      ids.add(definition.id);
      if (!Number.isSafeInteger(definition.order) || definition.order < 1) errors.push(`${path}.order must be a positive safe integer`);
      if (orders.has(definition.order)) errors.push(`${path}.order must be unique`);
      orders.add(definition.order);
    }
  }
  if (own(achievements, 'roundOrder') && (!Number.isSafeInteger(achievements.roundOrder) || achievements.roundOrder < 1)) {
    errors.push('achievements.roundOrder must be a positive safe integer');
  }
  for (const slot of ['perRound', 'forUse']) if (own(achievements, slot)) {
    const callback = achievements[slot];
    if (typeof callback !== 'function' || Object.prototype.toString.call(callback) !== '[object Function]') {
      errors.push(`achievements.${slot} must be a synchronous function`);
    }
  }
}

/** Syntax and local semantics only. Fact existence/source registration belongs to registry. */
export function animalDefinitionErrors(definition) {
  const errors = [];
  if (!record(definition)) return ['Animal definition must be an object'];
  treeErrors(definition, 'definition', errors);
  if (errors.length) return errors;
  for (const field of ['key', 'archetype', 'status', 'uses', 'interactions', 'params', 'paramsSchema', 'present'])
    if (!own(definition, field)) errors.push(`${field} is required`);
  if (typeof definition.key !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(definition.key)) errors.push('key must be a stable animal key');
  if (!ANIMAL_STATUSES.includes(definition.status)) errors.push('status is invalid');
  if (own(definition, 'draft')) {
    if (!record(definition.draft) || Object.keys(definition.draft).some(key => !['firstGameDrawable', 'godCanSharePick'].includes(key))) {
      errors.push('draft must contain supported boolean policies');
    } else for (const [key, value] of Object.entries(definition.draft)) {
      if (typeof value !== 'boolean') errors.push(`draft.${key} must be boolean`);
    }
  }
  if (own(definition, 'copyProvider') && (definition.copyProvider !== true || typeof definition.grants !== 'function')) {
    errors.push('copyProvider must be true with a grants capability');
  }
  if (own(definition, 'selection')) {
    const selection = definition.selection;
    if (!record(selection) || Object.keys(selection).some(key => !['count', 'excludeSelf', 'ignoreBans'].includes(key))) {
      errors.push('selection must contain supported selection policies');
    } else {
      if (!Number.isSafeInteger(selection.count) || selection.count < 1) errors.push('selection.count must be a positive safe integer');
      for (const field of ['excludeSelf', 'ignoreBans'])
        if (typeof selection[field] !== 'boolean') errors.push(`selection.${field} must be boolean`);
    }
  }
  if (own(definition, 'suppression')) {
    const suppression = definition.suppression;
    if (!record(suppression) || !Object.keys(suppression).length
      || Object.keys(suppression).some(key => !['rule', 'observations', 'announce'].includes(key))) {
      errors.push('suppression must contain supported suppression policies');
    } else {
      if (own(suppression, 'rule') && (!factKind(suppression.rule)
        || !definition.constraints?.some(constraint => constraint.rule === suppression.rule))) {
        errors.push('suppression.rule must name an owned constraint');
      }
      if (own(suppression, 'announce') && (suppression.announce !== 'declaration' || !own(suppression, 'rule'))) {
        errors.push('suppression.announce must be declaration with an owned rule');
      }
      if (own(suppression, 'observations')) {
        const observations = suppression.observations;
        if (!Array.isArray(observations) || !observations.length || Array.from(observations).some(observation =>
          !record(observation) || Object.keys(observation).some(key => !['kind', 'subjectField'].includes(key))
          || !factKind(observation.kind) || !definition.uses?.includes(observation.kind)
          || typeof observation.subjectField !== 'string' || !/^[a-z][a-zA-Z0-9]*$/.test(observation.subjectField))
          || new Set(observations.map(observation => observation.kind)).size !== observations.length) {
          errors.push('suppression.observations must name unique declared facts and subject fields');
        }
      }
    }
  }
  if (!Array.isArray(definition.uses) || !Array.from(definition.uses).every(factKind)
    || new Set(definition.uses).size !== definition.uses.length) errors.push('uses must be a unique fact-kind array');
  if (!record(definition.interactions)) errors.push('interactions must explicitly declare all six policies');
  else {
    for (const [key, allowed] of Object.entries(INTERACTION_POLICIES))
      if (!own(definition.interactions, key) || !allowed.includes(definition.interactions[key])) errors.push(`interactions.${key} is missing or invalid`);
    for (const key of Object.keys(definition.interactions)) if (!own(INTERACTION_POLICIES, key)) errors.push(`interactions.${key} is unknown`);
  }
  const schemaIssues = [];
  schemaErrors(definition.paramsSchema, 'paramsSchema', schemaIssues); errors.push(...schemaIssues);
  if (!record(definition.params)) errors.push('params must be an object');
  else {
    const dataIssues = []; treeErrors(definition.params, 'params', dataIssues, new Set(), false); errors.push(...dataIssues);
    if (!schemaIssues.length && !dataIssues.length) parameterErrors(definition.params, definition.paramsSchema, 'params', errors);
  }
  const archetype = own(ANIMAL_ARCHETYPES, definition.archetype) ? ANIMAL_ARCHETYPES[definition.archetype] : null;
  if (!archetype) errors.push('archetype is unknown');
  else {
    if (!archetype.implemented) errors.push(`archetype ${definition.archetype} is not implemented`);
    facetErrors(definition, archetype, errors);
  }
  if (own(definition, 'constraints')) {
    if (!Array.isArray(definition.constraints)) errors.push('constraints must be an array');
    else for (const [index, constraint] of Array.from(definition.constraints).entries()) {
      errors.push(...constraintDefinitionErrors(constraint).map(error => `constraints[${index}]: ${error}`));
    }
  }
  if (own(definition, 'registrations')) registrationErrors(definition.registrations, errors);
  if (own(definition, 'demo')) demoErrors(definition.demo, errors);
  if (own(definition, 'achievements')) achievementErrors(definition.achievements, errors);
  if (own(definition, 'records')) {
    if (!record(definition.records)) errors.push('records must be a function map');
    else for (const [name, reader] of Object.entries(definition.records)) {
      if (!RECORD_READERS.includes(name) || typeof reader !== 'function') errors.push(`records.${name} must name a supported reader function`);
    }
  }
  const present = definition.present;
  if (!record(present)) errors.push('present must be an object');
  else {
    if (!text(present.catalogKey)) errors.push('present.catalogKey is required');
    if (!own(present, 'formKey') || !(text(present.formKey) || (present.formKey === null && !archetype?.declaration)))
      errors.push('present.formKey must identify a form, or be null for a passive');
    if (!record(present.texts) || Object.entries(present.texts).some(([key, value]) => !text(key)
      || !(typeof value === 'string' || typeof value === 'function'))) errors.push('present.texts must contain text or template functions');
  }
  return errors;
}

export function validateAnimalDefinition(definition) {
  const errors = animalDefinitionErrors(definition);
  if (errors.length) throw Object.assign(new TypeError(`Invalid animal definition: ${errors.join('; ')}`),
    { code: 'animal_definition', errors });
  return definition;
}

/**
 * No facet is executed, registered globally, or added to the caller's object.
 * @param {import('./declaration-types.js').AnimalDefinition} definition
 */
export function defineAnimal(definition) {
  validateAnimalDefinition(definition);
  const archetype = ANIMAL_ARCHETYPES[definition.archetype];
  const normalized = { ...definition, draft: { firstGameDrawable: true, ...definition.draft } };
  if (archetype.declaration) normalized.declare = { ...archetype.declaration, ...definition.declare };
  return immutable(normalized);
}
