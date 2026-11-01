import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { TournamentEngine } from '../lib/tournament.mjs';
import { createFormalAutomation } from '../lib/formal-automation.mjs';
import { formalPlayerEvidenceStreams } from '../lib/formal-shared-player-evidence.mjs';
import { bearImmunityWindows, finishedGameRoundFor, pufferfishExplosions, formalExecutionPenaltyScore, runtimeSkillEffect } from '../lib/skills.mjs';
import { projectRoom } from '../lib/visibility.mjs';
import { pangolinFixture, pangolinSnapshot } from './ingest/pangolin-fixtures.mjs';

// These tests deliberately exercise the authoritative engine and coordinator
// together. Every perspective is independently session-bound; no fake engine
// accepts proposals that the real server would reject.
function fixture(t, roleId, { declarations = 1, reflectedSource = false } = {}) {
  const engine = new TournamentEngine({}, { formalSettlementGuard() {}, autoConfirmScoreSkills: false });
  const judge = engine.createSession({ name: '生命周期复核裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `Lifecycle${i + 1}#100${i + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '剩余动物独立生命周期复核', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (who, type, payload = {}) => engine.action(roomId, who.token, { type, ...payload, revision: room().revision });
  actors.forEach((who, i) => act(who, 'join', { seat: i + 1 }));
  const ids = room().players.map(player => player.id), gameUuid = 'remaining-lifecycle-game';
  room().settings.automaticReferee = true;
  room().current.picks = Object.fromEntries(ids.map((id, i) => [id, i ? 3 : roleId]));
  room().phase = [13, 15, 16, 22].includes(roleId) ? 'pregame' : 'playing';
  if ([15, 26].includes(roleId)) {
    if (reflectedSource) {
      room().current.picks[ids[1]] = 12;
      act(actors[1], 'request_skill', { payload: { targetId: ids[0] } });
    }
    act(actors[0], 'rename', { name: actors[0].name });
  } else {
    const payload = roleId === 1 ? { gameRound: 10 }
      : roleId === 13 ? { gameRound: 3, targetRank: 8 }
        : roleId === 16 ? { activate: true }
          : roleId === 22 ? { gameRounds: [3, 4, 5], tribes: ['野兽'] }
            : roleId === 9 ? { gameRound: 5, effectiveRound: 6 }
              : { gameRound: 2, effectiveRound: 3 };
    for (let i = 0; i < declarations; i++) {
      act(actors[0], 'request_skill', { payload });
      assert.deepEqual(engine.acceptFormalDeclarations(roomId).waiting, []);
    }
  }
  assert.deepEqual(engine.acceptFormalDeclarations(roomId).waiting, []);
  room().phase = 'playing';
  room().current.formalCompanion = { gameUuid };
  const requestIds = room().current.skills.filter(r => r.playerId === ids[0] && r.roleId === roleId).map(r => r.id);
  assert.equal(requestIds.length, declarations);
  const sources = room().players.map((owner, i) => ({
    roomId, roundNumber: room().roundNumber, ownerPlayerId: owner.id, localGamePlayerId: i + 1,
    boundSessionId: `lifecycle-session-${i + 1}`, identity: { status: 'verified' }, gameUuid, issues: [],
    bindings: Object.fromEntries(ids.map((id, j) => [j + 1, id])),
    participants: Object.fromEntries(room().players.map((player, j) => [j + 1,
      { gamePlayerId: j + 1, roomPlayerId: player.id, fullBattleTag: player.name }])), _journal: [],
  }));
  const add = (owner, kind, data, gameRound, phase = 'recruit') => {
    const source = sources[owner], sequence = source._journal.length + 1;
    const fact = { factId: `${source.boundSessionId}:${sequence}`, kind,
      payload: { kind, sequence, sessionId: source.boundSessionId, gameRound, phase, historical: false, data } };
    source._journal.push(fact); return fact;
  };
  for (let i = 0; i < 8; i++) {
    add(i, 'game_started', { gameUuid, capabilities: ['recruit-minion-play-v1'] }, 0, 'hero_selection');
    add(i, 'round_changed', { round: roleId === 1 ? 11 : roleId === 9 ? 6 : 3, phase: 'recruit' },
      roleId === 1 ? 11 : roleId === 9 ? 6 : 3);
  }
  assert.equal(formalPlayerEvidenceStreams(room(), sources).length, 8);
  engine.formalGameProjections = id => id === roomId ? sources : [];
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const automation = createFormalAutomation({ engine, db, projections: () => sources });
  engine.formalSettlementGuard = current => automation.guard(current);
  const input = () => ({ roomId, state: { projections: sources } });
  const run = () => { const result = automation.run(input()); result.persistExtra(); return result; };
  const view = viewer => automation.visible(roomId, viewer, { projections: sources });
  const request = (index = 0) => room().current.skills.find(r => r.id === requestIds[index]);
  return { engine, judge, actors, roomId, room, act, ids, sources, add, db, automation, input, run, view, request, requestIds, roleId };
}

const fullPlayers = () => Array.from({ length: 8 }, (_, i) => ({ playerId: i + 1, placement: i + 1, health: 30, armor: i }));
const minions = count => Array.from({ length: count }, (_, i) => ({ entityId: i + 100, zone: 'PLAY', cardType: 'MINION' }));
function board(g, owner, target, count, gameRound = 3, ownCount = 1) {
  const local = owner + 1, localTarget = local === target;
  return g.add(owner, 'board_snapshot', { round: gameRound, trigger: 'combat_setup_complete', quality: 'log_local_binding',
    localPlayerId: local, opponentPlayerId: localTarget ? 1 : target,
    friendlyBoard: minions(localTarget ? count : ownCount), opponentBoard: minions(localTarget ? ownCount : count),
    friendlyBoardComplete: true, opponentBoardComplete: true }, gameRound, 'combat');
}
function bindTarget(g) {
  if (g.roleId === 10) g.add(0, 'combat_pairing', { round: 3, playerId: 1, opponentPlayerId: 8 }, 3);
  else g.add(0, 'player_snapshot', { round: g.roleId === 16 ? 1 : 3,
    boundary: 'round_start', players: fullPlayers() }, g.roleId === 16 ? 1 : 3);
  g.run();
  const effect = runtimeSkillEffect(g.room(), g.request());
  assert.ok(effect.targetIds.includes(g.ids[7]), 'the real first binding must include player eight');
}
function violate(g) {
  if (g.roleId === 10) board(g, 0, 8, 7);
  if (g.roleId === 16) for (const choiceId of [1, 2, 3]) g.add(7, 'selection_picked', {
    quality: 'server_confirmed', origin: { kind: 'active_dark_gift' }, choiceId, playerId: 8, selected: [{ cardId: 'gift' }],
  }, 3);
  g.run();
  if (g.roleId !== 13) assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), -3);
}
function contradictTarget(g, variant = 1) {
  if (g.roleId === 10) return g.add(variant, 'combat_pairing', { round: 3, playerId: 1, opponentPlayerId: 8 - variant }, 3);
  const players = fullPlayers();
  if (g.roleId === 16) players[7].armor = variant - 1;
  else [players[7].placement, players[7 - variant].placement] = [players[7 - variant].placement, players[7].placement];
  return g.add(variant, 'player_snapshot', { round: g.roleId === 16 ? 1 : 3,
    boundary: 'round_start', players }, g.roleId === 16 ? 1 : 3);
}
const targetReview = (g, conflict = g.request().formalTargetConflicts[0]) => ({
  requestId: g.requestIds[0], scope: conflict.scope, digest: conflict.digest, confirmed: true, note: '裁判已核对原登记及边界证据，维持当前目标',
});
const dbSnapshot = g => g.db.prepare('SELECT * FROM formal_automation_states ORDER BY room_id, round_number').all().map(r => ({ ...r }));
function atomicFailure(g, action, expected = error => error.status === 409) {
  const before = structuredClone(g.engine.serialize()), state = dbSnapshot(g);
  assert.throws(action, expected);
  assert.deepEqual(g.engine.serialize(), before, 'rejected action must preserve the authoritative room');
  assert.deepEqual(dbSnapshot(g), state, 'rejected action must preserve coordinator persistence');
}
const targetRequirements = g => g.view({ isJudge: true }).requirements.filter(r => r.skillRequestId === g.requestIds[0] && r.judgeReview);

