import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { contentHash } from '../../services/ingest/store.mjs';
import { pangolinFixture, pangolinSnapshot, addPangolinTerminal } from './pangolin-fixtures.mjs';
import { runtimeSkillEffect } from '../../lib/skills.mjs';

const evidence = (g, playerId = g.ids[2], gameRound = 1) => g.room().current.formalExecutionEvidence?.find(item => item.requestId === g.requestId
  && item.playerId === playerId && item.gameRound === gameRound);
const pending = g => g.room().current.ingestRuleReviews.find(item => item.status === 'pending');
const review = (g, decision, extra = {}) => g.act(g.judge, 'review_ingest_rule', {
  reviewId: pending(g).id, digest: pending(g).digest, decision, note: '裁判核对实际开场证据', ...extra });
const invalidate = g => g.engine.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g, []));
const violation = g => pangolinSnapshot(g, [{ count: 1 }, { round: 2, count: 1 }]);
const rehash = snapshot => { const { digest: _digest, ...value } = snapshot; return { ...value, digest: contentHash(value) }; };
const exception = (g, cannotPlay, extra = {}) => g.act(g.judge, 'record_ingest_pangolin_exception', {
  requestId: g.requestId, playerId: g.ids[2], gameRound: 1, cannotPlay,
  evidenceDigest: evidence(g).currentIngestEvidence.digest, note: '裁判核对手牌及真实无法上场条件', ...extra });

test('the dedicated engine entry writes the real evidence and final-score penalty once per opening round', () => {
  const g = pangolinFixture(), snapshot = violation(g), before = structuredClone(g.request().collaboration);
  const result = g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  assert.equal(result.evaluations.length, 16); assert.equal(result.actions.length, 4); assert.equal(result.reviewPlans.length, 0);
  assert.equal(evidence(g).verdict, 'violation'); assert.equal(evidence(g).details.boundaryRef, 's3:1');
  assert.equal(g.score(g.ids[2]).penaltyScore, -6);
  const score = g.score(g.ids[2]); assert.equal(score.finalScore, score.baseScore + score.skillScore - 6);
  const repeated = g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  assert.deepEqual(repeated.actions, []); assert.equal(g.room().current.formalExecutionPenalties.filter(item => item.active).length, 2);
  assert.deepEqual(g.request().collaboration, before, 'opening facts do not impersonate the participant');
});

test('ordinary room actions, HTTP-shaped authority markers and the legacy capability cannot grant the new authority', () => {
  const g = pangolinFixture(), payload = { requestId: g.requestId, playerId: g.ids[2], gameRound: 1,
    requirement: 'do_not_play_minion', verdict: 'violation', details: { windowClosed: true, boardComplete: true, observedCount: 1 } };
  g.rejectUnchanged(() => g.act(g.judge, 'record_formal_execution_evidence', { ...payload, internal: true, companion: true, authority: 'ingest pangolin evidence authority' }));
  g.rejectUnchanged(() => g.engine.applyCompanionAction(g.id, { type: 'record_formal_execution_evidence', ...payload }));
  g.rejectUnchanged(() => g.act(g.actors[2], 'review_ingest_rule', { reviewId: 'fake', digest: '0'.repeat(64), decision: 'withdraw', note: '伪造' }));
});

test('a room with neither pangolin declaration nor old pangolin ledger needs no specialized scope', () => {
  const g = pangolinFixture(); g.room().current.skills = []; g.room().players = g.room().players.slice(0, 1);
  delete g.room().formalCompanion;
  assert.deepEqual(g.engine.applyIngestPangolinEvidence(g.id, null), { evaluations: [], actions: [], reviewPlans: [] });
});

