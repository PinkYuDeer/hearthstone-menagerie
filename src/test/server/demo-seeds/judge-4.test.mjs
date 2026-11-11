import test from 'node:test';
import { finishesOnSeed } from '#test/server/support/demo-tutorials.mjs';

// Stage 09 task 5 representative seed (full sweep: scripts/dev/demo-seed-sweep.mjs).
test('judge seed 4: a rooster eliminated by a pufferfish blast settles its postgame check on the blast range', () => finishesOnSeed('judge', 4));