for (const roleId of [10, 13, 16]) test(`role ${roleId}: late target conflict suspends the real lifecycle and judge review survives coordinator replay`, t => {
  const g = fixture(t, roleId); bindTarget(g); violate(g); contradictTarget(g); g.run();
  assert.equal(g.request().executionConfirmed, false);
  assert.equal(g.request().executionStatus, 'conflict');
  assert.equal(g.request().formalTargetConflicts.length, 1);
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), 0);
  const requirements = targetRequirements(g);
  assert.equal(requirements.length, 1); assert.deepEqual(requirements[0].registrationForms, []);
  const conflict = g.view({ isJudge: true }).targetConflicts[0];
  assert.ok(conflict.evidenceFactIds.length);
  atomicFailure(g, () => g.act(g.actors[0], 'review_formal_target_conflict', targetReview(g)), /裁判/);
  for (const change of [p => { p.digest = 'stale'; }, p => { p.confirmed = false; }, p => { p.note = ''; }, p => { p.scope = 'missing'; }]) {
    const payload = targetReview(g); change(payload);
    atomicFailure(g, () => g.act(g.judge, 'review_formal_target_conflict', payload));
  }
  atomicFailure(g, () => g.automation.conflict(g.input(), { playerId: g.ids[0] }, {
    issueKey: requirements[0].key, confirmed: true,
  }).persistExtra());
  assert.equal(g.request().formalTargetConflicts[0].reviewedAt, undefined);
  g.act(g.judge, 'review_formal_target_conflict', targetReview(g));
  g.run(); g.run();
  assert.equal(targetRequirements(g).length, 0, 'same evidence must not regenerate the reviewed target conflict');
  assert.notEqual(g.request().executionStatus, 'conflict');
  assert.equal(g.view({ isJudge: true }).targetConflicts.length, 0);
  assert.deepEqual(g.view({ isJudge: true }).issues, []);
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), roleId === 13 ? 0 : -3);
  if (roleId !== 13) assert.equal(g.room().current.formalExecutionPenalties.length, 1);
  assert.deepEqual(g.request().collaboration?.acknowledgedPlayerIds ?? [], []);
  assert.equal(g.request().collaboration?.completedAt ?? null, null);
  atomicFailure(g, () => g.act(g.judge, 'review_formal_target_conflict', targetReview(g)));
  const reviewedDigest = g.request().formalTargetConflicts[0].digest;
  contradictTarget(g, 2); g.run();
  assert.notEqual(g.request().formalTargetConflicts[0].digest, reviewedDigest, 'new relevant evidence must reopen the exact reviewed scope');
  assert.equal(g.request().executionStatus, 'conflict');
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), 0);
  g.act(g.judge, 'review_formal_target_conflict', targetReview(g)); g.run(); g.run();
  assert.equal(targetRequirements(g).length, 0);
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), roleId === 13 ? 0 : -3);
});