test('wrong room, attempt, roster and content seal are rejected atomically at the engine boundary', () => {
  const g = pangolinFixture(), original = pangolinSnapshot(g);
  for (const change of [value => { value.roomId = 'other'; }, value => { value.gameUuid = 'other'; },
    value => { value.attemptId = 'other'; }, value => { value.rosterDigest = '0'.repeat(64); }]) {
    const value = structuredClone(original); change(value);
    g.rejectUnchanged(() => g.engine.applyIngestPangolinEvidence(g.id, rehash(value)));
  }
  const tampered = structuredClone(original); tampered.sources[0].throughSeq += 1;
  g.rejectUnchanged(() => g.engine.applyIngestPangolinEvidence(g.id, tampered));
});

test('late missing evidence persists reviews, suppresses automatic penalty and blocks all five settlement actions', () => {
  const g = pangolinFixture(); g.engine.applyIngestPangolinEvidence(g.id, violation(g));
  const result = invalidate(g);
  assert.equal(evidence(g).verdict, 'conflict'); assert.equal(evidence(g).previousConclusion.verdict, 'violation');
  assert.equal(g.score(g.ids[2]).penaltyScore, 0); assert.equal(g.request().executionConfirmed, false);
  assert.ok(result.reviewPlans.every(item => item.applied && item.reviewId));
  assert.equal(pending(g).canKeep, true);
  for (const action of ['finish_game', 'settle_match', 'prepare_settlement', 'confirm_settlement', 'add_overtime']) {
    const before = g.engine.serialize(); assert.throws(() => g.act(g.judge, action), /规则证据.*复核/); assert.deepEqual(g.engine.serialize(), before);
  }
  const count = g.room().current.ingestRuleReviews.length;
  invalidate(g); assert.equal(g.room().current.ingestRuleReviews.length, count);
  assert.equal(evidence(g).previousConclusion.verdict, 'violation');
});

test('a fresh complete fact resolves an unreviewed conflict and restores only the warranted penalty', () => {
  const g = pangolinFixture(), snapshot = violation(g);
  g.engine.applyIngestPangolinEvidence(g.id, snapshot); invalidate(g);
  const result = g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  assert.equal(evidence(g).verdict, 'violation'); assert.equal(g.score(g.ids[2]).penaltyScore, -6);
  assert.equal(g.room().current.ingestRuleReviews.some(item => item.status === 'pending'), false);
  assert.ok(result.actions.length);
  invalidate(g); assert.equal(g.room().current.ingestRuleReviews.some(item => item.status === 'pending'), true,
    'the same missing evidence may recur after an automatic recovery');
});

test('complete conflicting evidence cannot create punishment without a prior definite conclusion', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{ local: 2, opponent: 4 }, { local: 4, opponent: 2, opponentCount: 1 }]);
  const result = g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  assert.ok(result.reviewPlans.length); assert.equal(g.score(g.ids[2]).penaltyScore, 0);
  assert.equal(pending(g).canKeep, false);
  g.rejectUnchanged(() => review(g, 'keep'));
  review(g, 'withdraw'); assert.equal(evidence(g).verdict, 'withdrawn');
});

test('judge keep restores the original complete conclusion and remains authoritative after replay and restart', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{ count: 1 }]);
  g.engine.applyIngestPangolinEvidence(g.id, snapshot); invalidate(g);
  while (g.room().current.ingestRuleReviews.some(item => item.status === 'pending')) review(g, 'keep');
  assert.equal(evidence(g).verdict, 'violation'); assert.equal(evidence(g).source, 'judge');
  assert.equal(g.score(g.ids[2]).penaltyScore, -3);
  invalidate(g); assert.equal(g.room().current.ingestRuleReviews.some(item => item.status === 'pending'), false);
  const restored = new TournamentEngine(g.engine.serialize());
  restored.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g, []));
  assert.equal(restored.getPrivateRoom(g.id).current.formalExecutionEvidence.find(item => item.playerId === g.ids[2]).source, 'judge');
});

