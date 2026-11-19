import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { GOD, RELEASES, TRIBES, TIMINGS, publicVersion } from '#server/engine/rules/catalog/common.mjs';
import { publicInteractionDescription } from '#server/engine/rules/catalog/interaction-texts.mjs';
import { interactionDisplayCatalog } from '#server/engine/rules/catalog/interaction-display.mjs';

const catalogFields = ['id', 'name', 'emoji', 'title', 'status', 'skill', 'effect', 'brief', 'when',
  'rules', 'note', 'position', 'interactions', 'changedVersion'];
// detailPosition: the wide detail hero may need a different crop than the square cards.
const photoFields = ['id', 'src', 'source', 'author', 'license', 'licenseUrl', 'position', 'detailPosition'];
const publicFields = (input, fields) => Object.fromEntries(fields.filter(key => Object.hasOwn(input, key))
  .map(key => [key, structuredClone(input[key])]));
const statusOrder = { '新角色': 0, '已重做': 1, '已调整': 2 };

/** Explicit public fields only: no rule parameters, readers, functions or facts
 * can cross this boundary. Numeric identities remain the authored catalog ids. */
export function publicCatalog({ animals = loadAllAnimals(), constraints, params } = {}) {
  const ordered = [...animals].sort((left, right) => left.catalog.id - right.catalog.id);
  const releases = [...new Set([...RELEASES, ...ordered.map(animal => animal.catalog.changedVersion).filter(Boolean)])]
    .sort((left, right) => Number(left) - Number(right));
  const recent = new Set(releases.slice(-3));
  const display = interactionDisplayCatalog(ordered, { constraints, params });
  const roles = ordered.map(animal => {
    const role = { ...publicFields(animal.catalog, catalogFields), key: animal.key,
      ...publicInteractionDescription(animal, { animals: ordered, constraints, params }),
      interactionDisplay: display.descriptions.get(animal.catalog.id) };
    if (!recent.has(role.changedVersion)) role.status = '';
    return role;
  }).sort((left, right) => {
    const group = (statusOrder[left.status] ?? 3) - (statusOrder[right.status] ?? 3);
    return group || (left.status && right.status ? Number(right.changedVersion) - Number(left.changedVersion) : 0)
      || left.id - right.id;
  });
  const photos = ordered.map(animal => publicFields(animal.catalog.photo, photoFields));
  const timings = TIMINGS.map(timing => ({ title: timing.title,
    ids: ordered.filter(animal => timing.title === '赛前申报'
      ? animal.declare?.stages?.includes('pre') : animal.catalog.when === timing.title).map(animal => animal.catalog.id),
    note: timing.note }));
  return { roles, photos, globals: { ZOO_VERSION: publicVersion, ZOO_RELEASES: releases, ZOO_TRIBES: [...TRIBES],
    ZOO_TIMINGS: timings, ZOO_GOD: structuredClone(GOD), ZOO_INTERACTION_MECHANISMS: display.mechanisms } };
}
