import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';
import { contentHash } from '../../services/ingest/store.mjs';

export const context = { roomId: 'settlement-room', roomRound: 1, gameUuid: 'settlement-game', attemptId: 'attempt-1', revision: 10,
  players: Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `Player${index + 1}#1234`,
    seat: index + 1, accountId: `a${index + 1}`, gamePlayerId: index + 1 })),
  bindings: { s1: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, `p${i + 1}`])),
    s2: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, `p${i + 1}`])) } };
export const room = () => ({ id: context.roomId, roundNumber: 1, revision: 20, phase: 'playing',
  current: { companionAttemptId: 'attempt-1' }, players: structuredClone(context.players),
  formalCompanion: { gameUuid: context.gameUuid, roomRound: 1 } });
export const sourceContext = local => ({ gameUuid: context.gameUuid, gameType: 'friendly', localRole: 'player',
  localPlayerId: local, perspectiveOwner: local });
export const settlement = (change = {}) => ({ id: 'core-settlement-1', observationRound: 6, players: [
  { playerId: 7, rank: 8, previousRank: 7, eliminationRound: 5 },
  { playerId: 8, rank: 7, previousRank: 8, eliminationRound: 5 }], ...change });
export const event = (seq, kind, gameRound, payload, extra = {}) => ({ seq, kind, gameRound, phase: 'recruit', visibility: 'public',
  evidence: { eventId: `s1:${seq}` }, payload, ...extra });
export const outcome = (seq, id, change = {}, extra = {}) => event(seq, 'player_outcome', 6, {
  playerId: id, placementStatus: 'final', finalPlacement: id, playState: id === 1 ? 'WON' : 'LOST',
  eliminated: id !== 1, evidence: ['stable_outcome_boundary:elimination_rank'], ...(id === 1 ? {} : { eliminationRound: 5 }), ...change }, extra);
export const settledEvents = (start = 1, value = settlement()) => value.players.map((member, index) => outcome(start + index, member.playerId,
  { finalPlacement: member.rank, eliminationRound: member.eliminationRound, settlement: value }, { gameRound: value.observationRound }));
export function source(events, id = 's1', local = 1) {
  const reducer = createSourceReducer({ captureId: id, sourceContext: sourceContext(local) });
  reducer.applyBatch(events.map(value => ({ ...value, evidence: { ...value.evidence, eventId: `${id}:${value.seq}` } })));
  const { captureId, throughSeq, identities, rounds } = reducer.getSummary();
  return { sourceId: id, accountId: `a${local}`, summary: { captureId, throughSeq, identities, rounds }, reducer };
}
export const snapshot = sources => createRuleSnapshot({ context, sources: sources.map(({ reducer: _reducer, ...value }) => value) });
export const scope = { roomId: context.roomId, roomRound: 1, attemptId: 'attempt-1', gameUuid: context.gameUuid };
export const acceptedRecord = (value, change = {}) => ({ value, eventId: 'accepted:1', sealId: 'seal-1', cursor: 1,
  roomRev: 999, contextRevision: 10, status: 'accepted', authority: 'ingest_auto', scope: { ...scope }, ...change });
export const acceptedFacts = () => ({ placements: Object.fromEntries(context.players.map((player, i) => [player.id, acceptedRecord(i + 1)])),
  eliminations: Object.fromEntries(context.players.slice(1).map(player => [player.id, acceptedRecord(5)])), roundStartBoards: {} });
export function rehash(value) {
  const result = structuredClone(value); delete result.digest; result.digest = contentHash(result); return result;
}
