import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { applyIngestRoomEvents } from '#server/ingest/integration/ingest-room-projection.mjs';
import { extractRound } from '#server/ingest/service/extractors.mjs';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';

/** Canonical room record. Public views intentionally hide raw evidence pools. */
export const privateRoom = s => s.engine.getPrivateRoom(s.room.id);
export const roomFacts = s => createRoomFacts(privateRoom(s));

/** Single new-layer evidence entry. reconcileRules is the live sealed entry and
 * forwards the trusted card catalog; the old engine keeps its narrow admission. */
export const applyEvidence = (s, snapshot, options) => typeof s.engine.reconcileRules === 'function'
  ? s.engine.reconcileRules(s.room.id, snapshot, options)
  : s.engine.applyIngestFactEvidence(s.room.id, snapshot, options);

export function bindFactGame(s) {
  if (s.room.phase === 'pregame') s.act('start_game');
  // The new command layer admits the sealed game scope itself when the first
  // evidence snapshot arrives; the old projection is not a room command here.
  if (typeof s.engine.reconcileRules === 'function') return;
  applyIngestRoomEvents(s.engine, [{ cursor: 1, roomRev: 1, roomId: s.room.id, contextRevision: s.room.revision,
    eventId: 'facts-clock', sealId: 'facts-seal',
    key: [s.room.id, s.room.roundNumber, 'facts-public-game', 'game', 'game.clock', 'all'].join('/'),
    value: { available: true, gameRound: 4, phase: 'recruit', evidenceFactId: 'facts-clock' } }]);
}

// A changed capture for the same source is a later upload with a higher
// watermark; identical content keeps its original seal so explicit replays
// remain byte-for-byte no-ops. Explicit throughSeq callers keep full control.
const uploadSeqs = new WeakMap();
function nextThroughSeq(s, sourceIndex, content, floor = null) {
  let state = uploadSeqs.get(s);
  if (!state) { state = new Map(); uploadSeqs.set(s, state); }
  let row = state.get(sourceIndex);
  if (!row) { row = { next: 10, lastContent: null, lastSeq: null }; state.set(sourceIndex, row); }
  const digest = JSON.stringify(content ?? {});
  if (digest === row.lastContent) return row.lastSeq;
  const assigned = Math.max(row.next, floor ?? 0);
  row.next = assigned + 1; row.lastContent = digest; row.lastSeq = assigned;
  return assigned;
}

