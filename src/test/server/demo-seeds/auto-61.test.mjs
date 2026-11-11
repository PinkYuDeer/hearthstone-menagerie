import test from 'node:test';
import { finishesOnSeed } from '#test/server/support/demo-tutorials.mjs';

// Stage 09 task 5 representative seed (full sweep: scripts/dev/demo-seed-sweep.mjs).
test('auto seed 61: a God-borrowed pufferfish is bound before simulated deaths, so its blast survivors place last', () => finishesOnSeed('auto', 61));
