import test from 'node:test';
import { finishesOnSeed } from '#test/server/support/demo-tutorials.mjs';

// Stage 09 task 5 representative seed (full sweep: scripts/dev/demo-seed-sweep.mjs).
test('auto seed 22: a pending lethal report reserves the death, so a spider never adds a second killer', () => finishesOnSeed('auto', 22));
