import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoGuideController } from '#server/tournament/demo-guide.mjs';

// Stage 09 task 3 walkthrough: the judge tutorial stalled on a goshawk lesson. Its dark-gift
// restriction runs until the game end, so its execution stays pending_evidence and the referee
// cannot confirm it during play; the review lesson waited for that confirmation forever.
const guide = new DemoGuideController(null);
const request = (executionStatus, acknowledged = ['a', 'b']) => ({ status: 'approved', executionStatus,
  collaboration: { mode: 'two_step', playerIds: ['a', 'b'], acknowledgedPlayerIds: acknowledged, completedAt: null } });
const playing = { phase: 'playing' };

test('demo review lesson: acknowledged mechanical restriction pending until its range closes → ready', () => {
  assert.equal(guide.reviewReady(playing, request('pending_evidence')), true);
});

test('demo review lesson: execution the referee can confirm now, or missing receipts → still waits', () => {
  assert.equal(guide.reviewReady(playing, request('awaiting_execution')), false);
  assert.equal(guide.reviewReady(playing, request('pending_evidence', ['a'])), false);
});
