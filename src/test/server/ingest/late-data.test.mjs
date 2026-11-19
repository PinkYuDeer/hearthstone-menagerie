import test from 'node:test';
import assert from 'node:assert/strict';
import { opponentFactSnapshot, applyEvidence } from '#test/server/support/opponent-facts.mjs';
import { extractionScenario } from '#test/server/support/extraction.mjs';
import { result, fact } from '#test/server/support/ingest-cases/ingest-battle-result.mjs';

// Late data is judged by the round it happened in (user 2026-11-14): a round-4 battle that arrives after the terminal
// round is known still counts when 4 is the terminal round, and is set aside when the game ended in round 3.
test('late data: a battle of the terminal round arriving after confirmation counts; one after the terminal round does not', () => {
  const capture = { next: false, events: [result()] };
  for (const [terminalRound, state] of [[undefined, 'known'], [4, 'known'], [3, 'unknown']]) {
    const s = extractionScenario('deer-playing');
    const snapshot = opponentFactSnapshot(s, { captures: [capture], terminalRound });
    applyEvidence(s, snapshot);
    assert.equal(fact(s).state, state, `terminal ${terminalRound}`);
    const kept = snapshot.sources[0].rounds.find(round => round.round === 4)?.sections.combatResults ?? [];
    assert.equal(kept.length, state === 'known' ? 1 : 0);
  }
});
