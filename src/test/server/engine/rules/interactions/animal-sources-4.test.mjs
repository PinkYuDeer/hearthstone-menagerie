import test from 'node:test';
import { animalKeys } from '#test/server/support/animals.mjs';
import { animalCase } from '#test/server/support/animal-cases.mjs';

for (const [offset, key] of animalKeys.slice(21, 28).entries())
  for (const [sourceIndex, source] of ['native', 'copy', 'god'].entries())
    test(`A${String(22 + offset).padStart(2, '0')}-${sourceIndex + 1} ${key}/${source}: catalog trigger → public settlement score`, () => animalCase(key, source));
