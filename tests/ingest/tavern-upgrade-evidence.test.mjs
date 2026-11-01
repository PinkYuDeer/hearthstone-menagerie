import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { contentHash } from '../../services/ingest/store.mjs';
import { runtimeSkillEffect } from '../../lib/skills.mjs';
import { tavernFixture, tavernSnapshot, tavernEvidence, pendingTavernReview } from './tavern-upgrade-fixtures.mjs';

const apply = (g, observations = [{}]) => g.engine.applyIngestTavernUpgradeEvidence(g.id, tavernSnapshot(g, observations));
const review = (g, decision, extra = {}) => g.act(g.judge, 'review_ingest_rule', { reviewId: pendingTavernReview(g).id,
  digest: pendingTavernReview(g).digest, decision, note: '核对真实招募与升本证据', ...extra });
const capacityReview = (g, acceptedCannotUpgrade, extra = {}) => g.act(g.judge, 'review_formal_upgrade_affordability', {
  requestId: g.requestId, playerId: g.ids[0], gameRound: 6, acceptedCannotUpgrade,
  evidenceDigest: g.room().current.formalUpgradeAssessments[0].currentIngestEvidence.digest, note: '核对冻结资源估算', ...extra });
const allTargets = (g, extra = {}) => runtimeSkillEffect(g.room(), g.request()).targetIds.map(playerId => ({ local: g.ids.indexOf(playerId), ...extra }));

test('actual cat upgrade stays provisional until combat, then changes the real final score once', () => {
  const g = tavernFixture(); const before = structuredClone(g.request().collaboration);
  apply(g, [{ upgraded: true, close: false }]); assert.equal(tavernEvidence(g).details.windowClosed, false);
  assert.equal(g.score(g.ids[0]).penaltyScore, 0); assert.equal(g.request().executionConfirmed, false);
  apply(g, [{ upgraded: true }]); assert.equal(tavernEvidence(g).details.windowClosed, true);
  const score = g.score(g.ids[0]); assert.equal(score.penaltyScore, -3); assert.equal(score.finalScore, score.baseScore + score.skillScore - 3);
  const repeated = apply(g, [{ upgraded: true }]); assert.deepEqual(repeated.actions, []);
  assert.equal(g.room().current.formalExecutionPenalties.length, 1); assert.deepEqual(g.request().collaboration, before);
});

test('the private controller rejects injected scope seals and cannot be invoked through old companion or HTTP-shaped flags', () => {
  const g = tavernFixture(); const payload = { requestId: g.requestId, playerId: g.ids[0], gameRound: 6,
    requirement: 'do_not_upgrade_tavern', verdict: 'violation', details: { windowClosed: true, upgraded: true, fromTier: 3, toTier: 4 } };
  g.rejectUnchanged(() => g.act(g.judge, 'record_formal_execution_evidence', { ...payload, authority: 'ingest tavern upgrade evidence authority' }));
  g.rejectUnchanged(() => g.engine.applyCompanionAction(g.id, { type: 'record_formal_execution_evidence', ...payload }));
  const snapshot = tavernSnapshot(g);
  for (const change of [value => { value.roomId = 'other'; }, value => { value.attemptId = 'other'; }, value => { value.rosterDigest = '0'.repeat(64); }]) {
    const value = structuredClone(snapshot); change(value); const { digest: _digest, ...rest } = value;
    g.rejectUnchanged(() => g.engine.applyIngestTavernUpgradeEvidence(g.id, { ...rest, digest: contentHash(rest) }));
  }
});

test('rooms with no C08/C09 declaration or old ledger do not require this specialized scope', () => {
  const g = tavernFixture(); g.room().current.skills = []; delete g.room().formalCompanion;
  assert.deepEqual(g.engine.applyIngestTavernUpgradeEvidence(g.id, null), { evaluations: [], actions: [], reviewPlans: [] });
});

