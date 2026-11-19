import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { sameRuleFactScope } from '#server/engine/rules/facts/support/manual-facts.mjs';
import { evidenceNeeds } from '#server/engine/rules/adapters/evidence-needs.mjs';

/** @import { PageForm, PageRegistration } from './public-page.js' */
/** @import { ManualField } from '../../rules/declaration-types.js' */

/** @param {Record<string, ManualField>} fields @returns {PageForm} */
function group(fields) {
  return { type: 'object', required: Object.keys(fields).filter(key => !fields[key].optional),
    properties: Object.fromEntries(Object.entries(fields).map(([key, spec]) => [key, field(spec)])) };
}

/** The fact file remains the single source of labels, limits and field choices.
 * @param {ManualField} spec @returns {PageForm} */
function field(spec) {
  const { type, items, fields, label } = spec;
  /** @type {PageForm} */
  let schema;
  switch (type) {
    case 'object':
      schema = group(fields ?? {});
      break;
    case 'array':
      if (!items) throw new TypeError(`Missing array items: ${label}`);
      schema = { type, items: field(items), minItems: spec.minItems ?? 0, maxItems: spec.maxItems ?? 100, uniqueItems: !!spec.unique };
      break;
    case 'playerRecord':
      if (!items) throw new TypeError(`Missing player fields: ${label}`);
      schema = { type: 'object', choicesFrom: 'participants', additionalProperties: field(items) };
      break;
    case 'player': schema = { type: 'string', choicesFrom: 'participants' };
      break;
    case 'enum': schema = { type: 'string', enum: spec.options, ...(spec.optionLabels && { optionLabels: spec.optionLabels }) };
      break;
    case 'integer': case 'number': schema = { type, minimum: spec.min ?? -1_000_000, maximum: spec.max ?? 1_000_000 };
      break;
    case 'text': schema = { type: 'string', minLength: 1, maxLength: spec.maxLength ?? 100 };
      break;
    case 'boolean': schema = { type };
      break;
  }
  if (spec.nullable && typeof schema.type === 'string') schema.type = [schema.type, 'null'];
  return { ...schema, title: label };
}

/** @type {{kind: string, manual: import('../../rules/declaration-types.js').ManualInputDefinition}[]} */
const manuals = FACT_DEFINITIONS.filter(fact => fact.manual);
/** @type {PageForm} */
const note = { type: 'string', title: '说明', maxLength: 500 };
const reason = { ...note, title: '原因', minLength: 1 };

/** @param {import('../../rules/declaration-types.js').ManualInputDefinition} manual
 * @returns {{add: PageForm, edit: PageForm, remove: PageForm}} */
function formsFor(manual) {
  const fields = { key: group(manual.fields.key), value: group(manual.fields.value) };
  return {
    add: { type: 'object', required: ['key', 'value'], properties: { ...fields, note } },
    edit: { type: 'object', required: ['key', 'value', 'note'], properties: { ...fields, note: reason } },
    remove: { type: 'object', required: ['note'], properties: { note: reason } },
  };
}
const definitions = manuals.map(({ kind, manual }) => ({ kind, manual, form: formsFor(manual) }));

/** @param {(type: string, payload?: object) => boolean} offer @returns {PageRegistration[]} */
export function factRegistrations(room, offer, observations = []) {
  if (!offer('record_rule_fact')) return [];
  const { roomId, roomRound, attemptId } = observationScope(room);
  const expectedScope = { roomId, roomRound, attemptId };
  const records = room.current.records.facts.entries.filter(row =>
    row.status !== 'withdrawn' && sameRuleFactScope(row.scope, expectedScope));
  const needs = evidenceNeeds(room).filter(need => !observations.some(row => row.command && row.subject.factKind === need.factKind
    && (!need.requestId || need.requestId === row.subject.useId)
    && Object.entries(need.key).every(([key, value]) => row.subject[key] === value)));
  /** @type {PageRegistration[]} */
  const rows = [];
  for (const { kind: factKind, manual, form } of definitions) {
    const existing = records.filter(row => row.kind === factKind);
    const subject = { factKind }, type = 'record_rule_fact', payload = { kind: factKind, expectedScope };
    const open = needs.filter(need => need.factKind === factKind);
    const keyed = Object.keys(manual.fields.key).length > 0;
    if (keyed || !existing.length && !open.length) rows.push({ id: `fact:${factKind}`, kind: 'fact-record', title: manual.title,
      status: 'available', command: { type, payload }, subject, blocking: null, form: form.add });
    for (const need of open) {
      const record = existing.find(row => Object.keys(manual.fields.key).every(name =>
        JSON.stringify(row.key[name]) === JSON.stringify(need.key[name])));
      if (record) continue; // Correct the existing fact rather than offering a duplicate submission.
      const blocking = need.blocks.some(edge => edge.startsWith(`${room.meta.phase}->`)) ? `待补证：${manual.title}` : null;
      rows.push({ id: `need:${need.id}`, kind: 'fact-record', title: `补证：${manual.title}`, status: 'required',
        command: { type, payload }, subject: { ...subject, ...(need.key.playerId && { playerId: need.key.playerId }),
          ...(need.key.gameRound && { gameRound: need.key.gameRound }), ...(need.requestId && { useId: need.requestId }) },
        blocking, form: form.add, values: { key: need.key } });
    }
    for (const record of existing) {
      const fixed = { factId: record.id, version: record.version, expectedScope };
      const about = { ...subject, ...(record.key.playerId && { playerId: record.key.playerId }),
        ...(record.key.gameRound && { gameRound: record.key.gameRound }) };
      if (offer('revise_rule_fact', fixed)) rows.push({ id: `fact:${record.id}:edit`, kind: 'fact-record', title: `核对：${manual.title}`,
        status: record.status === 'accepted' ? 'completed' : 'required', form: form.edit, values: { key: record.key, value: record.value },
        command: { type: 'revise_rule_fact', payload: fixed }, subject: about, blocking: null });
      if (offer('withdraw_rule_fact', fixed)) rows.push({
        id: `fact:${record.id}:withdraw`, kind: 'fact-record', title: `撤回：${manual.title}`,
        status: 'available', form: form.remove, command: { type: 'withdraw_rule_fact', payload: fixed }, subject: about, blocking: null });
    }
  }
  return structuredClone(rows);
}