test('judge withdraw suppresses automatic penalties and future replay cannot recreate them', () => {
  const g = pangolinFixture(), snapshot = violation(g); g.engine.applyIngestPangolinEvidence(g.id, snapshot); invalidate(g);
  while (g.room().current.ingestRuleReviews.some(item => item.status === 'pending')) review(g, 'withdraw');
  assert.equal(evidence(g).verdict, 'withdrawn'); assert.equal(evidence(g).source, 'judge');
  assert.equal(g.score(g.ids[2]).penaltyScore, 0);
  assert.deepEqual(g.engine.applyIngestPangolinEvidence(g.id, snapshot).actions, []);
  assert.equal(g.score(g.ids[2]).penaltyScore, 0);
});

test('real judge review enforces the current digest, exact schema and written note', () => {
  const g = pangolinFixture(); g.engine.applyIngestPangolinEvidence(g.id, violation(g)); invalidate(g);
  for (const extra of [{ digest: '0'.repeat(64) }, { note: '' }, { note: 'x'.repeat(501) },
    { verdict: 'satisfied' }, { decision: 'pretend' }]) g.rejectUnchanged(() => review(g, 'withdraw', extra));
  g.rejectUnchanged(() => g.act(g.actors[2], 'review_ingest_rule', { reviewId: pending(g).id,
    digest: pending(g).digest, decision: 'withdraw', note: '选手不能代替裁判' }));
  g.rejectUnchanged(() => g.engine.applyCompanionAction(g.id, { type: 'review_ingest_rule', reviewId: pending(g).id,
    digest: pending(g).digest, decision: 'withdraw', note: '伴侣不能代替裁判' }));
});

test('deleting the declaration retains a withdraw-only review of the old ledger', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{ count: 1 }]);
  g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  g.room().current.skills = g.room().current.skills.filter(item => item.id !== g.requestId);
  const result = g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  assert.ok(result.reviewPlans.length); assert.ok(result.reviewPlans.every(item => item.action === null));
  assert.equal(pending(g).canKeep, false); assert.equal(evidence(g).verdict, 'conflict');
  assert.equal(g.score(g.ids[2]).penaltyScore, 0);
  g.rejectUnchanged(() => review(g, 'keep')); review(g, 'withdraw');
  assert.equal(evidence(g).verdict, 'withdrawn');
});

test('keep is revalidated when the target becomes immune after the review was created', () => {
  const g = pangolinFixture(); g.engine.applyIngestPangolinEvidence(g.id, violation(g)); invalidate(g);
  g.room().current.picks[g.ids[2]] = 11;
  g.room().current.skills.push({ id: 'new-bear', playerId: g.ids[2], roleId: 11, status: 'approved', kind: 'use', payload: {} });
  g.rejectUnchanged(() => review(g, 'keep'));
  g.engine.applyIngestPangolinEvidence(g.id, violation(g));
  const target = g.room().current.ingestRuleReviews.find(item => item.status === 'pending' && item.playerId === g.ids[2]);
  assert.equal(target.canKeep, false);
});

test('manual penalty review is preserved when automatic evidence later disappears', () => {
  const g = pangolinFixture(); g.engine.applyIngestPangolinEvidence(g.id, violation(g));
  const penalty = g.room().current.formalExecutionPenalties.find(item => item.playerId === g.ids[2]);
  g.act(g.judge, 'review_formal_execution_penalty', { penaltyId: penalty.id, active: true, note: '另有裁判核实的真实违规' });
  invalidate(g);
  while (g.room().current.ingestRuleReviews.some(item => item.status === 'pending')) review(g, 'withdraw');
  assert.equal(g.room().current.formalExecutionPenalties.find(item => item.id === penalty.id).active, true);
  assert.equal(g.score(g.ids[2]).penaltyScore, -3);
});