test('late gaps open a stable real review, suspend automatic punishment and block all settlement entries', () => {
  const g = tavernFixture(); apply(g, [{ upgraded: true }]); apply(g, []);
  assert.equal(tavernEvidence(g).verdict, 'conflict'); assert.equal(tavernEvidence(g).previousConclusion.verdict, 'violation');
  assert.equal(g.score(g.ids[0]).penaltyScore, 0); assert.equal(pendingTavernReview(g).canKeep, true);
  const saved = structuredClone(g.room().current.ingestRuleReviews); apply(g, []);
  assert.deepEqual(g.room().current.ingestRuleReviews, saved);
  for (const action of ['finish_game', 'settle_match', 'prepare_settlement', 'confirm_settlement', 'add_overtime'])
    g.rejectUnchanged(() => g.act(g.judge, action));
  apply(g, [{ upgraded: true }]); assert.equal(tavernEvidence(g).verdict, 'violation');
  assert.equal(g.score(g.ids[0]).penaltyScore, -3); assert.equal(pendingTavernReview(g), undefined);
});

test('judge keep and withdraw persist across replay and engine restart', () => {
  for (const decision of ['keep', 'withdraw']) {
    const g = tavernFixture(); apply(g, [{ upgraded: true }]); apply(g, []); review(g, decision);
    assert.equal(tavernEvidence(g).source, 'judge'); assert.equal(g.score(g.ids[0]).penaltyScore, decision === 'keep' ? -3 : 0);
    const restored = new TournamentEngine(g.engine.serialize());
    restored.applyIngestTavernUpgradeEvidence(g.id, tavernSnapshot(g, [{ upgraded: true }]));
    const record = restored.getPrivateRoom(g.id).current.formalExecutionEvidence.find(item => item.requestId === g.requestId && item.playerId === g.ids[0]);
    assert.equal(record.source, 'judge'); assert.equal(record.verdict, decision === 'keep' ? 'violation' : 'withdrawn');
  }
});

test('rule review enforces exact current digest, real judge actor and explicit note', () => {
  const g = tavernFixture(); apply(g, [{ upgraded: true }]); apply(g, []);
  for (const extra of [{ digest: '0'.repeat(64) }, { note: '' }, { note: 'x'.repeat(501) }, { verdict: 'satisfied' }])
    g.rejectUnchanged(() => review(g, 'keep', extra));
  g.rejectUnchanged(() => g.act(g.actors[0], 'review_ingest_rule', { reviewId: pendingTavernReview(g).id,
    digest: pendingTavernReview(g).digest, decision: 'keep', note: '选手不可代替裁判' }));
});

test('reflection changes withdraw only the obsolete requirement and permit new evidence in the corrected direction', () => {
  const g = tavernFixture(); apply(g, [{ upgraded: true }]);
  g.room().current.skills.push({ id: 'late-reflection', playerId: g.ids[1], roleId: 12, status: 'approved', kind: 'use', payload: { targetId: g.ids[0] } });
  apply(g, [{ upgraded: true }]); assert.equal(pendingTavernReview(g).canKeep, false);
  g.rejectUnchanged(() => review(g, 'keep')); review(g, 'withdraw'); apply(g, [{ upgraded: true }]);
  const ledger = g.room().current.formalExecutionEvidence.filter(item => item.requestId === g.requestId && item.playerId === g.ids[0]);
  assert.equal(ledger.find(item => item.requirement === 'do_not_upgrade_tavern').verdict, 'withdrawn');
  assert.equal(ledger.find(item => item.requirement === 'upgrade_tavern').verdict, 'satisfied'); assert.equal(g.score(g.ids[0]).penaltyScore, 0);
});

test('rabbit ability unknown cannot create punishment; reliable inability is provisional until closure', () => {
  const g = tavernFixture({ animalKey: 'rabbit' }); apply(g);
  assert.equal(tavernEvidence(g), undefined); assert.equal(g.score(g.ids[0]).penaltyScore, 0);
  apply(g, [{ close: false, capacity: { canUpgrade: false } }]);
  assert.equal(tavernEvidence(g).verdict, 'satisfied'); assert.equal(tavernEvidence(g).details.windowClosed, false);
  assert.equal(g.request().executionConfirmed, false);
  apply(g, [{ capacity: { canUpgrade: false } }]); assert.equal(tavernEvidence(g).details.windowClosed, true);
  assert.equal(g.score(g.ids[0]).penaltyScore, 0);
});

