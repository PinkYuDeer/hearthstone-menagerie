import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TournamentEngine } from '../lib/tournament.mjs';
import { projectFormalAnimalAutomation } from '../lib/formal-animal-automation.mjs';
import { formalPlayerEvidenceStreams } from '../lib/formal-shared-player-evidence.mjs';
import { formalExecutionPenaltyScore } from '../lib/skills.mjs';

const catalog = JSON.parse(readFileSync(new URL('../tools/battle-collector/src/Zoo.Collector.Core/Data/CardMetadata.254477.json', import.meta.url), 'utf8'));
const beast = catalog.groups.find(group => group.races.includes('BEAST'));
const entity = entityId => ({ entityId, cardId: beast.cardIds[0], cardType: 'MINION', zone: 'PLAY',
  definitionComplete: true, tags: {}, metadata: { races: beast.races, catalogBuild: catalog.build,
    gameBuild: catalog.build, catalogVersionStatus: 'build_match', catalogSourceSha256: catalog.sourceSha256 } });

function fixture(roleId) {
  const engine = new TournamentEngine({}, { formalSettlementGuard() {}, autoConfirmScoreSkills: false });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `Boundary${i + 1}#100${i + 1}`, role: 'player' }));
  const roomId = engine.createRoom(actors[0].token, { title: '开战边界冲突回归', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (i, type, payload = {}) => engine.action(roomId, actors[i].token, { type, ...payload, revision: room().revision });
  actors.forEach((_, i) => act(i, 'join', { seat: i + 1 }));
  const ids = room().players.map(player => player.id), gameUuid = 'board-boundary-game';
  room().phase = roleId === 22 ? 'pregame' : 'playing';
  room().current.picks = Object.fromEntries(ids.map((id, i) => [id, i ? 3 : roleId]));
  act(0, 'request_skill', { payload: roleId === 22 ? { gameRounds: [3, 4, 5], tribes: ['野兽'] } : { gameRound: 2, effectiveRound: 3 } });
  assert.deepEqual(engine.acceptFormalDeclarations(roomId).waiting, []);
  room().phase = 'playing';
  room().current.formalCompanion = { gameUuid };
  const requestId = room().current.skills.find(request => request.playerId === ids[0]).id;
  const sources = room().players.map((owner, i) => {
    const sessionId = `boundary-session-${i + 1}`;
    const fact = (sequence, kind, data, gameRound, phase) => ({ factId: `${sessionId}-${sequence}`, kind,
      payload: { kind, sequence, sessionId, gameRound, phase, historical: false, data } });
    return { roomId, roundNumber: room().roundNumber, ownerPlayerId: owner.id, localGamePlayerId: i + 1,
      boundSessionId: sessionId, identity: { status: 'verified' }, gameUuid, issues: [],
      bindings: Object.fromEntries(ids.map((id, j) => [j + 1, id])),
      participants: Object.fromEntries(room().players.map((player, j) => [j + 1,
        { gamePlayerId: j + 1, roomPlayerId: player.id, fullBattleTag: player.name }])),
      _journal: [fact(1, 'game_started', { gameUuid }, 0, 'hero_selection'),
        fact(2, 'round_changed', { round: 3, phase: 'combat' }, 3, 'combat')] };
  });
  assert.equal(formalPlayerEvidenceStreams(room(), sources).length, 8, 'fixture must have eight independently trusted own streams');
  engine.formalGameProjections = id => id === roomId ? sources : [];
  if (roleId === 10) engine.applyCompanionAction(roomId, { type: 'bind_formal_fox_opponent', requestId,
    targetId: ids[1], gameRound: 3, source: 'companion', evidenceFactIds: ['actual-pairing'] });
  const project = (projections = sources, extra = {}) => projectFormalAnimalAutomation({ room: room(), projections, ...extra });
  const apply = proposal => engine.applyCompanionAction(roomId, { type: proposal.type, ...proposal.payload });
  return { engine, ids, sources, requestId, project, apply, get room() { return room(); },
    get request() { return room().current.skills.find(request => request.id === requestId); } };
}

function board(source, targetCount, complete = { friendlyBoardComplete: true, opponentBoardComplete: true }) {
  const localPlayerId = source.localGamePlayerId, targetIsLocal = localPlayerId === 2;
  const ownBoard = [entity(30)], targetBoard = Array.from({ length: targetCount }, (_, i) => entity(10 + i));
  const sessionId = source.boundSessionId;
  return { factId: `${sessionId}-opening-${targetCount}`, kind: 'board_snapshot', payload: {
    kind: 'board_snapshot', sequence: 3, sessionId, gameRound: 3, phase: 'combat', historical: false,
    data: { round: 3, trigger: 'combat_setup_complete', quality: 'log_local_binding', localPlayerId,
      opponentPlayerId: targetIsLocal ? 1 : 2,
      friendlyBoard: targetIsLocal ? targetBoard : ownBoard,
      opponentBoard: targetIsLocal ? ownBoard : targetBoard, ...complete },
  } };
}

const foxConclusions = (output, g) => output.proposals.filter(proposal => proposal.type === 'record_formal_execution_evidence'
  && proposal.payload.requestId === g.requestId && proposal.payload.playerId === g.ids[1]
  && ['satisfied', 'violation'].includes(proposal.payload.verdict));

function assertFoxConflict(output, g) {
  assert.equal(foxConclusions(output, g).length, 0, 'conflicting complete boards must not select either automatic conclusion');
  assert.ok(output.requirements.some(requirement => requirement.kind === 'evidence_conflict'
    && requirement.skillRequestId === g.requestId && requirement.playerId === g.ids[1] && requirement.gameRound === 3),
  'conflicting complete boards must require explicit evidence review for the actual recipient and round');
}

for (const reversed of [false, true]) test(`fox reconciles six/seven complete opening boards before proposing a verdict (${reversed ? 'seven first' : 'six first'})`, () => {
  const g = fixture(10);
  g.sources[0]._journal.push(board(g.sources[0], 6));
  g.sources[1]._journal.push(board(g.sources[1], 7));
  const projections = reversed ? g.sources.toReversed() : g.sources;
  assertFoxConflict(g.project(projections), g);
  assert.equal(g.room.current.formalExecutionEvidence?.length ?? 0, 0);
  assert.equal(formalExecutionPenaltyScore(g.room, g.ids[1]), 0);
});

for (const initialCount of [6, 7]) for (const retainOriginal of [true, false]) for (const reversed of [false, true]) {
  test(`fox reopens persisted ${initialCount === 6 ? 'satisfaction' : 'violation'} on a late contradictory view (${retainOriginal ? 'original retained' : 'only new view'}, ${reversed ? 'new witness first' : 'original witness first'})`, () => {
    const g = fixture(10), original = board(g.sources[0], initialCount);
    g.sources[0]._journal.push(original);
    const first = foxConclusions(g.project(), g);
    assert.equal(first.length, 1);
    assert.equal(first[0].payload.verdict, initialCount === 6 ? 'satisfied' : 'violation');
    g.apply(first[0]);
    assert.equal(formalExecutionPenaltyScore(g.room, g.ids[1]), initialCount === 7 ? -3 : 0);
    const priorPenalty = g.room.current.formalExecutionPenalties?.find(penalty => penalty.playerId === g.ids[1]);
    if (!retainOriginal) g.sources[0]._journal = g.sources[0]._journal.filter(fact => fact.factId !== original.factId);
    g.sources[1]._journal.push(board(g.sources[1], initialCount === 6 ? 7 : 6));
    const projections = reversed ? g.sources.toReversed() : g.sources;
    const output = g.project(projections, { appliedKeys: [first[0].key] });
    assertFoxConflict(output, g);
    const conflict = output.proposals.find(proposal => proposal.type === 'record_formal_execution_conflict'
      && proposal.payload.requestId === g.requestId && proposal.payload.playerId === g.ids[1]);
    assert.ok(conflict, 'late contradictions must persist conflict and suspend any earlier automatic penalty');
    g.apply(conflict);
    const evidence = g.room.current.formalExecutionEvidence.find(record => record.requestId === g.requestId
      && record.playerId === g.ids[1] && record.gameRound === 3);
    assert.equal(evidence.verdict, 'conflict');
    assert.equal(evidence.previousConclusion.verdict, initialCount === 6 ? 'satisfied' : 'violation');
    if (priorPenalty) {
      const penalty = g.room.current.formalExecutionPenalties.find(record => record.id === priorPenalty.id);
      assert.equal(penalty.active, false);
      assert.equal(penalty.suppressedByConflict, true);
    }
    assert.equal(formalExecutionPenaltyScore(g.room, g.ids[1]), 0);
    assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
    assert.equal(g.request.collaboration.completedAt, null);
    assertFoxConflict(g.project(projections, { appliedKeys: [first[0].key, conflict.key] }), g);
  });
}

for (const completeness of [
  { friendlyBoardComplete: false, opponentBoardComplete: true },
  { friendlyBoardComplete: true, opponentBoardComplete: false },
  { friendlyBoardComplete: false, opponentBoardComplete: false },
]) test(`peacock rejects nonempty boards explicitly marked incomplete (${JSON.stringify(completeness)})`, () => {
  const g = fixture(22);
  g.sources[0]._journal.push(board(g.sources[0], 1, completeness));
  const output = g.project();
  assert.ok(!output.proposals.some(proposal => proposal.type === 'record_skill_battle' && proposal.payload.skillRequestId === g.requestId));
  assert.ok(output.requirements.some(requirement => requirement.kind === 'manual_battle'
    && requirement.skillRequestId === g.requestId && requirement.gameRound === 3));
});

test('peacock records both nonempty boards when each completeness flag is explicitly true', () => {
  const g = fixture(22);
  g.sources[0]._journal.push(board(g.sources[0], 1));
  const reports = g.project().proposals.filter(proposal => proposal.type === 'record_skill_battle');
  assert.equal(reports.length, 1);
  assert.deepEqual(reports[0].payload, { skillRequestId: g.requestId, gameRound: 3, opponentId: g.ids[1], selfCount: 1, opponentCount: 1 });
});