// Lion targets the effect round's last actual elimination. It has no living
// binding or combat-start surrender verdict, so its lifecycle conflict is a
// trusted elimination fact that contradicts the registered elimination round.
test('role 1: contradicting actual-elimination evidence suspends the decree and judge review survives coordinator replay', t => {
  const g = fixture(t, 1);
  g.act(g.judge, 'set_elimination_round', { playerId: g.ids[7], gameRound: 11 });
  g.add(7, 'player_outcome', { playerId: 8, eliminated: true, playState: 'LOST', finalPlacement: 8 }, 11, 'combat');
  g.run();
  assert.deepEqual(runtimeSkillEffect(g.room(), g.request()).targetIds, [g.ids[7]]);
  assert.equal(g.request().formalTargetConflicts?.length ?? 0, 0);
  g.add(6, 'player_outcome', { playerId: 8, eliminated: true, playState: 'LOST', finalPlacement: 8 }, 12, 'combat');
  g.run();
  assert.equal(g.request().executionStatus, 'conflict');
  assert.equal(g.request().formalTargetConflicts.length, 1);
  assert.notEqual(g.request().executionConfirmed, true);
  assert.equal(targetRequirements(g).length, 1);
  atomicFailure(g, () => g.act(g.actors[0], 'review_formal_target_conflict', targetReview(g)), /裁判/);
  g.act(g.judge, 'review_formal_target_conflict', targetReview(g));
  g.run(); g.run();
  assert.equal(targetRequirements(g).length, 0, 'same evidence must not regenerate the reviewed target conflict');
  assert.notEqual(g.request().executionStatus, 'conflict');
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), 0, 'Lion never derives a combat-start surrender penalty');
});

