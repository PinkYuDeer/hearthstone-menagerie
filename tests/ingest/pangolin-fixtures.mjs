import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { activatePassiveSkills, roleForSkill } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';

export function pangolinFixture({ reflect = null, borrowed = false, roomRound = 1, prebinding = false } = {}) {
  const engine = new TournamentEngine({}, { formalSettlementGuard: () => {}, godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '开场证据裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `开场选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '真实穿山甲开场证据', settings: { pregameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().players.forEach((player, index) => { player.accountId = `a${index + 1}`; });
  room().settings.automaticReferee = true;
  if (prebinding) room().betaTest = { enabled: true, started: true, fullCompanionTest: true, requiredCompanions: 8 };
  else room().formalCompanion = { enabled: true, version: 2, gameUuid: 'test-game' };
  room().current.companionAttemptId = 'test-attempt';
  room().phase = 'pregame'; room().roundNumber = roomRound;
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId,
    [borrowed ? 3 : 15, 12, 4, 11, 6, 8, 9, 10][index]]));
  if (borrowed) {
    room().current.god.borrowedRoleId = 15;
    if (roomRound > 1) Object.assign(room().current.god, { boundPlayerId: ids[0], effectStartRound: 1, boundAtGameRound: 1 });
  }
  activatePassiveSkills(room());
  if (reflect !== null) act(actors[1], 'request_skill', { payload: { targetId: ids[reflect] } });
  if (borrowed && roomRound === 1) act(judge, 'request_god_skill', { payload: {} });
  engine.acceptFormalDeclarations(id);
  for (const request of room().current.skills) for (const playerId of request.collaboration?.playerIds ?? [])
    act(actors[ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: request.id });
  act(judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(room()).waitingIds });
  room().current.rankings = [...ids];
  room().formalCompanion = { enabled: true, version: 2, gameUuid: 'test-game' };
  room().current.companionAttemptId = 'test-attempt';
  // The new dedicated entry works with the normal engine: no retired planner
  // or old formalSettlementGuard grants its authority.
  engine.formalSettlementGuard = null;
  const request = () => room().current.skills.find(item => item.status === 'approved' && roleForSkill(room(), item) === 15);
  const requestId = request().id;
  assert.ok(requestId);
  const rejectUnchanged = action => {
    const before = engine.serialize(); assert.throws(action); assert.deepEqual(engine.serialize(), before);
  };
  const score = playerId => { engine.calculateSkills(room()); return engine.results(room()).find(row => row.playerId === playerId); };
  return { engine, id, room, ids, judge, actors, act, request, requestId, rejectUnchanged, score };
}

export const minion = (entityId, controller, extra = {}) => ({ entityId, controller, cardId: 'BG_TEST',
  cardType: 'MINION', zone: 'PLAY', definitionComplete: true, ...extra });

export function pangolinSnapshot(g, openings = [{ local: 2, opponent: 4 }], mutateSources = () => {}, contextOverrides = {}) {
  const context = { roomId: g.id, roomRound: g.room().roundNumber, gameUuid: 'test-game', attemptId: 'test-attempt',
    revision: 1, players: g.room().players, bindings: {}, ...contextOverrides };
  const grouped = new Map();
  for (const [index, opening] of openings.entries()) {
    const { local = 2, opponent = 4, round = 1, count = 0, opponentCount = 0 } = opening;
    const sourceId = opening.sourceId ?? `s${local + 1}`, rawLocal = local + 1, rawOpponent = opponent + 1;
    const sourceContext = { gameUuid: 'test-game', gameType: 'friendly', localRole: 'player',
      localPlayerId: rawLocal, perspectiveOwner: rawLocal, intervalId: 'own' };
    let source = grouped.get(sourceId);
    if (!source) {
      source = { sourceId, accountId: `a${local + 1}`, summary: { captureId: sourceId, throughSeq: 0,
        context: sourceContext, identities: {}, rounds: {} } };
      grouped.set(sourceId, source);
      context.bindings[sourceId] = Object.fromEntries(g.ids.map((id, index) => [index + 1, id]));
    }
    const seq = opening.seq ?? index + 1;
    source.summary.throughSeq = Math.max(source.summary.throughSeq, seq);
    const value = { localPlayerId: rawLocal, opponentPlayerId: rawOpponent, quality: 'complete',
      trigger: 'combat_setup_complete', friendlyBoardComplete: true, opponentBoardComplete: true,
      friendlyBoard: Array.from({ length: count }, (_, index) => minion(101 + index, rawLocal)),
      opponentBoard: Array.from({ length: opponentCount }, (_, index) => minion(201 + index, rawOpponent)), ...opening.value };
    source.summary.rounds[round] ??= { round, closed: false, firstSeq: seq, lastSeq: seq, combatOpenings: [] };
    const target = source.summary.rounds[round]; target.lastSeq = Math.max(target.lastSeq, seq);
    target.combatOpenings.push({ seq, observedRound: round, phase: 'combat', visibility: 'owner_private',
      ownerPlayerId: rawLocal, sourceContext, evidence: { eventId: `${sourceId}:${seq}`, sourceSequence: seq },
      value, ...opening.record });
  }
  const sources = [...grouped.values()]; mutateSources(sources, context);
  return createRuleSnapshot({ context, sources });
}

export function addPangolinTerminal(sources, { local = 2, target = local, round = 1, boundary = false,
  phase = 'complete', playState = 'LOST', placementStatus = 'final', kind = 'game_ended', health = 0 } = {}) {
  const source = sources.find(source => source.sourceId === `s${local + 1}`), value = source.summary.rounds[round];
  const template = value.combatOpenings[0], seq = source.summary.throughSeq + 1;
  source.summary.throughSeq = seq; value.lastSeq = seq;
  const record = { ...template, seq, phase, observedRound: round, visibility: 'public', ownerPlayerId: null,
    evidence: { eventId: `${source.sourceId}:${seq}` }, value: boundary
      ? { localPlayerId: local + 1, kind } : { playerId: target + 1, playState, placementStatus, health, final: true } };
  if (boundary) value.boundaries = [record];
  else {
    value.players ??= {}; value.players[target + 1] = { playerId: target + 1, observations: [record], latest: record.value };
  }
}
