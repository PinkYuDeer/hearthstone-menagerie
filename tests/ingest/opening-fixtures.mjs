import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { activatePassiveSkills, roleForSkill } from '../../lib/skills.mjs';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';

export function openingFixture({ animalKey = 'fox', reflect = null, borrowed = false, roomRound = 1 } = {}) {
  const role = animalKey === 'fox' ? 10 : 22;
  const engine = new TournamentEngine({}, { formalSettlementGuard: () => {}, godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '开战核验裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `开战选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '开战领域证据' }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().players.forEach((player, index) => { player.accountId = `a${index + 1}`; });
  room().settings.automaticReferee = true; room().settings.scheduledSkillRounds = true;
  room().phase = animalKey === 'fox' ? 'playing' : 'pregame'; room().roundNumber = roomRound;
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, [role, 12, 4, 11, 6, 3, 2, 8][index]]));
  activatePassiveSkills(room());
  room().formalCompanion = { enabled: true, version: 2, gameUuid: 'test-game', roomRound,
    gameClockBinding: { roomRound, gameUuid: 'test-game' }, gameClockRevision: 1,
    gameClock: { gameRound: 5, phase: 'combat', evidenceFactId: 'real-clock-5' } };
  room().current.companionAttemptId = 'test-attempt';
  act(actors[0], 'request_skill', { payload: animalKey === 'fox' ? { gameRound: 5, effectiveRound: 6 }
    : { gameRounds: [6, 8, 10], tribes: ['龙', '元素'] } });
  engine.acceptFormalDeclarations(id);
  room().phase = 'playing';
  const request = () => room().current.skills.find(item => item.status === 'approved' && roleForSkill(room(), item) === role);
  const requestId = request().id;
  if (borrowed) {
    room().current.picks[ids[0]] = 3; room().current.god.borrowedRoleId = role;
    if (roomRound > 1) Object.assign(room().current.god, { boundPlayerId: ids[0], effectStartRound: 1, boundAtGameRound: 1 });
    Object.assign(request(), { actorType: 'god', ownerId: room().god.id });
    if (roomRound === 1) Object.assign(request(), { playerId: null, declarationPhase: 'pre', declaredBeforeBinding: true });
  }
  if (reflect !== null) room().current.skills.push({ id: 'reflection-1', playerId: ids[1], roleId: 12,
    status: 'approved', kind: 'use', payload: { targetId: ids[reflect] } });
  room().current.rankings = [...ids]; engine.formalSettlementGuard = null;
  const rejectUnchanged = callback => { const before = engine.serialize(); assert.throws(callback); assert.deepEqual(engine.serialize(), before); };
  const score = playerId => { engine.calculateSkills(room()); return engine.results(room()).find(item => item.playerId === playerId); };
  return { engine, judge, actors, ids, id, room, act, request, requestId, rejectUnchanged, score };
}

export const openingMinion = (entityId, controller, cardId = 'DRAGON', metadata = {}) => ({ entityId, controller, cardId,
  cardType: 'MINION', zone: 'PLAY', definitionComplete: true, metadata });
export const testOpeningCatalog = ({ revision = 1, build = '255790', cards = {} } = {}) => Object.freeze({ build, revision,
  payloadSha256: String(revision).repeat(64).slice(0, 64), sourceSha256: 'a'.repeat(64), cards: Object.freeze(Object.assign(Object.create(null), {
    DRAGON: { race: 'DRAGON', races: ['DRAGON'] }, DUAL: { race: 'ELEMENTAL', races: ['ELEMENTAL', 'DRAGON'] },
    ALL: { race: 'ALL', races: ['ALL'] }, NEUTRAL: { race: null, races: [] }, ...cards })) });

