/** One animal-declared input per actual source, use and eligible participant. */
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';
import { sameObservationScope, observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { animalInputChoices, visibleInputSource } from '#server/engine/room/commands/animal-inputs.mjs';

const type = 'record_animal_input';
const inputStages = new Set(['pregame', 'playing', 'postgame', 'settlement']);
const same = (a, b) => canonicalText(a) === canonicalText(b);

function currentAnswer(records, registration, coordinate, fixed) {
  const basis = registration.basis?.(coordinate.context) ?? null;
  const options = coordinate.alternatives ?? [registration.id];
  const latest = records.findLast(row => row.instanceId === fixed.instanceId && row.useId === fixed.useId
    && row.animalKey === coordinate.context.instance.animalKey && options.includes(row.registrationId)
    && same(row.participant, fixed.participant) && same(row.basis, basis));
  return latest?.registrationId === registration.id ? latest : null;
}

/** @param {import('./public-page.js').PageViewer} viewer
 * @param {(type:string,payload?:object)=>boolean} offer
 * @returns {import('./public-page.js').PageRegistration[]} */
export function inputRegistrations(room, viewer, offer, options = {}) {
  const stage = room.meta.phase;
  if (!inputStages.has(stage)) return [];
  const scope = observationScope(room);
  const records = room.current.records.facts.abilityInputs.filter(row => sameObservationScope(scope, row.scope));
  /** @type {import('./public-page.js').PageRegistration[]} */
  const rows = [];
  let ballot = 0;
  for (const { source, registration: reg, coordinates } of animalInputChoices(room, viewer, options.ruleSet ?? productionRuleSet())) {
    const { definition, instance, use } = source;
    const owner = instance.origin !== 'symbiosis' && viewer.role === 'player' && viewer.playerId === instance.owner;
    const publicInput = reg.visibility === 'public' && (visibleInputSource(stage, instance, viewer)
      || reg.actors.includes('audience') && coordinates.some(choice => choice.inputRef !== null));
    const visible = viewer.role === 'judge' || publicInput || reg.visibility === 'owner_private' && owner;
    const concealSource = viewer.role !== 'judge' && reg.actors.includes('audience');
    const useId = use?.id ?? null;
    // Count only visible forms. A row ID must not reveal how many other private inputs were withheld.
    if (!visible && !coordinates.some(choice => choice.inputRef !== null)) continue;
    if (!coordinates.length) continue;
    const groupId = concealSource ? ballot++ : [instance.instanceId, useId];
    for (const coordinate of coordinates) {
      const { participant, context, inputRef } = coordinate;
      const fixed = { instanceId: instance.instanceId, registrationId: reg.id, useId, participant };
      const address = concealSource ? { inputRef, registrationId: reg.id, participant } : fixed;
      const writable = inputRef !== null && offer(type, address);
      if (!writable && !visible) continue;
      const record = currentAnswer(records, reg, coordinate, fixed);
      const subject = { playerId: instance.subject, ...(participant && { participant }),
        ...(!concealSource && { animalKey: definition.key, ...(use && { useId: use.id }) }) };
      const schema = reg.form?.(context) ?? reg.schema;
      const title = schema.title ?? definition.catalog.skill;
      const blocking = record ? null : coordinate.blocking ?? null;
      rows.push({ id: `input:${JSON.stringify([groupId, reg.id, participant?.kind, participant?.id])}`,
        kind: reg.kind, title, subject, blocking,
        status: record ? 'completed' : !writable ? 'waiting' : blocking && !coordinate.alternatives ? 'required' : 'available',
        command: writable ? { type, payload: address } : null,
        form: { type: 'object', required: ['payload'], additionalProperties: false, properties: { payload: schema } },
        ...(record && (visible || reg.visibility === 'public') && { values: { payload: Object.fromEntries(
          Object.keys(schema.properties ?? {}).filter(key => Object.hasOwn(record.payload, key)).map(key => [key, record.payload[key]])) } }),
      });
    }
  }
  return structuredClone(rows);
}
