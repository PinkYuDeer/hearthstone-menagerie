import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { activatePassiveSkills } from '../../lib/skills.mjs';
import { evaluateIngestOpeningRule } from '../../lib/ingest-opening-rules.mjs';
import { contentHash } from '../../services/ingest/store.mjs';
import { openingFixture, openingSnapshot, openingMinion, applyOpening, testOpeningCatalog, openingRegistration,
  openingReview, reviewOpening, addOpeningTerminal } from './opening-fixtures.mjs';

const evaluate = (g, snapshot, gameRound = 6, getVerifiedCardCatalog = () => testOpeningCatalog()) => evaluateIngestOpeningRule({ room: g.room(),
  snapshot, requestId: g.requestId, gameRound, getVerifiedCardCatalog });

test('verified static catalog repairs real old-client races:null without inventing a raw CARDRACE tag', () => {
  const g = openingFixture({ animalKey: 'peacock' });
  const result = evaluate(g, openingSnapshot(g, [{ value: { friendlyBoard: [openingMinion(1, 1, 'DUAL', {
    race: null, races: null, catalogBuild: '254477', gameBuild: '255790', catalogVersionStatus: 'build_mismatch' })] } }]));
  assert.equal(result.coverage.selfCount, 1); assert.equal(result.verdict.state, 'violated');
});

test('ABERRATION is the selected 畸变怪 tribe; real NAGA remains a distinct non-neutral tribe', () => {
  const g = openingFixture({ animalKey: 'peacock' }); g.request().payload.tribes = ['畸变怪'];
  const catalog = testOpeningCatalog({ cards: { ABERRATION: { race: 'ABERRATION', races: ['ABERRATION'] }, NAGA: { race: 'NAGA', races: ['NAGA'] } } });
  const snapshot = openingSnapshot(g, [{ value: { friendlyBoard: [openingMinion(1, 1, 'ABERRATION'), openingMinion(2, 1, 'NAGA')] } }]);
  assert.equal(evaluate(g, snapshot, 6, () => catalog).coverage.selfCount, 1);
  g.request().payload.tribes = ['中立']; assert.equal(evaluate(g, snapshot, 6, () => catalog).coverage.selfCount, 0);
});

test('missing ghost flag plus actual living proof is reliable, while explicit ghost/dead contradiction cannot be selected away', () => {
  const g = openingFixture();
  assert.equal(evaluate(g, openingSnapshot(g, [{ pairValue: { ghost: null } }])).binding.proven, true);
  for (const pairValue of [{ ghost: true }, { players: [{ playerId: 1, health: 30 }, { playerId: 2, health: 0, playState: 'PLAYING' }] }]) {
    const result = evaluate(g, openingSnapshot(g, [{}, { sourceId: 'second', pairValue }]));
    assert.equal(result.verdict.state, 'conflict'); assert.equal(result.binding.proven, false);
  }
});

test('same-source build observation must precede opening and unique matching build must be available', () => {
  const g = openingFixture({ animalKey: 'peacock' });
  const late = openingSnapshot(g, [{}], sources => { sources[0].summary.rounds[6].buildObservations[0].seq = 9; sources[0].summary.throughSeq = 9; });
  assert.equal(evaluate(g, late).verdict.state, 'pending_evidence');
  const conflicting = openingSnapshot(g, [{}], sources => {
    const rows = sources[0].summary.rounds[6].buildObservations;
    rows.push({ ...structuredClone(rows[0]), value: { ...rows[0].value, build: '254477' } });
  });
  assert.equal(evaluate(g, conflicting).verdict.state, 'pending_evidence');
});

test('one synchronous transaction pins the verified catalog even if an injected registry changes its answer', () => {
  const g = openingFixture({ animalKey: 'peacock' }); let calls = 0;
  applyOpening(g, [{}, { round: 8 }, { round: 10 }], { getVerifiedCardCatalog: () => { calls++; return testOpeningCatalog({ revision: calls }); } });
  assert.equal(calls, 1); assert.equal(g.room().current.battleReports.length, 3);
  assert.ok(g.room().current.ingestOpeningRegistrations.every(item => item.catalogDependencies.every(catalog => catalog.revision === 1)));
});

