import test from 'node:test';
import assert from 'node:assert/strict';
import { ingestReviewAction } from '#web/js/tournament/ingest-review.js';
import '#web/js/formal-companion.js';

const digest = 'a'.repeat(64);
test('canonical ingest forms: keep never becomes adopt; all six real action names retain the digest convention', () => {
  for (const kind of ['combat', 'battle', 'rule', 'settlement', 'board', 'combat_evidence']) {
    const form = { dataset: { kind, review: 'review-source', digest, canonical: 'true' } };
    for (const [value, decision] of [['true', 'keep'], ['use_current', 'use_current'], ['false', 'withdraw']]) {
      const action = ingestReviewAction(form, new Map([['approved', value], ['note', ' actual source ']]));
      assert.deepEqual(action, { type: kind === 'board' ? 'review_ingest_lion' : `review_ingest_${kind}`, reviewId: 'review-source',
        ...(['board', 'combat_evidence'].includes(kind) ? { evidenceDigest: digest } : { digest }), decision, note: 'actual source' });
    }
  }
  assert.equal(ingestReviewAction({ dataset: { kind: 'unknown', review: 'x', digest } }, new Map()), null);
});

test('canonical ingest markup: judge sees mismatch and only allowed choices, other views cannot expose raw private review metadata', () => {
  const room = { phase: 'playing', players: [{ id: 'A', name: 'Source', seat: 1 }, { id: 'B', name: '<Judge target>', seat: 2 }], current: {
    skills: [], viperTargetConflicts: [{ requestId: 'viper-use', gameRound: 4, targetRank: 2,
      observedTargetId: 'A', confirmedTargetId: 'B' }], ingestReviews: [{ id: 'source-review', digest,
      category: 'battle', kind: 'battle.result', key: { playerId: 'B', gameRound: 4 }, canKeep: false, canUseCurrent: true }] },
  formalCompanion: { enabled: true, connections: [], requirements: [], registrations: [], manualReceipts: [] } };
  const render = globalThis.ZooFormalCompanion.formalCompanionMarkup;
  const judge = render(room, { isJudge: true });
  assert.match(judge, /data-canonical="true" data-kind="battle"/);
  assert.match(judge, /value="use_current"/); assert.doesNotMatch(judge, /value="true">保留人工核实值/);
  assert.match(judge, /data-request="viper-use"/); assert.match(judge, /&lt;Judge target&gt;/);
  for (const viewer of [{ playerId: 'A' }, { playerId: 'B' }, {}]) {
    const markup = render(room, viewer);
    assert.doesNotMatch(markup, /data-review="source-review"|data-request="viper-use"|&lt;Judge target&gt;/);
  }
});