for (const roleId of [10, 13, 16]) test(`role ${roleId}: changed live target evidence invalidates a previously displayed review before another coordinator run`, t => {
  const g = fixture(t, roleId); bindTarget(g); contradictTarget(g); g.run();
  const stale = targetReview(g); contradictTarget(g, 2);
  atomicFailure(g, () => g.act(g.judge, 'review_formal_target_conflict', stale));
  g.run();
  assert.notEqual(g.request().formalTargetConflicts[0].digest, stale.digest);
  atomicFailure(g, () => g.act(g.judge, 'review_formal_target_conflict', stale));
  g.act(g.judge, 'review_formal_target_conflict', targetReview(g)); g.run();
  assert.equal(targetRequirements(g).length, 0);
});

test('target conflict evidence stays private in the coordinator and current/archived room projections', t => {
  const g = fixture(t, 10); bindTarget(g); contradictTarget(g); g.run();
  g.room().rounds.push({ roundNumber: 0, skills: structuredClone(g.room().current.skills) });
  for (const viewer of [{}, { playerId: g.ids[0] }, { playerId: g.ids[7] }, { playerId: g.ids[3] }]) {
    assert.deepEqual(g.view(viewer).targetConflicts, []);
    const projected = projectRoom(g.room(), viewer);
    assert.ok(!projected.current.skills?.some(r => Object.hasOwn(r, 'formalTargetConflicts')));
    assert.ok(!projected.rounds.some(round => round.skills?.some(r => Object.hasOwn(r, 'formalTargetConflicts'))));
    assert.ok(!JSON.stringify(g.view(viewer)).includes('candidateTargetIds'));
  }
  assert.equal(g.view({ isJudge: true }).targetConflicts.length, 1);
  assert.ok(projectRoom(g.room(), { isJudge: true }).current.skills.some(r => r.formalTargetConflicts?.length));
});

function foxConflict(t, options) {
  const g = fixture(t, 10, options); bindTarget(g); board(g, 0, 8, 7); g.run();
  assert.equal(g.room().current.formalExecutionPenalties.length, 1);
  board(g, 7, 8, 6); g.run();
  const evidence = index => g.room().current.formalExecutionEvidence.find(e => e.requestId === g.requestIds[index]
    && e.playerId === g.ids[7] && e.gameRound === 3 && e.requirement === 'maximum_six_minions');
  const review = (index = 0, count = 6) => ({ requestId: g.requestIds[index], playerId: g.ids[7], gameRound: 3,
    requirement: 'maximum_six_minions', conflictDigest: evidence(index).conflictDigest,
    verdict: count > 6 ? 'violation' : 'satisfied', details: { windowClosed: true, observedCount: count }, note: '核对完整开战画面后的裁判结论' });
  return { ...g, evidence, review };
}
for (const count of [6, 7]) test(`Fox execution conflict accepts a real judge ${count > 6 ? 'violation' : 'satisfaction'} and does not repeat on replay`, t => {
  const g = foxConflict(t);
  assert.equal(g.evidence(0).verdict, 'conflict');
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), 0);
  const requirement = targetRequirements(g)[0]; assert.ok(requirement);
  atomicFailure(g, () => g.automation.conflict(g.input(), { playerId: g.ids[7] }, { issueKey: requirement.key, confirmed: true }).persistExtra());
  atomicFailure(g, () => g.act(g.actors[7], 'review_formal_execution_evidence', g.review(0, count)), /裁判/);
  for (const change of [p => { p.conflictDigest = 'stale'; }, p => { p.note = ''; },
    p => { p.details.observedCount = count > 6 ? 6 : 7; }, p => { p.gameRound = 4; }, p => { p.playerId = g.ids[3]; }]) {
    const payload = g.review(0, count); change(payload);
    atomicFailure(g, () => g.act(g.judge, 'review_formal_execution_evidence', payload), error => [400, 409].includes(error.status));
  }
  g.act(g.judge, 'review_formal_execution_evidence', g.review(0, count)); g.run(); g.run();
  assert.equal(g.evidence(0).verdict, count > 6 ? 'violation' : 'satisfied');
  assert.equal(g.evidence(0).source, 'judge');
  assert.equal(targetRequirements(g).length, 0);
  assert.deepEqual(g.view({ isJudge: true }).issues, []);
  assert.equal(g.room().current.formalExecutionPenalties.length, 1);
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), count > 6 ? -3 : 0);
});