test('current-digest affordability review can reject and restore a closed real exception without altering receipts', () => {
  const g = tavernFixture({ animalKey: 'rabbit' }); const before = structuredClone(g.request().collaboration);
  apply(g, [{ capacity: { canUpgrade: false } }]);
  for (const extra of [{ evidenceDigest: '0'.repeat(64) }, { note: '' }, { verdict: 'violation' }])
    g.rejectUnchanged(() => capacityReview(g, false, extra));
  capacityReview(g, false); assert.equal(tavernEvidence(g).source, 'judge'); assert.equal(tavernEvidence(g).verdict, 'violation');
  assert.equal(g.score(g.ids[0]).penaltyScore, -3);
  apply(g, [{ capacity: { canUpgrade: false } }]); assert.equal(tavernEvidence(g).verdict, 'violation');
  capacityReview(g, true); assert.equal(tavernEvidence(g).verdict, 'satisfied'); assert.equal(g.score(g.ids[0]).penaltyScore, 0);
  assert.deepEqual(g.request().collaboration, before);
});

test('an obsolete or changed ability snapshot cannot authorize a new exception', () => {
  const g = tavernFixture({ animalKey: 'rabbit' }); apply(g, [{ capacity: { canUpgrade: false } }]);
  const old = g.room().current.formalUpgradeAssessments[0].currentIngestEvidence.digest;
  apply(g, []); g.rejectUnchanged(() => capacityReview(g, false, { evidenceDigest: old }));
});

test('manual active true and false penalty decisions both survive late inability and replay', () => {
  for (const active of [true, false]) {
    const g = tavernFixture({ animalKey: 'rabbit' }); apply(g, [{ capacity: { canUpgrade: true } }]);
    const penalty = g.room().current.formalExecutionPenalties[0];
    g.act(g.judge, 'review_formal_execution_penalty', { penaltyId: penalty.id, active, note: '独立人工罚分裁定' });
    apply(g, [{ capacity: { canUpgrade: false } }]); capacityReview(g, true);
    assert.equal(g.room().current.formalExecutionPenalties[0].active, active);
    assert.equal(g.score(g.ids[0]).penaltyScore, active ? -3 : 0);
  }
});

test('same-round same-requirement declarations merge one penalty and preserve independent sources', () => {
  const g = tavernFixture(); const original = g.request();
  g.room().current.skills.push({ ...structuredClone(original), id: 'second-cat-use', judgeUpdates: [] });
  apply(g, [{ upgraded: true }]); const penalties = g.room().current.formalExecutionPenalties;
  assert.equal(penalties.length, 1); assert.deepEqual(new Set(penalties[0].sourceRequestIds), new Set([g.requestId, 'second-cat-use']));
  assert.equal(g.score(g.ids[0]).penaltyScore, -3);
});

for (const animalKey of ['cat', 'rabbit']) test(`${animalKey} mechanically completes with real facts and no legacy collaboration or auto-referee`, () => {
  const g = tavernFixture({ animalKey }); g.room().settings.automaticReferee = false; delete g.request().collaboration;
  apply(g, allTargets(g, animalKey === 'rabbit' ? { upgraded: true } : {}));
  assert.equal(g.request().executionConfirmed, true); assert.equal(g.request().collaboration?.completedAt ?? null, null);
  assert.deepEqual(g.request().collaboration?.completedPlayerIds ?? [], []);
  g.act(g.judge, 'finish_game'); assert.ok(['postgame', 'settlement'].includes(g.room().phase));
});

test('real acknowledgements and prebinding beta markers never replace actual cat/rabbit execution', () => {
  for (const animalKey of ['cat', 'rabbit']) {
    const g = tavernFixture({ animalKey, prebinding: true });
    assert.equal(g.request().collaboration.completedAt, null); g.rejectUnchanged(() => g.act(g.judge, 'finish_game'));
    assert.deepEqual(g.request().collaboration.completedPlayerIds, []);
  }
});