export function openingSnapshot(g, observations = [{}], mutateSources = () => {}) {
  const context = { roomId: g.id, roomRound: g.room().roundNumber, gameUuid: 'test-game', attemptId: 'test-attempt',
    revision: 1, players: g.room().players, bindings: {} };
  const groups = new Map();
  for (const [index, observation] of observations.entries()) {
    const { local = 0, opponent = 1, round = 6, count = 2, opponentCount = 2, pair = true, board = true, build = '255790' } = observation;
    const rawLocal = local + 1, rawOpponent = opponent + 1, sourceId = observation.sourceId ?? `s${rawLocal}`;
    const sourceContext = { gameUuid: 'test-game', gameType: 'friendly', localRole: 'player', localPlayerId: rawLocal,
      perspectiveOwner: rawLocal, intervalId: 'own' };
    let source = groups.get(sourceId);
    if (!source) {
      source = { sourceId, accountId: `a${rawLocal}`, summary: { captureId: sourceId, throughSeq: 0, context: sourceContext, identities: {}, rounds: {} } };
      groups.set(sourceId, source); context.bindings[sourceId] = Object.fromEntries(g.ids.map((id, index) => [index + 1, id]));
    }
    const record = (phase, value, visibility = 'public') => {
      const seq = ++source.summary.throughSeq;
      return { seq, observedRound: round, phase, visibility, ownerPlayerId: visibility === 'owner_private' ? rawLocal : null,
        sourceContext, evidence: { eventId: `${sourceId}:${seq}:${index}` }, value };
    };
    const value = source.summary.rounds[round] ??= { round, closed: false, firstSeq: source.summary.throughSeq + 1, lastSeq: 0,
      battles: [], combatOpenings: [], buildObservations: [], boundaries: [], players: {} };
    if (build) value.buildObservations.push(record('recruit', { kind: 'game_build_observed', build, catalogStatus: 'build_mismatch' }));
    if (pair) value.battles.push(record(observation.pairPhase ?? 'recruit', { kind: 'combat_pairing', round,
      playerId: rawLocal, localPlayerId: rawLocal, opponentPlayerId: rawOpponent, ghost: false,
      source: 'next_opponent_player_id', boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit',
      players: [{ playerId: rawLocal, health: 30 }, { playerId: rawOpponent, health: 30 }], ...observation.pairValue }));
    if (board) value.combatOpenings.push(record('combat', { localPlayerId: rawLocal, opponentPlayerId: rawOpponent,
      quality: 'complete', trigger: 'combat_setup_complete', friendlyBoardComplete: true, opponentBoardComplete: true,
      friendlyBoard: Array.from({ length: count }, (_, index) => openingMinion(101 + index, rawLocal)),
      opponentBoard: Array.from({ length: opponentCount }, (_, index) => openingMinion(201 + index, rawOpponent)), ...observation.value }, 'owner_private'));
    if (observation.close) {
      const nextRound = round + 1, seq = ++source.summary.throughSeq;
      source.summary.rounds[nextRound] = { round: nextRound, closed: false, firstSeq: seq, lastSeq: seq,
        players: { [rawLocal]: { playerId: rawLocal, observations: [{ seq, observedRound: nextRound, phase: 'recruit', visibility: 'public',
          ownerPlayerId: null, sourceContext, evidence: { eventId: `${sourceId}:${seq}` }, value: { playerId: rawLocal, boundary: 'round_start', health: 30 } }] } } };
    }
    value.lastSeq = source.summary.throughSeq;
  }
  const sources = [...groups.values()]; mutateSources(sources, context); return createRuleSnapshot({ context, sources });
}

export const applyOpening = (g, observations = [{}], options = {}) => g.engine.applyIngestOpeningEvidence(g.id,
  openingSnapshot(g, observations), { getVerifiedCardCatalog: () => testOpeningCatalog(), ...options });
export const openingRegistration = (g, requirement = 'peacock_opening_counts', round = 6) => g.room().current.ingestOpeningRegistrations
  ?.find(item => item.requestId === g.requestId && item.gameRound === round && item.requirement === requirement);
export const openingReview = (g, requirement) => g.room().current.ingestRuleReviews?.find(item => item.status === 'pending' && (!requirement || item.requirement === requirement));
export const reviewOpening = (g, decision, requirement, extra = {}) => {
  const pending = openingReview(g, requirement); return g.act(g.judge, 'review_ingest_rule', { reviewId: pending.id,
    digest: pending.digest, decision, note: '核对真实开场与当前声明', ...extra });
};

export function addOpeningTerminal(sources, { local = 0, target = local, round = 7, boundary = false, playState = 'LOST', health = 0 } = {}) {
  const source = sources.find(source => source.sourceId === `s${local + 1}`), context = source.summary.context;
  const seq = ++source.summary.throughSeq;
  const value = source.summary.rounds[round] ??= { round, closed: false, firstSeq: seq, lastSeq: seq, players: {}, boundaries: [] };
  value.lastSeq = seq;
  const record = { seq, observedRound: round, phase: 'complete', visibility: 'public', ownerPlayerId: null, sourceContext: context,
    evidence: { eventId: `${source.sourceId}:terminal:${seq}` }, value: boundary ? { localPlayerId: local + 1, kind: 'game_ended', gameUuid: 'test-game' }
      : { playerId: target + 1, playState, health, placementStatus: 'final' } };
  if (boundary) { value.boundaries ??= []; value.boundaries.push(record); }
  else { value.players ??= {}; value.players[target + 1] = { playerId: target + 1, observations: [record] }; }
}
