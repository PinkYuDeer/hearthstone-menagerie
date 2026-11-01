import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { runtimeSkillEffect } from '../../lib/skills.mjs';
import { refreshIngestRegistrationDisplay } from '../../lib/ingest-registration-display.mjs';
import { projectRoom } from '../../lib/visibility.mjs';
import { openingFixture, openingSnapshot, applyOpening, openingRegistration, openingReview, reviewOpening, testOpeningCatalog } from './opening-fixtures.mjs';

test('fox binds its true target then records actual 7-board -3 once, independently of retired guard and automatic setting', () => {
  for (const automatic of [true, false]) {
    const g = openingFixture(); g.room().settings.automaticReferee = automatic;
    applyOpening(g, [{ opponentCount: 7 }]);
    assert.equal(g.request().payload.targetId, g.ids[1]); assert.deepEqual(runtimeSkillEffect(g.room(), g.request()).targetIds, [g.ids[1]]);
    assert.equal(g.room().current.formalExecutionEvidence[0].verdict, 'violation');
    assert.equal(g.score(g.ids[1]).penaltyScore, -3);
    assert.equal(g.request().collaboration.acknowledgedPlayerIds.length, 0);
    applyOpening(g, [{ opponentCount: 7 }]); assert.equal(g.room().current.formalExecutionPenalties.length, 1);
    assert.equal(g.room().current.formalExecutionEvidence.length, 1);
    const restored = new TournamentEngine(g.engine.serialize());
    restored.applyIngestOpeningEvidence(g.id, openingSnapshot(g, [{ opponentCount: 7 }]));
    assert.equal(restored.getPrivateRoom(g.id).current.formalExecutionPenalties.length, 1);
  }
});

test('fox pending execution follows its first actual target and a reviewed rebind while retained conclusions keep their owner', () => {
  const g = openingFixture();
  const execution = () => openingRegistration(g, 'maximum_six_minions');
  const visibleExecution = playerId => {
    refreshIngestRegistrationDisplay(g.room());
    return projectRoom(g.room(), { playerId }).formalCompanion.registrations
      .filter(item => item.payload?.requirement === 'maximum_six_minions');
  };
  applyOpening(g, [{ pair: false, board: false }]);
  assert.equal(execution().playerId, g.ids[0]); assert.equal(execution().conclusion, undefined);
  applyOpening(g, [{ opponentCount: 7 }]);
  assert.equal(execution().playerId, g.ids[1]); assert.equal(execution().conclusion.playerId, g.ids[1]);
  assert.equal(openingRegistration(g, 'fox_actual_opponent').playerId, g.ids[0], 'binding stays with the source');
  assert.equal(visibleExecution(g.ids[1]).length, 1); assert.deepEqual(visibleExecution(g.ids[0]), []);
  assert.deepEqual(visibleExecution(g.ids[2]), []); assert.deepEqual(visibleExecution(undefined), []);
  execution().playerId = g.ids[0];
  applyOpening(g, [{ opponentCount: 7 }]);
  assert.equal(execution().playerId, g.ids[1], 'a restored mislabelled ledger uses its retained real conclusion');
  applyOpening(g, [{ opponent: 2, opponentCount: 7 }]);
  assert.equal(execution().status, 'suspended'); assert.equal(execution().playerId, g.ids[1]);
  assert.equal(visibleExecution(g.ids[1])[0].reviewRequired, true); assert.deepEqual(visibleExecution(g.ids[2]), []);
  reviewOpening(g, 'withdraw', 'fox_actual_opponent');
  applyOpening(g, [{ opponent: 2, opponentCount: 7 }]);
  assert.equal(execution().playerId, g.ids[2]); assert.equal(execution().conclusion.playerId, g.ids[2]);
  assert.equal(visibleExecution(g.ids[2]).length, 1); assert.deepEqual(visibleExecution(g.ids[1]), []);
  assert.equal(openingRegistration(g, 'fox_actual_opponent').playerId, g.ids[0]);
});

test('fox allows target-side-only complete proof and closes the real notification without waiving unknown opening', () => {
  const g = openingFixture(); applyOpening(g, [{ opponentCount: 6, value: { friendlyBoard: null, friendlyBoardComplete: false }, close: true }]);
  assert.equal(g.room().current.formalExecutionEvidence[0].verdict, 'satisfied'); assert.ok(g.request().foxWindow.closedAt);
  assert.deepEqual(runtimeSkillEffect(g.room(), g.request()).activeTargetIds, []);
  const h = openingFixture(); applyOpening(h, [{ board: false, close: true }]);
  assert.ok(h.request().foxWindow.closedAt); h.rejectUnchanged(() => h.act(h.judge, 'finish_game'));
});

test('fox reflection uses actual source board; bear immunity does not create an execution penalty', () => {
  const g = openingFixture({ reflect: 1 }); applyOpening(g, [{ count: 7, opponentCount: 0 }]);
  assert.equal(g.score(g.ids[0]).penaltyScore, -3); assert.equal(g.score(g.ids[1]).penaltyScore, 0);
  const h = openingFixture(); applyOpening(h, [{ opponent: 3, opponentCount: 7 }]);
  assert.equal(h.score(h.ids[3]).penaltyScore, 0); assert.equal(openingRegistration(h, 'maximum_six_minions').status, 'not_applicable');
});