test('a changed reflection direction suspends the old prohibition instead of leaving its obsolete penalty active', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{ count: 1 }]);
  g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  g.room().current.skills.push({ id: 'late-reflection', playerId: g.ids[1], roleId: 12, kind: 'use',
    status: 'approved', payload: { targetId: g.ids[2] } });
  const result = g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  assert.equal(g.score(g.ids[2]).penaltyScore, 0);
  const plan = result.reviewPlans.find(item => item.playerId === g.ids[2]);
  assert.equal(plan.action, null); assert.equal(plan.requirement, 'do_not_play_minion');
  assert.equal(pending(g).canKeep, false); assert.equal(evidence(g).verdict, 'conflict');
  g.rejectUnchanged(() => review(g, 'keep'));
});

test('v2 real opening facts close mechanical execution without an automatic-referee toggle or personal receipts', () => {
  const g = pangolinFixture(); g.room().settings.automaticReferee = false;
  const targets = runtimeSkillEffect(g.room(), g.request()).targetIds;
  const snapshot = pangolinSnapshot(g, targets.flatMap(playerId => [1, 2].map(round => ({ local: g.ids.indexOf(playerId),
    opponent: 0, round }))));
  const before = structuredClone(g.request().collaboration);
  g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  assert.equal(g.request().executionConfirmed, true);
  assert.equal(g.request().collaboration.completedAt, null);
  assert.deepEqual(g.request().collaboration, before);
  g.act(g.judge, 'finish_game'); assert.equal(g.room().phase, 'postgame');
});

test('proven early death closes its later window as not_applicable and permits real phase progression', () => {
  const g = pangolinFixture(); g.room().settings.automaticReferee = false;
  const targets = runtimeSkillEffect(g.room(), g.request()).targetIds;
  const openings = targets.flatMap(playerId => (playerId === g.ids[2] ? [1] : [1, 2]).map(round => ({
    local: g.ids.indexOf(playerId), opponent: 0, round })));
  const snapshot = pangolinSnapshot(g, openings, sources => addPangolinTerminal(sources));
  const before = structuredClone(g.request().collaboration);
  g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  assert.equal(evidence(g, g.ids[2], 1).verdict, 'satisfied');
  assert.equal(evidence(g, g.ids[2], 2).verdict, 'not_applicable');
  assert.equal(evidence(g, g.ids[2], 2).details.observedCount, undefined);
  assert.equal(g.request().executionConfirmed, true); assert.deepEqual(g.request().collaboration, before);
  assert.equal(g.score(g.ids[2]).penaltyScore, 0);
  g.act(g.judge, 'finish_game'); assert.equal(g.room().phase, 'postgame');
});

test('an unproven second opening remains pending and explicit attachment requirements retain their gate', () => {
  for (const requireEvidence of [false, true]) {
    const g = pangolinFixture(); g.room().settings.automaticReferee = false;
    const targets = runtimeSkillEffect(g.room(), g.request()).targetIds;
    const snapshot = pangolinSnapshot(g, targets.flatMap(playerId => (requireEvidence || playerId !== g.ids[2] ? [1, 2] : [1]).map(round => ({
      local: g.ids.indexOf(playerId), opponent: 0, round }))));
    if (requireEvidence) g.request().collaboration.requireEvidence = true;
    g.engine.applyIngestPangolinEvidence(g.id, snapshot);
    g.rejectUnchanged(() => g.act(g.judge, 'finish_game'));
  }
});

test('a later God effect starting at round two only needs that applicable opening', () => {
  const g = pangolinFixture({ borrowed: true, roomRound: 2 });
  g.room().settings.automaticReferee = false; g.room().current.god.effectStartRound = 2;
  const targets = runtimeSkillEffect(g.room(), g.request()).targetIds;
  const snapshot = pangolinSnapshot(g, targets.map(playerId => ({ local: g.ids.indexOf(playerId),
    opponent: 0, round: 2 })));
  g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  assert.equal(evidence(g, g.ids[2], 1), undefined); assert.equal(evidence(g, g.ids[2], 2).verdict, 'satisfied');
  assert.equal(g.request().executionConfirmed, true);
  g.act(g.judge, 'finish_game'); assert.equal(g.room().phase, 'postgame');
});