test('two real Fox declarations share one penalty and reviewing one satisfaction preserves the other violation', t => {
  const g = foxConflict(t, { declarations: 2 });
  assert.deepEqual(g.room().current.formalExecutionPenalties[0].sourceRequestIds.toSorted(), g.requestIds.toSorted());
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), 0);
  g.act(g.judge, 'review_formal_execution_evidence', g.review(0, 7));
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), -3);
  g.act(g.judge, 'review_formal_execution_evidence', g.review(1, 6)); g.run(); g.run();
  assert.equal(g.room().current.formalExecutionPenalties.length, 1);
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), -3);
  assert.equal(g.view({ isJudge: true }).executionConflicts.length, 0);
});

test('new live Fox board evidence invalidates a displayed execution review before the next coordinator run', t => {
  const g = foxConflict(t), stale = g.review(0, 6);
  board(g, 2, 8, 5);
  atomicFailure(g, () => g.act(g.judge, 'review_formal_execution_evidence', stale));
  g.run();
  assert.notEqual(g.evidence(0).conflictDigest, stale.conflictDigest);
  atomicFailure(g, () => g.act(g.judge, 'review_formal_execution_evidence', stale));
  g.act(g.judge, 'review_formal_execution_evidence', g.review(0, 6)); g.run();
  assert.equal(targetRequirements(g).length, 0);
});

for (const conflictKind of ['target', 'execution']) test(`a manually revoked Fox penalty is never revived by ${conflictKind} review or repeated automation`, t => {
  const g = fixture(t, 10); bindTarget(g); board(g, 0, 8, 7); g.run();
  const penaltyId = g.room().current.formalExecutionPenalties[0].id;
  g.act(g.judge, 'review_formal_execution_penalty', { penaltyId, active: false, note: '裁判已独立撤销本次罚分' });
  if (conflictKind === 'target') {
    contradictTarget(g); g.run(); g.act(g.judge, 'review_formal_target_conflict', targetReview(g));
  } else {
    board(g, 7, 8, 6); g.run();
    const e = g.room().current.formalExecutionEvidence.find(e => e.verdict === 'conflict');
    g.act(g.judge, 'review_formal_execution_evidence', { requestId: e.requestId, playerId: e.playerId, gameRound: e.gameRound,
      requirement: e.requirement, conflictDigest: e.conflictDigest, verdict: 'violation',
      details: { windowClosed: true, observedCount: 7 }, note: '违规事实成立，但保留独立撤销罚分决定' });
  }
  g.run(); g.run();
  assert.equal(g.room().current.formalExecutionPenalties.length, 1);
  assert.equal(g.room().current.formalExecutionPenalties[0].active, false);
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), 0);
});

test('current v2 Pangolin source reflection keeps the actual prohibition and both opening-round penalties', () => {
  const g = pangolinFixture({ reflect: 0 });
  assert.ok(runtimeSkillEffect(g.room(), g.request()).targetIds.includes(g.ids[0]));
  const snapshot = pangolinSnapshot(g, [1, 2].map(round => ({ local: 0, opponent: 2, round, count: 1 })));
  const first = g.engine.applyIngestPangolinEvidence(g.id, snapshot), replay = g.engine.applyIngestPangolinEvidence(g.id, snapshot);
  const own = g.room().current.formalExecutionEvidence.filter(e => e.requestId === g.requestId && e.playerId === g.ids[0]);
  assert.equal(own.length, 2);
  assert.ok(own.every(e => e.requirement === 'do_not_play_minion' && e.verdict === 'violation'));
  assert.ok(!g.room().current.formalExecutionEvidence.some(e => e.requestId === g.requestId && e.playerId === g.ids[0] && e.requirement === 'play_minion'));
  assert.equal(g.score(g.ids[0]).penaltyScore, -6);
  assert.deepEqual(first.reviewPlans, []); assert.deepEqual(replay.actions, []);
});

