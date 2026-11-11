import test from 'node:test';
import { finishesOnSeed } from '#test/server/support/demo-tutorials.mjs';

// Stage 09 task 5 representative seed (full sweep: scripts/dev/demo-seed-sweep.mjs).
test('judge seed 11: the demo referee registers facts from the 待补证 list (tribe counts)', () => finishesOnSeed('judge', 11));
