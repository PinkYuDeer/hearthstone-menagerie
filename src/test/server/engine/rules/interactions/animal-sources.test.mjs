import test from 'node:test';
import { REPRESENTATIVE_ANIMALS, animalCase } from '#test/server/support/animal-cases.mjs';

for (const key of REPRESENTATIVE_ANIMALS)
  for (const source of ['native', 'copy', 'god'])
    test(`room source path ${key}/${source}: public room commands → settlement score`, () => animalCase(key, source));
