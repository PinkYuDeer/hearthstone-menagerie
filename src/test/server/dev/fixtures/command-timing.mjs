import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
/** Explicit synthetic inputs for the opt-in developer command probe.
 * This fixture never reads a real room, starts a service or measures elapsed time. */
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';

export const COMMAND_TIMING_ANIMALS = Object.freeze(['elephant', 'pufferfish', 'rooster', 'skunk']);
export const COMMAND_TIMING_AT = '2026-11-07T12:00:00.000Z';
export const COMMAND_TIMING_TOKEN = 'synthetic-timing-judge';
const AT = COMMAND_TIMING_AT;
const TOKEN = COMMAND_TIMING_TOKEN;
const IDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

function fact(room, id, kind, key, value) {
  return { id, kind, key, value, scope: { roomId: room.id, roomRound: room.roundNumber, attemptId: null },
    status: 'accepted', authority: 'human', version: 1, createdAt: AT, history: [] };
}
function use(id, playerId, animalKey, payload = {}, extra = {}) {
  return submittedUse({ id, playerId, animalKey, submittedAt: AT, payload, ...extra });
}
export function commandTimingSpecimen(animalKey, rulesVersion) {
  const rankings = animalKey === 'rooster' ? [...IDS] : animalKey === 'pufferfish'
    ? [...IDS.slice(1), 'A'] : ['B', 'C', 'D', 'E', 'F', 'A', 'G', 'H'];
  const mainDeath = animalKey === 'pufferfish' ? 8 : 16;
  const deaths = Object.fromEntries(rankings.slice(1).map((id, index) => [id,
    id === 'A' ? mainDeath : 20 - index]));
  if (animalKey === 'rooster') deaths.H = 10;
  const filler = ['mouse', 'deer', 'weasel', 'monkey', 'viper', 'flamingo', 'owl'];
  const room = { id: `timing-${animalKey}`,
    roster: { creator: { name: 'Synthetic Judge', sessionToken: TOKEN }, formerPlayers: [], seatHistory: {}, offlineDepartures: {},
      judges: [{ id: 'J', name: 'Synthetic Judge', joinedAt: AT }] },
    phase: 'settlement', roundNumber: 2,
    meta: { revision: 0, title: `Synthetic ${animalKey} baseline`, joinCode: 'ABCDEF', createdAt: AT,
      plannedGames: 3, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], settings: { orderBasis: 'total' }, discardedAttempts: [] },
    players: IDS.map((id, index) => ({ id, name: `Synthetic ${id}`, seat: index + 1,
      sessionToken: `synthetic-player-${id}`, membership: 'active', connected: true, number: index + 1 })),
    rounds: [],
    totals: Object.fromEntries(IDS.map(id => [id, 0])), winnerIds: [],
    current: { records: { receipts: createReceiptRecords(), decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: { ...createDraftRecords({ rulesVersion }), picks: { A: animalKey,
        ...Object.fromEntries(IDS.slice(1).map((id, index) => [id, filler[index]])) } } , facts: { ...createFactRecords(), physicalPlacements: [...rankings], eliminationRounds: deaths, entries: [] }},
      draftTurnId: null, lockedPickIds: [...IDS],
      banOrder: [], pickOrder: [...IDS],  rankings,

      god: { boundPlayerId: null, effectStartRound: 1 },
      combatEvents: [], combatReports: [], battleReports: [], damageReports: [],
      postgameCombatChecks: [], achievementReports: [], notices: [], skillResults: [], skillTrace: [], godResult: null,
       settlementFacts: [] } };
  // Native passives use their real draft grant; an armor report may retain a residual request anchor.
  if (animalKey === 'skunk') room.current.records.declarations.uses.push(use(`main-${animalKey}`, 'A', animalKey,
    { targetId: 'A' }, { submittedPhase: 'pre' }));
  room.current.records.decisions.declarationReviews.push({ id: `main-${animalKey}`, status: 'approved', reviewAuthority: 'human', approvedAt: AT, resolvedAt: AT, judgeUpdates: [],
    ...(animalKey === 'skunk' ? {} : { abilityRef: { playerId: 'A', ownerId: 'A', actorType: 'player', animalKey } }) });
  room.current.records.declarations.uses.push(use('deer-source', 'C', 'deer', { targetId: 'A' }));
  room.current.records.decisions.declarationReviews.push({ id: 'deer-source', status: 'approved', reviewAuthority: 'human', approvedAt: AT, resolvedAt: AT, judgeUpdates: [] });
  room.current.records.facts.combatEvents.push({ id: 'synthetic-kill', killerId: 'B', victimId: 'A',
    gameRound: mainDeath, lethal: true, damage: 5, createdAt: AT });
  if (animalKey === 'rooster') room.current.records.facts.combatEvents = [{ id: 'synthetic-rooster-kill',
    killerId: 'A', victimId: 'H', gameRound: 10, lethal: true, damage: 12, createdAt: AT }];
  room.current.records.facts.entries = [fact(room, 'clock', 'game.clock', {}, { gameRound: 20, phase: 'complete' }),
    ...rankings.map((playerId, index) => fact(room, `placement-${playerId}`, 'placement.final', { playerId }, { rank: index + 1 })),
    ...Object.entries(deaths).map(([playerId, gameRound]) => fact(room, `death-${playerId}`, 'eliminationRound', { playerId }, { gameRound })),
    fact(room, 'terminal', 'game.terminal', { kind: 'rules' }, { gameRound: 20 })];
  if (animalKey === 'pufferfish') {
    room.current.records.facts.entries.push(fact(room, 'next-recruit-board', 'board.recruitStart', { gameRound: 9 }, {
      players: [...IDS.slice(1), 'A'].map((playerId, index) => ({ playerId, place: index + 1, health: playerId === 'A' ? 0 : 30 - index })) }));
  }
  if (animalKey === 'rooster') {
    room.current.records.facts.entries.push(fact(room, 'terminal-armor', 'armor.terminal', { playerId: 'A', gameRound: 20 }, { armor: 3 }));
    room.current.records.facts.battleClaims.push({ id: 'rooster-armor-report', skillRequestId: 'main-rooster', playerId: 'A', ownerId: 'A',
      actorType: 'player', animalKey: 'rooster', metric: 'armored_win', gameRound: 20, armor: 3, createdAt: AT });
    room.current.records.decisions.reportReviews.battleClaims.push({ id: 'rooster-armor-report', status: 'approved', resolvedAt: AT });
  }
  for (const event of room.current.records.facts.combatEvents) if (event.lethal)
    assert.equal(deaths[event.victimId], event.gameRound, 'physical death register must agree with lethal combat');
  const deathOrder = rankings.slice(1).map(id => deaths[id]);
  for (let index = 1; index < deathOrder.length; index++)
    assert.ok(deathOrder[index] <= deathOrder[index - 1], 'physical placement must not reverse elimination chronology');
  return room;
}