for (const positiveUpgrade of [false, true]) test(`Rabbit ${positiveUpgrade ? 'observed upgrade' : 'initial inability assessment'} stays provisional until combat through the coordinator`, t => {
  const g = fixture(t, 9);
  for (let i = 0; i < 8; i++) {
    g.add(i, 'player_snapshot', { boundary: 'round_start', players: [{ playerId: i + 1, tavernTier: 3 }] }, 6);
    if (positiveUpgrade) g.add(i, 'player_activity', { playerId: i + 1, action: 'upgrade_tavern', fromValue: 3, toValue: 4, evidence: 'tag_increase' }, 6);
    else g.add(i, 'tavern_upgrade_affordability', { round: 6, playerId: i + 1, trigger: 'trinket_selection_completed', quality: 'observed_complete',
      canUpgrade: false, upgradeCost: 7, availableCoins: 1, boardMinionCount: 0, handMinionCount: 1, coinSpellCount: 0,
      bloodCoinSpellCount: 0, corruptedCoinSpellCount: 1, shortfall: 3, board: [], boardComplete: true, handComplete: true,
      hand: [{ entityId: 60, cardId: 'BG36_303', controller: i + 1, zone: 'HAND', cardType: 'BATTLEGROUND_SPELL', definitionComplete: true, tags: {} },
        { entityId: 61, cardId: 'BGS_004', controller: i + 1, zone: 'HAND', cardType: 'MINION', definitionComplete: true, tags: {} }],
      evidence: ['estimate:upgrade_cost-available_coins-board_minions-hand_minions-coin_spells-blood_coin_spells-2*corrupted_coin_spells'] }, 6);
  }
  g.run();
  assert.equal(g.room().current.formalExecutionEvidence.length, 8);
  assert.ok(g.room().current.formalExecutionEvidence.every(e => e.details.windowClosed !== true));
  assert.notEqual(g.request().executionConfirmed, true);
  for (let i = 0; i < 8; i++) g.add(i, 'combat_start_protection', { trigger: 'combat_setup_complete',
    players: [{ playerId: i + 1, tavernTier: positiveUpgrade ? 4 : 3 }] }, 6, 'combat');
  g.run(); g.run();
  assert.ok(g.room().current.formalExecutionEvidence.every(e => e.details.windowClosed === true && e.verdict === 'satisfied'));
  assert.equal(g.request().executionConfirmed, true);
  assert.deepEqual(g.view({ isJudge: true }).issues, []);
});

const catalog = JSON.parse(readFileSync(new URL('../tools/battle-collector/src/Zoo.Collector.Core/Data/CardMetadata.254477.json', import.meta.url), 'utf8'));
const beast = catalog.groups.find(group => group.races.includes('BEAST'));
const beastEntity = entityId => ({ entityId, cardId: beast.cardIds[0], cardType: 'MINION', zone: 'PLAY', definitionComplete: true, tags: {},
  metadata: { races: beast.races, catalogBuild: catalog.build, gameBuild: catalog.build,
    catalogVersionStatus: 'build_match', catalogSourceSha256: catalog.sourceSha256 } });
for (const ended of ['owner_death', 'game_end']) test(`Peacock requires reached rounds only after ${ended}`, t => {
  const g = fixture(t, 22);
  g.add(0, 'board_snapshot', { round: 3, trigger: 'combat_setup_complete', quality: 'log_local_binding', localPlayerId: 1, opponentPlayerId: 2,
    friendlyBoard: [beastEntity(1)], opponentBoard: [beastEntity(2)], friendlyBoardComplete: true, opponentBoardComplete: true }, 3, 'combat');
  g.run();
  assert.equal(g.room().current.battleReports.filter(r => r.skillRequestId === g.requestIds[0]).length, 1);
  if (ended === 'owner_death') g.act(g.judge, 'set_elimination_round', { playerId: g.ids[0], gameRound: 3 });
  else {
    g.room().current.rankings = [...g.ids];
    g.act(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: 3 });
  }
  g.run(); g.run();
  const requirements = g.view({ isJudge: true }).requirements.filter(r => r.skillRequestId === g.requestIds[0]);
  assert.deepEqual(requirements, []);
  assert.deepEqual(g.view({ isJudge: true }).issues, []);
});