for (const boundary of [false, true]) test(`real ${boundary ? 'own end' : 'terminal player'} exempts only later declared openings and finishes with the earlier true report`, () => {
  const g = openingFixture({ animalKey: 'peacock' });
  const snapshot = openingSnapshot(g, [{}], sources => addOpeningTerminal(sources, { boundary }));
  g.engine.applyIngestOpeningEvidence(g.id, snapshot, { getVerifiedCardCatalog: () => testOpeningCatalog() });
  assert.equal(g.room().current.battleReports.length, 1);
  assert.equal(openingRegistration(g, 'peacock_opening_counts', 8).status, 'not_applicable');
  assert.equal(openingRegistration(g, 'peacock_opening_counts', 10).status, 'not_applicable');
  g.act(g.judge, 'finish_game'); assert.ok(['postgame', 'settlement'].includes(g.room().phase));
});

test('same-round terminal and bare health zero do not waive that actual opening; late end does not cover a historical missing board', () => {
  for (const terminalRound of [6, 11]) {
    const g = openingFixture({ animalKey: 'peacock' });
    const snapshot = openingSnapshot(g, [{ board: false }], sources => addOpeningTerminal(sources, { round: terminalRound }));
    g.engine.applyIngestOpeningEvidence(g.id, snapshot); assert.equal(g.room().current.battleReports.length, 0);
    g.rejectUnchanged(() => g.act(g.judge, 'finish_game'));
  }
  const g = openingFixture({ animalKey: 'peacock' });
  const snapshot = openingSnapshot(g, [{}], sources => addOpeningTerminal(sources, { playState: 'PLAYING' }));
  assert.equal(evaluate(g, snapshot, 8).verdict.state, 'pending_evidence');
});

test('a primary third-party observed terminal may exempt the source, but a third-party own end cannot', () => {
  const g = openingFixture({ animalKey: 'peacock' });
  const observations = [{}, { local: 2, opponent: 3, board: false }];
  const snapshot = openingSnapshot(g, observations, sources => addOpeningTerminal(sources, { local: 2, target: 0 }));
  assert.equal(evaluate(g, snapshot, 8).verdict.state, 'not_applicable');
  const otherEnd = openingSnapshot(g, observations, sources => addOpeningTerminal(sources, { local: 2, target: 0, boundary: true }));
  assert.equal(evaluate(g, otherEnd, 8).verdict.state, 'pending_evidence');
});

test('old source round-zero retrospective gap intersects the opening and cannot be hidden by round filtering', () => {
  const g = openingFixture({ animalKey: 'peacock' });
  const snapshot = openingSnapshot(g, [{}], sources => {
    const source = sources[0]; source.summary.throughSeq = 5; source.summary.rounds[0] = { round: 0, firstSeq: 5, lastSeq: 5, continuity: [{
      seq: 5, phase: 'recruit', observedRound: 0, visibility: 'public', ownerPlayerId: null, sourceContext: source.summary.context, evidence: { eventId: 'retro-gap' },
      value: { reason: 'coverage_gap', appliesFromSeq: 1, appliesThroughSeq: 100 } }] };
  });
  assert.equal(evaluate(g, snapshot).verdict.state, 'pending_evidence');
});

test('fresh conflicting evidence opens a real review without inventing report or penalty, and recovery closes the unreviewed conflict', () => {
  for (const animalKey of ['fox', 'peacock']) {
    const g = openingFixture({ animalKey });
    applyOpening(g, [{}, { sourceId: 'alternate', opponent: 2 }]);
    assert.ok(openingReview(g)); assert.equal(g.room().current.battleReports.length, 0);
    assert.equal(g.room().current.formalExecutionPenalties?.length ?? 0, 0);
    applyOpening(g); assert.equal(openingReview(g), undefined);
    assert.ok(animalKey === 'fox' ? g.room().current.formalExecutionEvidence.length === 1 : g.room().current.battleReports.length === 1);
  }
});

