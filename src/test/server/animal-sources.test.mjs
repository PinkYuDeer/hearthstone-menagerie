import test from 'node:test';
import { animalCase } from '#test/server/support/animal-cases.mjs';

// Room layer (stage 08b task 5): one representative path per declaration type
// (pre-game, in-game, passive) from each source (native, copied by a parrot,
// borrowed by God), through public commands to the settlement score. Every
// animal's scoring from each source is in engine/rules/animal-source-scores.test.mjs.
const representatives = [['mouse', 'pre-game'], ['fox', 'in-game'], ['hedgehog', 'passive']];
for (const [key, type] of representatives)
  for (const source of ['native', 'copy', 'god'])
    test(`${type} ${key}/${source}: public declaration and records → public settlement score`, () => animalCase(key, source));
