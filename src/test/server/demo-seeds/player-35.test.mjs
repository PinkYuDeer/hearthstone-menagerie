import test from 'node:test';
import { finishesOnSeed } from '#test/server/support/demo-tutorials.mjs';

// Stage 09 task 5 representative seed (full sweep: scripts/dev/demo-seed-sweep.mjs).
test('player seed 35: simulated pufferfish boards keep the dead below the living and never precede a death', () => finishesOnSeed('player', 35));