test('same-original complete proof automatically restores an unreviewed suspended report without changing its ID', () => {
  const g = openingFixture({ animalKey: 'peacock' }); applyOpening(g); const reportId = g.room().current.battleReports[0].id;
  applyOpening(g, [{ board: false }]); assert.equal(g.room().current.battleReports[0].status, 'suspended');
  applyOpening(g); assert.equal(g.room().current.battleReports[0].status, 'approved'); assert.equal(openingReview(g), undefined);
  assert.equal(g.room().current.battleReports[0].id, reportId);
});

test('fox count review keeps a complete original conclusion, restores -3 and respects both manual penalty directions', () => {
  for (const active of [true, false]) {
    const g = openingFixture(); applyOpening(g, [{ opponentCount: 7 }]); const penalty = g.room().current.formalExecutionPenalties[0];
    g.act(g.judge, 'review_formal_execution_penalty', { penaltyId: penalty.id, active, note: '裁判独立确认罚分生效状态' });
    applyOpening(g, [{ opponentCount: 5 }]); assert.equal(openingReview(g, 'maximum_six_minions').canKeep, true);
    reviewOpening(g, 'keep', 'maximum_six_minions');
    assert.equal(g.room().current.formalExecutionEvidence[0].verdict, 'violation');
    assert.equal(g.score(g.ids[1]).penaltyScore, active ? -3 : 0);
    applyOpening(g, [{ opponentCount: 0 }]); assert.equal(g.score(g.ids[1]).penaltyScore, active ? -3 : 0);
  }
});

test('judge review requires current digest, exact schema and an actual judge; replay never stales the same scoped conflict', () => {
  const g = openingFixture({ animalKey: 'peacock' }); applyOpening(g); applyOpening(g, [{ count: 1 }]); const first = openingReview(g);
  for (const extra of [{ digest: '0'.repeat(64) }, { note: '' }, { injectedCount: 7 }]) g.rejectUnchanged(() => reviewOpening(g, 'keep', null, extra));
  g.rejectUnchanged(() => g.act(g.actors[0], 'review_ingest_rule', { reviewId: first.id, digest: first.digest, decision: 'keep', note: '不能冒充裁判' }));
  applyOpening(g, [{ count: 1 }]); assert.equal(openingReview(g).digest, first.digest);
  assert.equal(openingReview(g).id, first.id);
});

test('late changed declared rounds or tribes pauses old real reports and allows only withdraw of the obsolete scope', () => {
  for (const payload of [{ gameRounds: [7, 8, 10] }, { tribes: ['恶魔'] }]) {
    const g = openingFixture({ animalKey: 'peacock' }); applyOpening(g); g.room().phase = 'settlement';
    g.act(g.judge, 'revise_skill', { requestId: g.requestId, payload });
    assert.equal(g.room().current.battleReports[0].status, 'suspended');
    applyOpening(g); assert.equal(openingReview(g, 'peacock_opening_counts').canKeep, false);
    g.rejectUnchanged(() => reviewOpening(g, 'keep', 'peacock_opening_counts'));
    reviewOpening(g, 'withdraw', 'peacock_opening_counts'); assert.equal(g.score(g.ids[0]).skillScore, 0);
  }
});

test('removed declaration generates withdraw-only review and never calls runtime helpers with undefined', () => {
  const g = openingFixture({ animalKey: 'peacock' }); applyOpening(g); g.room().current.skills = g.room().current.skills.filter(item => item.id !== g.requestId);
  applyOpening(g); assert.equal(openingReview(g).canKeep, false); assert.equal(g.room().current.battleReports[0].status, 'suspended');
  reviewOpening(g, 'withdraw'); assert.equal(g.room().current.battleReports[0].status, 'withdrawn');
});