test('a late invalidation of early terminal proof opens review and recovering it cannot overwrite a judge withdrawal', () => {
  const g = pangolinFixture(), terminal = pangolinSnapshot(g, [{}], sources => addPangolinTerminal(sources));
  g.engine.applyIngestPangolinEvidence(g.id, terminal);
  assert.equal(evidence(g, g.ids[2], 2).verdict, 'not_applicable');
  invalidate(g);
  const laterReview = g.room().current.ingestRuleReviews.find(item => item.playerId === g.ids[2] && item.gameRound === 2 && item.status === 'pending');
  assert.ok(laterReview); assert.equal(laterReview.canKeep, true);
  g.act(g.judge, 'review_ingest_rule', { reviewId: laterReview.id, digest: laterReview.digest, decision: 'withdraw', note: '早停证明不成立，撤销' });
  g.engine.applyIngestPangolinEvidence(g.id, terminal);
  assert.equal(evidence(g, g.ids[2], 2).verdict, 'withdrawn'); assert.equal(evidence(g, g.ids[2], 2).source, 'judge');
});

test('landing the first conflict never changes its semantic digest or supersedes the displayed review', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{ count: 1 }]);
  g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  const missing = pangolinSnapshot(g, []), first = g.engine.applyIngestPangolinEvidence(g.id, missing);
  const records = structuredClone(g.room().current.ingestRuleReviews);
  const second = g.engine.applyIngestPangolinEvidence(g.id, missing);
  assert.deepEqual(first.reviewPlans.map(item => [item.playerId, item.gameRound, item.digest, item.reviewId]),
    second.reviewPlans.map(item => [item.playerId, item.gameRound, item.digest, item.reviewId]));
  assert.deepEqual(g.room().current.ingestRuleReviews, records);
});

test('unrelated sources, later-round activities and rule/UI bookkeeping do not stale a pending review', () => {
  const g = pangolinFixture(); g.engine.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g, [{ count: 1 }]));
  invalidate(g); const records = structuredClone(g.room().current.ingestRuleReviews);
  g.request().executionStatus = 'unrelated-ui-state'; g.request().executionConfirmed = false;
  g.request().judgeUpdates.push({ id: 'bookkeeping', createdAt: '2026-11-01T00:00:00Z' });
  g.request().replies = [{ playerId: g.ids[2], text: '已知晓', createdAt: 'later' }];
  g.room().current.skills.push({ id: 'unrelated-reflection', playerId: g.ids[1], roleId: 12,
    status: 'approved', kind: 'use', payload: { targetId: g.ids[6] } });
  const unrelated = pangolinSnapshot(g, [{ local: 6, opponent: 7, round: 8 }], sources => {
    const source = sources[0], round = source.summary.rounds[8], proof = round.combatOpenings[0];
    source.summary.throughSeq = 99;
    round.activities = [{ ...proof, seq: 99, phase: 'recruit', evidence: { eventId: 's7:99' },
      value: { action: 'upgrade', playerId: 7, fromTier: 4, toTier: 5 } }];
  });
  g.engine.applyIngestPangolinEvidence(g.id, unrelated);
  assert.deepEqual(g.room().current.ingestRuleReviews, records);
  const current = pending(g); g.act(g.judge, 'review_ingest_rule', { reviewId: current.id,
    digest: current.digest, decision: 'keep', note: '无关新数据不会使本次复核失效' });
});

test('changing a relevant count from one violation to another binds a different review digest', () => {
  const g = pangolinFixture(); g.engine.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g, [{ count: 1 }]));
  const first = g.engine.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g, [{ count: 2 }]));
  const firstDigest = first.reviewPlans.find(item => item.playerId === g.ids[2]).digest;
  const next = g.engine.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g, [{ count: 3 }]));
  const nextDigest = next.evaluations.find(item => item.playerId === g.ids[2] && item.gameRound === 1).verdict.evidence.digest;
  assert.notEqual(firstDigest, nextDigest);
});

