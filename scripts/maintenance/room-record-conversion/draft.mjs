import assert from 'node:assert/strict';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const moves = [
  ['rulesVersion', 'rulesVersion'], ['bans', 'bans'], ['banConfirmed', 'banConfirmations'],
  ['picks', 'picks'], ['pickReady', 'pickConfirmations'], ['drawStartedAt', 'drawStartedAt'],
  ['animalDrawConfirmed', 'drawConfirmations'], ['animalRefreshes', 'refreshes'],
  ['abilitySelections', 'abilitySelections'], ['god.borrowedAnimalKey', 'godAnimalKey'], ['god.chosenAt', 'godChosenAt'],
];
const owner = (section, path) => path.startsWith('god.') ? section.god : section;
const leaf = path => path.split('.').at(-1);
const dictionaries = ['bans', 'banConfirmations', 'picks', 'pickConfirmations', 'drawConfirmations', 'abilitySelections'];
function validate(draft, label) {
  for (const [key, value] of Object.entries(draft)) {
    if (dictionaries.includes(key)) assert.ok(value === null || object(value), label + ' invalid draft.' + key);
    if (key === 'refreshes') assert.ok(value === null || Array.isArray(value), label + ' invalid draft.refreshes');
    if (['rulesVersion', 'drawStartedAt', 'godAnimalKey', 'godChosenAt'].includes(key))
      assert.ok(value === null || typeof value === 'string', label + ' invalid draft.' + key);
  }
}

/** Relocate only original draft leaves. New-game defaults are not historical evidence. */
export function convertDraftSection(section, { label = 'section' } = {}) {
  assert.ok(object(section), label + ' must be an object');
  assert.ok(!Object.hasOwn(section, 'records') || object(section.records), label + '.records must be an object');
  const present = moves.filter(([from]) => object(owner(section, from)) && Object.hasOwn(owner(section, from), leaf(from)));
  if (Object.hasOwn(section.records ?? {}, 'draft')) {
    assert.ok(object(section.records.draft), label + '.records.draft must be an object');
    validate(section.records.draft, label);
    assert.equal(present.length, 0, label + ' has both draft records and legacy draft inputs');
    return false;
  }
  const draft = {};
  for (const [from, to] of present) draft[to] = structuredClone(owner(section, from)[leaf(from)]);
  validate(draft, label);
  // All validation and cloning precedes mutation, including nested god inputs.
  for (const [from] of present) delete owner(section, from)[leaf(from)];
  section.records = { ...section.records, draft };
  return true;
}