test('an explicit human target revision remains authoritative and cannot be replaced by automatic pair replay', () => {
  const g = openingFixture(); applyOpening(g);
  g.act(g.judge, 'revise_skill', { requestId: g.requestId, payload: { targetId: g.ids[2] } });
  applyOpening(g); assert.equal(g.request().payload.targetId, g.ids[2]); assert.equal(g.request().ingestFoxManualTarget, true);
  assert.equal(openingReview(g, 'fox_actual_opponent'), undefined);
});

test('manual approved report and later explicit human removal remain authoritative across evidence replay and restart', () => {
  const g = openingFixture({ animalKey: 'peacock' });
  g.act(g.judge, 'record_skill_battle', { skillRequestId: g.requestId, gameRound: 6, opponentId: g.ids[1], selfCount: 1, opponentCount: 1 });
  applyOpening(g); const reportId = g.room().current.battleReports[0].id;
  assert.equal(g.room().current.battleReports.length, 1); assert.equal(g.score(g.ids[0]).skillScore, -1);
  g.room().phase = 'settlement'; g.act(g.judge, 'remove_skill_battle', { reportId }); applyOpening(g);
  const restored = new TournamentEngine(g.engine.serialize()); restored.applyIngestOpeningEvidence(g.id, openingSnapshot(g), { getVerifiedCardCatalog: () => testOpeningCatalog() });
  assert.equal(restored.getPrivateRoom(g.id).current.battleReports.length, 1);
  assert.equal(restored.getPrivateRoom(g.id).current.battleReports[0].status, 'withdrawn');
});

test('real pending personal report can later be accepted by the judge without an automatic duplicate', () => {
  const g = openingFixture({ animalKey: 'peacock' });
  g.act(g.actors[0], 'record_skill_battle', { skillRequestId: g.requestId, gameRound: 6, opponentId: g.ids[1], selfCount: 1, opponentCount: 1 });
  applyOpening(g); assert.equal(openingRegistration(g).status, 'pending');
  g.act(g.judge, 'resolve_skill_battle', { reportId: g.room().current.battleReports[0].id, approved: true });
  applyOpening(g); assert.equal(openingRegistration(g).status, 'recorded'); assert.equal(g.room().current.battleReports.length, 1);
});

test('first-game God begins at round nine, later-game bound God uses declared rounds, and parrot actual use follows the same rules', () => {
  const g = openingFixture({ animalKey: 'peacock', borrowed: true });
  applyOpening(g, [{}, { round: 8 }, { round: 10 }]); assert.equal(g.room().current.battleReports.length, 0);
  Object.assign(g.room().current.god, { boundPlayerId: g.ids[0], effectStartRound: 9, boundAtGameRound: 8 });
  g.request().playerId = g.ids[0];
  applyOpening(g, [{}, { round: 8 }, { round: 10 }]); assert.deepEqual(g.room().current.battleReports.map(item => item.gameRound), [10]);
  const h = openingFixture({ animalKey: 'peacock', borrowed: true, roomRound: 2 }); applyOpening(h);
  assert.equal(h.room().current.battleReports.length, 1);
  const p = openingFixture({ animalKey: 'peacock' }), request = p.request(); request.roleId = 7; request.kind = 'use'; request.payload.copiedRoleId = 22;
  p.room().current.picks[p.ids[0]] = 7; p.room().current.skills.unshift({ id: 'copy', playerId: p.ids[0], roleId: 7, kind: 'copy', status: 'approved', payload: { copiedRoleId: 22 } });
  applyOpening(p); assert.equal(p.room().current.battleReports.length, 1); assert.equal(p.room().current.battleReports[0].roleId, 22);
});