test('explicit screenshot requirements stay independent of automatic complete game facts', () => {
  const g = tavernFixture(); g.request().collaboration.requireEvidence = true;
  apply(g, allTargets(g)); assert.equal(g.request().executionConfirmed, false);
  g.rejectUnchanged(() => g.act(g.judge, 'finish_game'));
  g.engine.attachmentResolver = (_room, _actor, _request, ids) => ids.map(id => ({ id, mime: 'image/png', name: `${id}.png` }));
  for (const playerId of runtimeSkillEffect(g.room(), g.request()).targetIds) g.act(g.actors[g.ids.indexOf(playerId)], 'reply_skill', {
    requestId: g.requestId, attachments: [`actual-evidence-${g.ids.indexOf(playerId)}`] });
  apply(g, allTargets(g)); assert.equal(g.request().executionConfirmed, true);
  assert.deepEqual(g.request().collaboration.completedPlayerIds, []);
  g.act(g.judge, 'finish_game'); assert.ok(['postgame', 'settlement'].includes(g.room().phase));
});

test('the fixed-snapshot controller rolls back earlier writes when a later domain write fails', () => {
  const g = tavernFixture(), snapshot = tavernSnapshot(g, allTargets(g));
  const before = g.engine.serialize(), original = g.engine.action;
  let writes = 0;
  g.engine.action = function (...args) { if (++writes === 2) throw new Error('injected_later_domain_failure'); return original.apply(this, args); };
  assert.throws(() => g.engine.applyIngestTavernUpgradeEvidence(g.id, snapshot), /injected_later_domain_failure/);
  assert.equal(writes, 2); assert.deepEqual(g.engine.serialize(), before); g.engine.action = original;
});

test('a prior actual terminal closes only that later target while the other actual targets still require evidence', () => {
  const g = tavernFixture(), observations = allTargets(g).filter(item => item.local !== 0);
  observations.push({ local: 0, round: 5, close: false });
  const snapshot = tavernSnapshot(g, observations, sources => {
    const source = sources.find(item => item.sourceId === 's1');
    Object.assign(source.summary.rounds[5].players[1].observations[0].value, { playState: 'CONCEDED', placementStatus: 'final', health: 0 });
  });
  g.engine.applyIngestTavernUpgradeEvidence(g.id, snapshot);
  assert.equal(tavernEvidence(g).verdict, 'not_applicable'); assert.equal(g.request().executionConfirmed, true);
  assert.equal(g.score(g.ids[0]).penaltyScore, 0); g.act(g.judge, 'finish_game');
});

test('a materially changed frozen ability reopens review even when both automatic outcomes violate', () => {
  const g = tavernFixture({ animalKey: 'rabbit' }); apply(g, [{ capacity: { canUpgrade: true } }]);
  const first = tavernEvidence(g).currentIngestEvidence.digest;
  apply(g, [{ capacity: { canUpgrade: true, availableCoins: 9, shortfall: -2 } }]);
  assert.notEqual(pendingTavernReview(g).digest, first); assert.equal(g.score(g.ids[0]).penaltyScore, 0);
  assert.equal(pendingTavernReview(g).canKeep, true);
});

test('judge affordability decisions never change the semantic digest of unchanged observed facts', () => {
  const g = tavernFixture({ animalKey: 'rabbit' }); const observation = [{ capacity: { canUpgrade: false } }];
  apply(g, observation); const digest = tavernEvidence(g).currentIngestEvidence.digest;
  capacityReview(g, false); apply(g, observation);
  assert.equal(tavernEvidence(g).currentIngestEvidence.digest, digest); assert.equal(tavernEvidence(g).verdict, 'violation');
  capacityReview(g, true); apply(g, observation);
  assert.equal(tavernEvidence(g).currentIngestEvidence.digest, digest); assert.equal(tavernEvidence(g).verdict, 'satisfied');
});
