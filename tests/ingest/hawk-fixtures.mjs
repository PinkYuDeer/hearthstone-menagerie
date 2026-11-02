import { TournamentEngine } from '../../lib/tournament.mjs';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';
import { roleForSkill } from '../../lib/skills.mjs';

export function hawkFixture() {
  const engine = new TournamentEngine({}, { formalSettlementGuard: () => {}, godWorkflowVersion: 1, executionWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '苍鹰事实裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `苍鹰选手${index}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '苍鹰现行领域' }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().players.forEach((player, index) => { player.accountId = `a${index + 1}`; });
  room().phase = 'pregame'; room().settings.automaticReferee = true;
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, [16, 4, 3, 2, 6, 8, 9, 14][index]]));
  act(actors[0], 'request_skill', { payload: {} }); engine.acceptFormalDeclarations(id);
  const requestId = room().current.skills.find(request => roleForSkill(room(), request) === 16).id;
  const request = () => room().current.skills.find(request => request.id === requestId);
  room().phase = 'playing'; room().settings.automaticReferee = false;
  room().formalCompanion = { enabled: true, version: 2, gameUuid: 'hawk-game', roomRound: room().roundNumber };
  room().current.companionAttemptId = 'hawk-attempt'; engine.formalSettlementGuard = null;
  return { engine, judge, actors, id, ids, room, act, requestId, request };
}

export function hawkSnapshot(g, { armor = [10, 20, 0, 0, 0, 0, 0, 0], rounds = 3, ended = true,
  picks = [], mutate = () => {} } = {}) {
  const context = { roomId: g.id, roomRound: g.room().roundNumber, gameUuid: 'hawk-game', attemptId: 'hawk-attempt', revision: 1,
    players: g.room().players, bindings: {} };
  const sources = g.ids.map((_, owner) => {
    const sourceId = `s${owner + 1}`, local = owner + 1;
    const sourceContext = { gameUuid: 'hawk-game', gameType: 'friendly', localRole: 'player', localPlayerId: local,
      perspectiveOwner: local, intervalId: 'own' };
    const source = { sourceId, accountId: `a${local}`, summary: { captureId: sourceId, throughSeq: 0, context: sourceContext, identities: {}, rounds: {} } };
    context.bindings[sourceId] = Object.fromEntries(g.ids.map((id, index) => [index + 1, id]));
    const record = (gameRound, phase, value, privateValue = false, seq = ++source.summary.throughSeq) => ({ seq, observedRound: gameRound, phase,
      visibility: privateValue ? 'owner_private' : 'public', ownerPlayerId: privateValue ? local : null, sourceContext,
      evidence: { eventId: `${sourceId}:${seq}` }, value });
    for (let gameRound = 1; gameRound <= rounds; gameRound++) {
      const round = source.summary.rounds[gameRound] = { round: gameRound, firstSeq: source.summary.throughSeq + 1,
        lastSeq: 0, players: {}, selections: {}, boundaries: [], continuity: [] };
      const seq = ++source.summary.throughSeq;
      const rows = gameRound === 1 ? armor.map((value, index) => ({ playerId: index + 1, armor: value })) : [{ playerId: local, armor: armor[owner] }];
      for (const row of rows) round.players[row.playerId] = { playerId: row.playerId,
        observations: [record(gameRound, 'recruit', { ...row, kind: 'player_snapshot', boundary: 'round_start', quality: 'observed', health: 30 }, false, seq)] };
      for (const [index, pick] of picks.entries()) if ((pick.owner ?? 1) === owner && (pick.round ?? 1) === gameRound) {
        const value = { playerId: local, kind: 'selection_picked', choiceId: pick.choiceId ?? index + 1, category: 'dark_gift_discover',
          quality: 'server_confirmed', origin: { kind: 'active_dark_gift', round: gameRound }, selected: ['chosen'], ...pick.value };
        (round.selections[value.choiceId] ??= []).push(record(gameRound, 'recruit', value, true));
      }
      if (ended && gameRound === rounds) round.boundaries.push(record(gameRound, 'complete', { localPlayerId: local, kind: 'game_ended', gameUuid: 'hawk-game' }));
      round.lastSeq = source.summary.throughSeq;
    }
    return source;
  });
  mutate(sources, context); return createRuleSnapshot({ context, sources });
}

export const applyHawk = (g, options) => g.engine.applyIngestHawkEvidence(g.id, hawkSnapshot(g, options));
export const hawkReview = (g, kind = 'execution') => g.room().current.ingestRuleReviews?.find(item => item.kind === 'hawk' && item.status === 'pending'
  && (kind === 'armor' ? item.requirement === 'hawk_initial_armor' : item.requirement === 'maximum_two_dark_gifts'));
export const reviewHawk = (g, decision, kind = 'execution', extra = {}) => {
  const row = hawkReview(g, kind); return g.act(g.judge, 'review_ingest_rule', { reviewId: row.id, digest: row.digest,
    decision, note: '核对真实初甲和主动选择范围', ...extra });
};