for (const ended of ['owner_death', 'game_end']) test(`Peacock retains an unreported reached round after ${ended}`, t => {
  const g = fixture(t, 22);
  if (ended === 'owner_death') g.act(g.judge, 'set_elimination_round', { playerId: g.ids[0], gameRound: 3 });
  else {
    g.room().current.rankings = [...g.ids];
    g.act(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: 3 });
  }
  g.run();
  const requirements = g.view({ isJudge: true }).requirements.filter(r => r.skillRequestId === g.requestIds[0] && r.kind === 'manual_battle');
  assert.deepEqual(requirements.map(r => r.gameRound), [3]);
});

for (const roleId of [10, 16]) test(`role ${roleId}: judge correction never carries the old recipient penalty into the corrected execution`, t => {
  const g = fixture(t, roleId); bindTarget(g); violate(g); contradictTarget(g); g.run();
  const oldPenalty = g.room().current.formalExecutionPenalties.find(p => p.playerId === g.ids[7]);
  assert.equal(oldPenalty.active, false);
  g.act(g.judge, 'revise_skill', { requestId: g.requestIds[0], note: '根据冲突证据更正实际绑定', payload: roleId === 10
    ? { targetId: g.ids[6] } : { initialArmorByPlayer: { ...g.request().payload.initialArmorByPlayer, [g.ids[7]]: 0 } } });
  const corrected = runtimeSkillEffect(g.room(), g.request());
  assert.ok(!corrected.targetIds.includes(g.ids[7]));
  assert.notEqual(g.request().executionConfirmed, true, 'the prior recipient verdict cannot close the corrected instruction');
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), 0);
  assert.equal(g.room().current.formalExecutionPenalties.find(p => p.id === oldPenalty.id).active, false);
  if (roleId === 10) board(g, 6, 7, 6);
  else for (const choiceId of [1, 2, 3]) g.add(6, 'selection_picked', {
    quality: 'server_confirmed', origin: { kind: 'active_dark_gift' }, choiceId, playerId: 7, selected: [{ cardId: 'gift' }],
  }, 3);
  // The newly supplied Fox board also proves a pairing. Refresh its target
  // evidence digest before asking the judge to review the complete evidence.
  g.run(); g.act(g.judge, 'review_formal_target_conflict', targetReview(g));
  g.run(); g.run();
  const fresh = g.room().current.formalExecutionEvidence.find(e => e.requestId === g.requestIds[0] && e.playerId === g.ids[6]
    && e.verdict === (roleId === 16 ? 'violation' : 'satisfied'));
  assert.ok(fresh, 'corrected actual recipient must be evaluated from its own relevant evidence');
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[7]), 0);
  assert.equal(formalExecutionPenaltyScore(g.room(), g.ids[6]), roleId === 16 ? -3 : 0);
  if (roleId !== 16) assert.equal(g.request().executionConfirmed, true);
  assert.deepEqual(g.view({ isJudge: true }).issues, []);
});

for (const gameRound of [8, 10]) test(`Pufferfish plus God Bear computes round ${gameRound} immunity and terminal state without recursion`, t => {
  const g = fixture(t, 26);
  g.room().phase = 'pregame';
  g.act(g.judge, 'choose_god_role', { roleId: 11 });
  g.act(g.judge, 'request_god_skill', { payload: {} });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []);
  g.room().phase = 'playing';
  g.act(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[7] });
  assert.doesNotThrow(() => g.act(g.judge, 'record_combat', { killerId: g.ids[1], victimId: g.ids[0], gameRound, lethal: true }));
  assert.doesNotThrow(() => g.act(g.judge, 'record_pufferfish_order', { rankings: [...g.ids] }));
  assert.doesNotThrow(() => g.run());
  const blasts = pufferfishExplosions(g.room());
  assert.equal(blasts.length, 1);
  assert.equal(finishedGameRoundFor(g.room()), gameRound);
  if (gameRound === 8) {
    assert.deepEqual(bearImmunityWindows(g.room()), [], 'first-game God immunity cannot survive a final round before its round-nine start');
    assert.ok(!blasts[0].protectedPlayerIds.includes(g.ids[7]));
  } else {
    assert.deepEqual(bearImmunityWindows(g.room()), [{ playerId: g.ids[7], fromRound: 9, actorType: 'god', ownerId: g.room().god.id }]);
    assert.ok(blasts[0].protectedPlayerIds.includes(g.ids[7]));
  }
});
