import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { activatePassiveSkills, roleForSkill } from '../../lib/skills.mjs';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';

export function tavernFixture({ animalKey = 'cat', reflect = null, prebinding = false, borrowed = false, roomRound = 1 } = {}) {
  const role = { cat: 8, rabbit: 9 }[animalKey];
  const engine = new TournamentEngine({}, { formalSettlementGuard: () => {}, godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '升本证据裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `升本选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '真实升本规则证据' }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().players.forEach((player, index) => { player.accountId = `a${index + 1}`; });
  room().settings.automaticReferee = true; room().settings.scheduledSkillRounds = true;
  room().phase = 'playing'; room().roundNumber = roomRound;
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, [role, 12, 4, 11, 6, 3, 2, 10][index]]));
  activatePassiveSkills(room());
  room().formalCompanion = { enabled: true, version: 2, gameUuid: 'test-game', roomRound,
    gameClockBinding: { roomRound, gameUuid: 'test-game' }, gameClockRevision: 1,
    gameClock: { gameRound: 5, phase: 'combat', evidenceFactId: 'real-clock-5' } };
  room().current.companionAttemptId = 'test-attempt';
  act(actors[0], 'request_skill', { payload: { gameRound: 5, effectiveRound: 6 } });
  engine.acceptFormalDeclarations(id);
  const request = () => room().current.skills.find(item => item.status === 'approved' && roleForSkill(room(), item) === role);
  const requestId = request().id;
  if (borrowed) {
    room().current.picks[ids[0]] = 3;
    room().current.god.borrowedRoleId = role;
    if (roomRound > 1) Object.assign(room().current.god, { boundPlayerId: ids[0], effectStartRound: 1, boundAtGameRound: 1 });
    Object.assign(request(), { actorType: 'god', ownerId: room().god.id });
  }
  if (reflect !== null) room().current.skills.push({ id: 'reflection-1', playerId: ids[1], roleId: 12,
    status: 'approved', kind: 'use', payload: { targetId: ids[reflect] } });
  if (prebinding) { delete room().formalCompanion; room().betaTest = { enabled: true, started: true, fullCompanionTest: true, requiredCompanions: 8 }; }
  room().current.rankings = [...ids]; engine.formalSettlementGuard = null;
  const rejectUnchanged = callback => { const before = engine.serialize(); assert.throws(callback); assert.deepEqual(engine.serialize(), before); };
  const score = playerId => { engine.calculateSkills(room()); return engine.results(room()).find(item => item.playerId === playerId); };
  const bind = () => { room().formalCompanion ??= { enabled: true, version: 2, gameUuid: 'test-game' }; };
  return { engine, judge, actors, ids, id, room, act, request, requestId, rejectUnchanged, score, bind };
}

export const affordabilityValue = (playerId, { canUpgrade = true, maximum = false, ...extra } = {}) => {
  const counts = { boardMinionCount: 0, handMinionCount: 0, coinSpellCount: 0, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 0 };
  return { playerId, trigger: 'round_start', quality: maximum ? 'observed_maximum_tier' : 'observed_complete', canUpgrade: !maximum && canUpgrade,
    upgradeCost: maximum ? null : 7, availableCoins: maximum ? null : canUpgrade ? 8 : 1,
    ...counts, shortfall: maximum ? null : canUpgrade ? -1 : 6, tavernTier: maximum ? 7 : 3, maximumTavernTier: maximum ? 7 : null,
    boardComplete: !maximum, handComplete: !maximum, evidence: maximum ? ['maximum_tavern_tier_observed'] : ['estimate:upgrade_cost-resources'],
    resourceProof: { version: 1, validated: true, complete: true, playerId, counts, missing: [] }, ...extra };
};

export function tavernSnapshot(g, observations = [{}], mutateSources = () => {}) {
  g.bind();
  const context = { roomId: g.id, roomRound: g.room().roundNumber, gameUuid: 'test-game', attemptId: 'test-attempt',
    revision: 1, players: g.room().players, bindings: {} };
  const sources = observations.map((observation, index) => {
    const { local = index, round = 6, start = true, close = true, upgraded = false, capacity = null,
      fromTier = capacity?.maximum ? 7 : 3, toTier = upgraded ? fromTier + 1 : fromTier } = observation;
    const rawPlayer = local + 1, sourceId = observation.sourceId ?? `s${rawPlayer}`;
    const sourceContext = { gameUuid: 'test-game', gameType: 'friendly', localRole: 'player', localPlayerId: rawPlayer,
      perspectiveOwner: rawPlayer, intervalId: 'own' };
    let seq = 0;
    const record = (phase, value) => ({ seq: ++seq, observedRound: round, phase, visibility: 'public', ownerPlayerId: null,
      sourceContext, evidence: { eventId: `${sourceId}:${seq}` }, value });
    const value = { round, closed: false, firstSeq: 1, lastSeq: 1, activities: [], continuity: [], boundaries: [], combatOpenings: [],
      protections: [], affordability: [], selections: {}, recruitment: [], buildObservations: [], players: {} };
    value.players[rawPlayer] = { playerId: rawPlayer, observations: [] };
    if (start) value.players[rawPlayer].observations.push(record('recruit', { playerId: rawPlayer, boundary: 'round_start', tavernTier: fromTier, health: 30 }));
    if (capacity) {
      const observation = record('recruit', affordabilityValue(rawPlayer, capacity));
      observation.value.resourceProof.inputDigest = 'a'.repeat(64);
      observation.value.resourceProof.inputProof = { eventId: observation.evidence.eventId };
      value.affordability.push({ ...observation, visibility: 'owner_private', ownerPlayerId: rawPlayer });
    }
    if (upgraded) value.activities.push(record('recruit', { playerId: rawPlayer, kind: 'tavern_upgraded', action: 'upgrade_tavern',
      fromTier, toTier, evidence: 'tag_increase' }));
    if (close) {
      value.players[rawPlayer].observations.push(record('combat', { playerId: rawPlayer, boundary: 'combat_setup_complete', tavernTier: toTier, health: 30 }));
      value.combatOpenings.push({ ...record('combat', { localPlayerId: rawPlayer, opponentPlayerId: (local + 1) % 8 + 1,
        quality: 'complete', trigger: 'combat_setup_complete', friendlyBoard: [], opponentBoard: [],
        friendlyBoardComplete: true, opponentBoardComplete: true }), visibility: 'owner_private', ownerPlayerId: rawPlayer });
    }
    value.lastSeq = seq;
    context.bindings[sourceId] = Object.fromEntries(g.ids.map((id, index) => [index + 1, id]));
    return { sourceId, accountId: `a${rawPlayer}`, summary: { captureId: sourceId, throughSeq: seq, context: sourceContext,
      identities: {}, rounds: { [round]: value } } };
  });
  mutateSources(sources, context);
  return createRuleSnapshot({ context, sources });
}

export const tavernEvidence = (g, playerId = g.ids[0]) => g.room().current.formalExecutionEvidence?.find(item => item.requestId === g.requestId
  && item.playerId === playerId && item.gameRound === 6);
export const pendingTavernReview = g => g.room().current.ingestRuleReviews?.find(item => item.status === 'pending');