test('explicit evidence attachments remain independent from reliable fox execution facts', () => {
  const g = openingFixture(); applyOpening(g); g.request().collaboration.requireEvidence = true; applyOpening(g);
  assert.equal(g.request().executionConfirmed, false); g.rejectUnchanged(() => g.act(g.judge, 'finish_game'));
  g.engine.attachmentResolver = (_room, _actor, _request, ids) => ids.map(id => ({ id, mime: 'image/png', name: `${id}.png` }));
  g.act(g.actors[1], 'reply_skill', { requestId: g.requestId, attachments: ['actual-fox-evidence'] });
  applyOpening(g); assert.equal(g.request().executionConfirmed, true); g.act(g.judge, 'finish_game');
});

test('wrong seal scope cannot partially bind or report, and no unrelated declaration requires a specialized snapshot', () => {
  const g = openingFixture(), snapshot = openingSnapshot(g);
  for (const key of ['roomId', 'gameUuid', 'attemptId', 'rosterDigest']) {
    const value = structuredClone(snapshot); value[key] = key === 'rosterDigest' ? '0'.repeat(64) : 'other';
    const { digest: _digest, ...body } = value;
    g.rejectUnchanged(() => g.engine.applyIngestOpeningEvidence(g.id, { ...body, digest: contentHash(body) }));
  }
  g.room().current.skills = []; assert.deepEqual(g.engine.applyIngestOpeningEvidence(g.id, null), { evaluations: [], actions: [], reviewPlans: [] });
});

test('judge can adopt complete current Peacock counts without typing them, withdrawing the old report and fixing the new real score', () => {
  const g = openingFixture({ animalKey: 'peacock' }); applyOpening(g); const oldId = g.room().current.battleReports[0].id;
  applyOpening(g, [{ opponentCount: 1 }]); const review = openingReview(g, 'peacock_opening_counts');
  assert.equal(review.canUseCurrent, true); assert.deepEqual(review.currentCounts, { selfCount: 2, opponentCount: 1, opponentId: g.ids[1], notApplicable: false });
  reviewOpening(g, 'use_current'); const reports = g.room().current.battleReports;
  assert.equal(reports.length, 2); assert.equal(reports.find(item => item.id === oldId).status, 'withdrawn');
  const current = reports.find(item => item.status === 'approved'); assert.notEqual(current.id, oldId); assert.equal(current.opponentCount, 1);
  assert.equal(g.score(g.ids[0]).skillScore, 0); assert.equal(g.score(g.ids[1]).skillScore, -1);
  applyOpening(g); assert.equal(g.room().current.battleReports.length, 2); assert.equal(g.score(g.ids[1]).skillScore, -1);
  const restored = new TournamentEngine(g.engine.serialize()); restored.applyIngestOpeningEvidence(g.id, openingSnapshot(g), { getVerifiedCardCatalog: () => testOpeningCatalog() });
  assert.deepEqual(restored.getPrivateRoom(g.id).current.battleReports, g.room().current.battleReports);
});

test('adopting current facts requires a complete current digest and cannot submit caller-chosen counts', () => {
  const g = openingFixture({ animalKey: 'peacock' }); applyOpening(g); applyOpening(g, [{ board: false }]);
  assert.equal(openingReview(g).canUseCurrent, false); g.rejectUnchanged(() => reviewOpening(g, 'use_current'));
  applyOpening(g, [{ count: 1 }]); assert.equal(openingReview(g).canUseCurrent, true);
  g.rejectUnchanged(() => reviewOpening(g, 'use_current', null, { digest: '0'.repeat(64) }));
  g.rejectUnchanged(() => reviewOpening(g, 'use_current', null, { selfCount: 7 }));
});

test('a corrected real opponent can be adopted while the old opponent conclusion cannot be kept', () => {
  const g = openingFixture({ animalKey: 'peacock' }); applyOpening(g); applyOpening(g, [{ opponent: 2, count: 1, opponentCount: 2 }]);
  const review = openingReview(g); assert.equal(review.canKeep, false); assert.equal(review.canUseCurrent, true);
  reviewOpening(g, 'use_current'); assert.equal(g.room().current.battleReports.find(item => item.status === 'approved').opponentId, g.ids[2]);
  assert.equal(g.score(g.ids[1]).skillScore, 0); assert.equal(g.score(g.ids[0]).skillScore, -1);
});