test('peacock writes approved real battle reports and final skill scores with no fabricated receipt', () => {
  const g = openingFixture({ animalKey: 'peacock' });
  applyOpening(g, [{}, { round: 8, count: 2, opponentCount: 1 }, { round: 10, count: 0, opponentCount: 0 }]);
  assert.equal(g.room().current.battleReports.length, 3); assert.ok(g.room().current.battleReports.every(item => item.status === 'approved'));
  assert.equal(g.score(g.ids[0]).skillScore, 0); assert.equal(g.score(g.ids[1]).skillScore, -1);
  const before = g.room().current.battleReports.map(item => item.id);
  applyOpening(g, [{}, { round: 8, count: 2, opponentCount: 1 }, { round: 10, count: 0, opponentCount: 0 }]);
  assert.deepEqual(g.room().current.battleReports.map(item => item.id), before);
  assert.equal(g.request().completedAt, undefined); g.act(g.judge, 'finish_game');
});

test('peacock late count change pauses true report score and keep restores the same report under manual authority', () => {
  const g = openingFixture({ animalKey: 'peacock' }); applyOpening(g);
  const report = g.room().current.battleReports[0], reportId = report.id;
  assert.equal(g.score(g.ids[0]).skillScore, 1);
  applyOpening(g, [{ count: 1 }]); assert.equal(g.room().current.battleReports[0].status, 'suspended');
  assert.equal(g.score(g.ids[0]).skillScore, 0); assert.equal(openingReview(g).canKeep, true);
  reviewOpening(g, 'keep'); assert.equal(g.room().current.battleReports[0].id, reportId);
  assert.equal(g.room().current.battleReports[0].status, 'approved'); assert.equal(g.score(g.ids[0]).skillScore, 1);
  applyOpening(g, [{ count: 0 }]); assert.equal(g.room().current.battleReports[0].status, 'approved');
  assert.equal(g.room().current.battleReports.length, 1);
});

test('catalog revision and missing trusted package invalidate automatic report; withdraw prevents replay resurrection', () => {
  const g = openingFixture({ animalKey: 'peacock' }); applyOpening(g); const reportId = g.room().current.battleReports[0].id;
  applyOpening(g, [{}], { getVerifiedCardCatalog: () => testOpeningCatalog({ revision: 2 }) });
  assert.equal(g.room().current.battleReports[0].status, 'suspended');
  reviewOpening(g, 'withdraw'); applyOpening(g); assert.equal(g.room().current.battleReports[0].status, 'withdrawn');
  assert.equal(g.room().current.battleReports[0].id, reportId); assert.equal(g.room().current.battleReports.length, 1);
  const h = openingFixture({ animalKey: 'peacock' }); applyOpening(h); applyOpening(h, [{}], { getVerifiedCardCatalog: () => null });
  assert.equal(h.room().current.battleReports[0].status, 'suspended');
});

test('late fox target change pauses old restriction and penalty, then judge withdraw automatically authorizes fresh trustworthy rebind', () => {
  const g = openingFixture(); applyOpening(g, [{ opponentCount: 7 }]);
  g.act(g.actors[1], 'acknowledge_skill_collaboration', { requestId: g.requestId });
  applyOpening(g, [{ opponent: 2, opponentCount: 7 }]);
  assert.equal(g.score(g.ids[1]).penaltyScore, 0); assert.equal(openingReview(g, 'fox_actual_opponent').canKeep, false);
  assert.deepEqual(runtimeSkillEffect(g.room(), g.request()).activeTargetIds, []);
  reviewOpening(g, 'withdraw', 'fox_actual_opponent'); applyOpening(g, [{ opponent: 2, opponentCount: 7 }]);
  assert.equal(g.request().payload.targetId, g.ids[2]); assert.equal(g.request().ingestFoxSuspended, undefined);
  assert.deepEqual(g.request().collaboration.acknowledgedPlayerIds, []); assert.equal(g.score(g.ids[2]).penaltyScore, -3);
  assert.ok(g.request().judgeUpdates.some(item => item.kind === 'ingest_fox_binding_withdrawn' && item.previousState.collaboration.acknowledgedPlayerIds.includes(g.ids[1])));
});

test('private capability cannot be supplied by an HTTP-shaped payload and the whole domain transaction rolls back on later failure', () => {
  const g = openingFixture(); const snapshot = openingSnapshot(g);
  g.rejectUnchanged(() => g.act(g.judge, 'bind_formal_fox_opponent', { requestId: g.requestId, targetId: g.ids[1], gameRound: 6 }));
  g.rejectUnchanged(() => g.engine.applyCompanionAction(g.id, { type: 'bind_formal_fox_opponent', requestId: g.requestId, targetId: g.ids[1], gameRound: 6 }));
  const original = g.engine.action.bind(g.engine);
  g.engine.action = (...args) => { if (args[2]?.type === 'record_formal_execution_evidence') throw new Error('later-domain-failure'); return original(...args); };
  g.rejectUnchanged(() => g.engine.applyIngestOpeningEvidence(g.id, snapshot));
});