test('withdrawal of the former direction never prevents new complete evidence for the corrected direction', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{ count: 1 }]);
  g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  g.room().current.skills.push({ id: 'corrected-reflection', playerId: g.ids[1], roleId: 12, kind: 'use',
    status: 'approved', payload: { targetId: g.ids[2] } });
  g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  const old = pending(g); review(g, 'withdraw');
  g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  const ledger = g.room().current.formalExecutionEvidence.filter(item => item.requestId === g.requestId && item.playerId === g.ids[2]);
  const withdrawn = ledger.find(item => item.requirement === 'do_not_play_minion');
  const corrected = ledger.find(item => item.requirement === 'play_minion');
  assert.equal(withdrawn.source, 'judge'); assert.equal(withdrawn.verdict, 'withdrawn');
  assert.equal(corrected.source, 'companion'); assert.equal(corrected.verdict, 'satisfied');
  assert.equal(g.room().current.ingestRuleReviews.find(item => item.id === old.id).status, 'resolved');
  assert.equal(g.score(g.ids[2]).penaltyScore, 0);
});

test('the real beta marker preserves knowledge receipts before public ingest has bound its game', () => {
  const g = pangolinFixture({ prebinding: true });
  assert.equal(g.request().collaboration.completedAt, null);
  assert.deepEqual(g.request().collaboration.completedPlayerIds, []);
  assert.ok(g.request().collaboration.acknowledgedPlayerIds.length);
  delete g.room().formalCompanion;
  g.rejectUnchanged(() => g.act(g.judge, 'finish_game'));
});

test('v2 C15 cannot fall back to the retired played-activity review entry', () => {
  const g = pangolinFixture(); g.engine.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g, [{ count: 1 }])); invalidate(g);
  g.rejectUnchanged(() => g.act(g.judge, 'review_formal_execution_evidence', { requestId: g.requestId,
    playerId: g.ids[2], gameRound: 1, requirement: 'do_not_play_minion', verdict: 'satisfied',
    conflictDigest: pending(g).digest, details: { boardComplete: true, windowClosed: true, observedCount: 0 }, note: '旧活动不能替代真实开场' }));
});

test('a real judge can confirm and revoke the exact reflected empty-board exception with final-score effects', () => {
  const g = pangolinFixture({ reflect: 2 }), snapshot = pangolinSnapshot(g);
  const before = structuredClone(g.request().collaboration);
  g.engine.applyIngestPangolinEvidence(g.id, snapshot); assert.equal(g.score(g.ids[2]).penaltyScore, -3);
  exception(g, true);
  assert.equal(evidence(g).source, 'judge'); assert.equal(evidence(g).verdict, 'satisfied');
  assert.equal(evidence(g).details.cannotPlay, true); assert.equal(g.score(g.ids[2]).penaltyScore, 0);
  g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  exception(g, false);
  assert.equal(evidence(g).verdict, 'violation'); assert.equal(evidence(g).details.cannotPlay, false);
  assert.equal(g.score(g.ids[2]).penaltyScore, -3);
  exception(g, false); assert.equal(g.room().current.formalExecutionPenalties.length, 1);
  assert.deepEqual(g.request().collaboration, before);
  assert.deepEqual(g.request().judgeUpdates.filter(item => item.kind === 'ingest_pangolin_exception').map(item => item.cannotPlay), [true, false, false]);
});

test('exception fields cannot supply their own board, verdict, stale digest or missing explanation', () => {
  const g = pangolinFixture({ reflect: 2 }); g.engine.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g));
  for (const extra of [{ evidenceDigest: '0'.repeat(64) }, { note: '' }, { note: 'x'.repeat(501) },
    { observedCount: 0 }, { verdict: 'satisfied' }, { gameRound: 3 }, { cannotPlay: 'yes' }])
    g.rejectUnchanged(() => exception(g, true, extra));
  const payload = { requestId: g.requestId, playerId: g.ids[2], gameRound: 1, cannotPlay: true,
    evidenceDigest: evidence(g).currentIngestEvidence.digest, note: '没有本人权限' };
  g.rejectUnchanged(() => g.act(g.actors[2], 'record_ingest_pangolin_exception', payload));
  g.rejectUnchanged(() => g.engine.applyCompanionAction(g.id, { type: 'record_ingest_pangolin_exception', ...payload }));
});