test('proven current early terminal can replace the old later report with a no-report not-applicable ruling', () => {
  const g = openingFixture({ animalKey: 'peacock' }); applyOpening(g, [{ round: 8 }]);
  const snapshot = openingSnapshot(g, [{ round: 8, pair: false, board: false }], sources => addOpeningTerminal(sources));
  g.engine.applyIngestOpeningEvidence(g.id, snapshot, { getVerifiedCardCatalog: () => testOpeningCatalog() });
  const review = openingReview(g); assert.equal(review.gameRound, 8); assert.equal(review.canUseCurrent, true); assert.equal(review.currentCounts.notApplicable, true);
  reviewOpening(g, 'use_current'); assert.equal(openingRegistration(g, 'peacock_opening_counts', 8).status, 'not_applicable');
  assert.equal(g.room().current.battleReports[0].status, 'withdrawn'); assert.equal(g.room().current.battleReports.length, 1);
});

test('a proven earlier opponent terminal contradicts later living pair claims before any automatic fox binding', () => {
  const g = openingFixture();
  const snapshot = openingSnapshot(g, [{}], sources => addOpeningTerminal(sources, { target: 1, round: 5 }));
  const result = evaluate(g, snapshot); assert.equal(result.verdict.state, 'conflict'); assert.equal(result.binding.proven, false);
  g.engine.applyIngestOpeningEvidence(g.id, snapshot); assert.equal(g.request().payload.targetId, undefined);
});

test('an actual own terminal in the effect round closes the fox notice while preserving the real opening judgment', () => {
  const g = openingFixture(); const snapshot = openingSnapshot(g, [{ opponentCount: 7 }], sources => addOpeningTerminal(sources, { round: 6 }));
  g.engine.applyIngestOpeningEvidence(g.id, snapshot);
  assert.ok(g.request().foxWindow.closedAt); assert.equal(g.request().foxWindow.endedWithGame, true);
  assert.equal(g.score(g.ids[1]).penaltyScore, -3);
});

test('simultaneous fox declarations merge the same real restriction into one -3 penalty with independent source requests', () => {
  const g = openingFixture(), original = structuredClone(g.request());
  g.room().current.skills.push({ ...original, id: 'second-fox', judgeUpdates: [] });
  applyOpening(g, [{ opponentCount: 7 }]); const penalties = g.room().current.formalExecutionPenalties;
  assert.equal(penalties.length, 1); assert.deepEqual(new Set(penalties[0].sourceRequestIds), new Set([g.requestId, 'second-fox']));
  assert.equal(g.score(g.ids[1]).penaltyScore, -3);
});

test('final-score bear, turtle and reflection transformations remain in the shared Peacock scorer', () => {
  const g = openingFixture({ animalKey: 'peacock' }); applyOpening(g, [{ opponent: 3 }]);
  assert.equal(g.score(g.ids[3]).skillScore, 0); assert.equal(g.score(g.ids[0]).skillScore, 1);
  const h = openingFixture({ animalKey: 'peacock' }); h.room().current.skills.push({ id: 'score-reflection', playerId: h.ids[1], roleId: 12,
    kind: 'use', status: 'approved', payload: { targetId: h.ids[0] } });
  applyOpening(h); assert.equal(h.score(h.ids[0]).skillScore, -1);
  assert.equal(h.room().current.battleReports[0].selfCount, 2);
  const t = openingFixture({ animalKey: 'peacock' }); t.room().current.picks[t.ids[1]] = 5; activatePassiveSkills(t.room());
  applyOpening(t); assert.equal(t.score(t.ids[1]).skillScore, 0.5);
});
