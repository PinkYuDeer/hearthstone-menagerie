/** New capability records are private by default. Public ballots opt in through
 * their definition; a God host is never the owner of the God's private inputs. */
import { observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';

const clone = structuredClone;
const select = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value ?? {}, key))
  .map(key => [key, clone(value[key])]));
const recordFields = ['id', 'instanceId', 'useId', 'animalKey', 'registrationId', 'participant',
  'payload', 'recordedAt', 'supersedesId'];
const actorFields = ['role', 'id', 'playerId', 'name'];
function sourceRoom(room, section) {
  return { ...room, meta: { ...room.meta, gameNumber: section.number ?? room.meta?.gameNumber }, current: section,
    observationInputs: section === room.current ? room.observationInputs : section.observationInputs };
}
function expectedScope(room, section) {
  return observationScope(sourceRoom(room, section));
}

export function projectAbilityInputs(room, section, viewer = {}, options = {}) {
  if (!Array.isArray(section?.records?.facts?.abilityInputs)) return [];
  const context = sourceRoom(room, section), scope = expectedScope(room, section);
  let grants;
  try { grants = deriveGrants(context, options); } catch { return []; }
  return section.records?.facts?.abilityInputs.flatMap(record => {
    if (!record.scope || Object.keys(scope).some(key => (record.scope[key] ?? null) !== scope[key])) return [];
    const instance = grants.find(grant => grant.instanceId === record.instanceId && grant.animalKey === record.animalKey);
    if (!instance) return [];
    let definition;
    try { definition = animalDefinitionFor(instance.animalKey, options); } catch { return []; }
    const registration = definition?.registrations?.find(row => row.id === record.registrationId);
    if (!registration) return [];
    const visibility = registration.visibility ?? 'judge';
    const owner = instance.origin !== 'symbiosis' && viewer.playerId === instance.owner;
    if (!viewer.isJudge && visibility !== 'public' && !(visibility === 'owner_private' && owner)) return [];
    return [{ ...select(record, recordFields), actor: select(record.actor, actorFields) }];
  });
}