// Authentic aggregator inputs go through the production mapper and fixed seal.
// Tests never inject an accepted fact or an animal-specific room registration.
export function opponentFactSnapshot(s, { revision = s.room.revision, throughSeq = null, captures = [{}] } = {}) {
  const room = s.room, accountId = 'facts-owner-account';
  const context = { roomId: room.id, roomRound: room.roundNumber, gameUuid: 'facts-public-game', revision,
    attemptId: room.current.companionAttemptId ?? null,
    players: room.players.map((player, index) => ({ ...player, accountId: index === 0 ? accountId : `facts-account-${index}` })),
    bindings: Object.fromEntries(captures.map((_, index) => [`facts-capture-${index}`,
      Object.fromEntries(room.players.map((player, index) => [index + 1, player.id]))])) };
  const sources = captures.map((options, index) => {
    const sourceId = `facts-capture-${index}`, rawOpponent = (options.opponent ?? 3) + 1;
    const sequence = nextThroughSeq(s, index, options, throughSeq);
    const sourceContext = { gameUuid: context.gameUuid, gameType: 'friendly', localRole: 'player', localPlayerId: 1,
      perspectiveOwner: 1, intervalId: `facts-interval-${index}`, ...options.sourceContext };
    const health = options.health === undefined ? 30 : options.health;
    const players = health === null ? [] : [{ playerId: 1, health: 30, armor: 2 },
      { playerId: rawOpponent, health, armor: 0 }];
    const record = (seq, phase, value, visibility = 'public', gameRound = 4, context = sourceContext) => ({ seq, observedRound: gameRound, phase, visibility,
      ownerPlayerId: visibility === 'owner_private' ? 1 : null, sourceContext: context,
      evidence: { eventId: `facts-${index}-${seq}` }, value });
    const pairing = (seq, opponentPlayerId = rawOpponent) => record(seq, 'recruit', {
      kind: 'combat_pairing', round: options.payloadRound ?? 4, playerId: 1, localPlayerId: 1, opponentPlayerId,
      source: 'next_opponent_player_id', boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit',
      players: players.map(player => player.playerId === rawOpponent ? { ...player, playerId: opponentPlayerId } : player) });
    const battles = options.next === false ? [] : [pairing(1)];
    if (options.latestOpponent !== undefined) battles.push(pairing(3, options.latestOpponent + 1));
    if (options.result) battles.push(record(5, 'combat', { kind: 'combat_result', quality: 'complete',
      localPlayerId: 1, opponentPlayerId: (options.resultOpponent ?? options.opponent ?? 3) + 1,
      pairingScope: 'actual_participant_result', outcome: 'win', healthLost: 3, armorLost: 0,
      damageApplied: 3, lethal: false, issues: [], source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } }));
    const combatOpenings = options.actual === false ? [] : [record(2, 'combat', {
      round: options.payloadRound ?? 4, localPlayerId: 1, opponentPlayerId: rawOpponent,
      quality: options.openingQuality ?? 'complete', trigger: 'combat_setup_complete',
      players, friendlyBoardComplete: true, opponentBoardComplete: true, friendlyBoard: [], opponentBoard: [],
    }, 'owner_private')];
    const continuity = options.interrupted ? [record(4, 'combat', {
      reason: 'capture_gap', appliesFromSeq: 1, appliesThroughSeq: sequence,
    })] : [];
    const rounds = { 4: { round: 4, closed: false, firstSeq: 1,
      lastSeq: sequence, battles, combatOpenings, continuity, players: {} } };
    for (const event of options.events ?? []) {
      const gameRound = event.round ?? 4;
      const round = rounds[gameRound] ??= { round: gameRound, closed: false, firstSeq: 1, lastSeq: sequence, players: {} };
      const observation = record(event.seq, event.phase ?? 'combat', event.value,
        event.visibility ?? 'public', gameRound, { ...sourceContext, ...event.sourceContext });
      if (event.eventId != null) observation.evidence.eventId = event.eventId;
      if (event.section === 'players') {
        const player = round.players[event.value.playerId] ??= { playerId: event.value.playerId, observations: [] };
        player.observations.push(observation);
      } else (round[event.section] ??= []).push(observation);
    }
    for (const event of options.frames ?? []) {
      const gameRound = event.gameRound ?? 4;
      const round = rounds[gameRound] ??= { round: gameRound, closed: false, firstSeq: 1, lastSeq: sequence, players: {} };
      const extracted = extractRound([{ visibility: 'public', ...event,
        evidence: { eventId: `facts-${index}-${event.seq}`, ...event.evidence } }],
        { round: gameRound, captureId: sourceId, contextAt: () => sourceContext });
      for (const [rawId, player] of Object.entries(extracted.players)) {
        const target = round.players[rawId] ??= { playerId: player.playerId, observations: [] };
        target.observations.push(...player.observations);
      }
      for (const section of ['continuity', 'placements', 'boundaries', 'battles', 'combatOpenings', 'affordability'])
        if (extracted[section]?.length) (round[section] ??= []).push(...extracted[section]);
      const choices = Object.values(extracted.selections).flat();
      (round.selections ??= []).push(...choices);
    }
    return { sourceId, accountId: options.accountId ?? accountId, summary: { captureId: sourceId, throughSeq: sequence,
      context: sourceContext, identities: {}, rounds } };
  });
  return createRuleSnapshot({ context, sources });
}