test('an exception cannot use an old complete judge board after current evidence disappears or has a minion', () => {
  for (const openings of [[], [{ count: 1 }]]) {
    const g = pangolinFixture({ reflect: 2 }); g.engine.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g));
    exception(g, true); g.engine.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g, openings));
    assert.equal(evidence(g).source, 'judge'); assert.equal(evidence(g).verdict, 'satisfied');
    g.rejectUnchanged(() => exception(g, false));
  }
});

test('an exception only belongs to the actual reflected play requirement, with a complete empty board', () => {
  const native = pangolinFixture(); native.engine.applyIngestPangolinEvidence(native.id, pangolinSnapshot(native));
  native.rejectUnchanged(() => exception(native, true));
  const reflected = pangolinFixture({ reflect: 2 }); reflected.engine.applyIngestPangolinEvidence(reflected.id, pangolinSnapshot(reflected, [{ count: 1 }]));
  reflected.rejectUnchanged(() => exception(reflected, true));
});

test('exception decisions preserve an explicit manual penalty review in either direction', () => {
  for (const active of [true, false]) {
    const g = pangolinFixture({ reflect: 2 }); g.engine.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g));
    const penalty = g.room().current.formalExecutionPenalties[0];
    g.act(g.judge, 'review_formal_execution_penalty', { penaltyId: penalty.id, active, note: '明确保留单独裁判罚分决定' });
    exception(g, true); assert.equal(g.room().current.formalExecutionPenalties[0].active, active);
    exception(g, false); assert.equal(g.room().current.formalExecutionPenalties[0].active, active);
  }
});

test('real evidence closes the native v2 execution even when the new engine never created a legacy collaboration', () => {
  const g = pangolinFixture(); delete g.request().collaboration; delete g.request().executionWorkflowVersion;
  g.room().settings.automaticReferee = false;
  const targets = runtimeSkillEffect(g.room(), g.request()).targetIds;
  const snapshot = pangolinSnapshot(g, targets.flatMap(playerId => [1, 2].map(round => ({ local: g.ids.indexOf(playerId), opponent: 0, round }))));
  g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  assert.equal(g.request().executionConfirmed, true); assert.equal(g.request().collaboration, undefined);
  g.act(g.judge, 'finish_game'); assert.equal(g.room().phase, 'postgame');
});

test('a God effect starting after both opening rounds is inactive without fabricating either opening evidence', () => {
  const g = pangolinFixture({ borrowed: true, roomRound: 2 }); g.room().current.god.effectStartRound = 3;
  g.room().settings.automaticReferee = false;
  const result = g.engine.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g, []));
  assert.deepEqual(result.actions, []); assert.equal(g.room().current.formalExecutionEvidence, undefined);
  g.act(g.judge, 'finish_game'); assert.equal(g.room().phase, 'postgame');
});

test('a saved knowledge-only completion cannot remain an execution confirmation when real opening facts are missing', () => {
  const g = pangolinFixture(); g.request().executionConfirmed = true; g.request().executionStatus = 'confirmed';
  g.request().collaboration.completedAt = '2026-10-31T00:00:00Z';
  g.engine.applyIngestPangolinEvidence(g.id, pangolinSnapshot(g, []));
  assert.equal(g.request().executionConfirmed, false); assert.equal(g.request().executionStatus, 'pending_evidence');
  assert.equal(g.request().collaboration.completedAt, '2026-10-31T00:00:00Z', 'a saved receipt audit remains intact');
  g.rejectUnchanged(() => g.act(g.judge, 'finish_game'));
});
