/** Minimal new command container; business commands are registered in steps 5–12.
 * It neither subclasses nor delegates to the retired TournamentEngine. */
import { initializeEngine, restoreEngine, snapshotEngine, queryRoom, querySession, queryRoomIds, queryRoomState,
  queryRoomStates, querySessionStates, queryOptionalSession, rollbackRoomState, rollbackSessionStates,
  runCommand, runContainer, queryOptions, runServerCommand, runIngestCommand } from '#server/engine/room/command.mjs';
import { randomInt } from 'node:crypto';
import { ROOM_CONTAINER_COMMANDS, resolveRoomId, listRooms, shuffle } from '#server/engine/room/commands/rooms.mjs';
import { animalRefreshAvailability, activePlayer } from '#server/engine/room/commands/room-roster.mjs';
import { reject } from '#server/engine/room/authority.mjs';
import { acceptFormalDeclarations, advanceFormalRoom } from '#server/engine/room/commands/pregame.mjs';
export { RoomError } from '#server/engine/room/authority.mjs';

const confirmedRound = room => (room?.rounds ?? []).find(round => round.number === room?.roundNumber && round.confirmedAt) ?? null;

export class RoomEngine {
  constructor(state = {}, options = {}) {
    initializeEngine(this, options);
    restoreEngine(this, state);
  }
  action(id, token, payload = {}, capability = null) { return runCommand(this, id, token, payload, capability); }
  serialize() { return { version: 1, ...snapshotEngine(this) }; }
  restore(state) { restoreEngine(this, state); }
  session(token) { return querySession(this, token); }
  createSession(payload = {}) { return runContainer(this, ROOM_CONTAINER_COMMANDS.createSession, payload); }
  deleteSession(token) { return runContainer(this, ROOM_CONTAINER_COMMANDS.deleteSession, { token }); }
  createRoom(token, payload = {}) { return runContainer(this, ROOM_CONTAINER_COMMANDS.createRoom, { token, payload }); }
  updateSessionIdentity(token, payload = {}) { return runContainer(this, ROOM_CONTAINER_COMMANDS.updateSessionIdentity, { token, payload }); }
  expireAuxiliaryJudge(id, judgeId) { return runContainer(this, ROOM_CONTAINER_COMMANDS.expireAuxiliaryJudge, { id, judgeId }); }
  expirePlayer(id, playerId, expectedToken) { return runContainer(this, ROOM_CONTAINER_COMMANDS.expirePlayer, { id, playerId, expectedToken }); }
  resumePlayer(id, playerId, expectedToken) { return runContainer(this, ROOM_CONTAINER_COMMANDS.resumePlayer, { id, playerId, expectedToken }); }
  resolveRoomId(reference) { return resolveRoomId(snapshotEngine(this), reference); }
  listRooms() { return listRooms(snapshotEngine(this)); }
  shuffle(values) { return shuffle(values, queryOptions(this).randomInt ?? randomInt); }
  animalRefreshNow() {
    const options = queryOptions(this);
    return options.demoAnimalRefreshEnabled ? (options.demoAnimalRefreshNow?.() ?? Date.now()) + (options.demoAnimalRefreshClockOffset ?? 0) : Date.now();
  }
  animalRefreshAvailability(room, playerId) { return animalRefreshAvailability(room, playerId, { allowDemo: queryOptions(this).demoAnimalRefreshEnabled }); }
  /** Read-only construction options for isolated demos and test-bot drivers. */
  get options() { return queryOptions(this); }
  confirmUnavailableDrawAnimals(room, options = {}) { return runContainer(this, ROOM_CONTAINER_COMMANDS.confirmUnavailableDrawAnimals, { id: room.id, ...options }); }
  chooseAnimalRefreshIndex(room, player, candidates) { return (queryOptions(this).randomInt ?? randomInt)(candidates.length); }
  isJudge(room, actor) { return actor?.role === 'judge' && (room.judges ?? []).some(judge => judge.name === actor.name); }
  judge(room, actor) { if (!this.isJudge(room, actor)) reject('只有本房间裁判可以执行此操作', 403); }
  ownedPlayer(room, actor) {
    const player = room.players.find(item => item.sessionToken === actor?.token && activePlayer(item));
    if (actor?.role !== 'player' || !player) reject('请先以选手身份加入本房间', 403);
    return structuredClone(player);
  }
  acceptFormalDeclarations(id) {
    return acceptFormalDeclarations(this, id, queryOptions(this), (roomId, payload, kind) => runServerCommand(this, roomId, payload, kind));
  }
  advanceFormalRoom(id, options = {}) {
    return advanceFormalRoom(this, id, { ...queryOptions(this), ...options },
      (roomId, payload, kind) => runServerCommand(this, roomId, payload, kind));
  }
  applyCompanionAction(id, observation = {}) {
    return runIngestCommand(this, id, { type: 'apply_companion_observation', observation }, 'companion');
  }
  reconcileRules(id, snapshot, options = {}) {
    // The sealed command also carries the website room-event cursor metadata;
    // the display projection is derived from the admitted evidence on read.
    const { roomEvent = null, refreshCatalog = false, ...admission } = options;
    return runIngestCommand(this, id, { type: 'reconcile_rules', snapshot,
      ...(roomEvent ? { roomEvent } : {}), ...(refreshCatalog ? { refreshCatalog: true } : {}) }, 'ingest_reconcile', admission);
  }
  applyIngestFactEvidence(id, snapshot) { return runIngestCommand(this, id, { type: 'ingest_facts_evidence', snapshot }, 'ingest_facts'); }
  applyIngestPangolinEvidence(id, snapshot) { return runIngestCommand(this, id, { type: 'ingest_pangolin_evidence', snapshot }, 'ingest_pangolin'); }
  applyIngestTavernUpgradeEvidence(id, snapshot) { return runIngestCommand(this, id, { type: 'ingest_tavern_upgrade_evidence', snapshot }, 'ingest_tavern_upgrade'); }
  applyIngestOpeningEvidence(id, snapshot) { return runIngestCommand(this, id, { type: 'ingest_opening_evidence', snapshot }, 'ingest_opening'); }
  applyIngestSettlementEvidence(id, snapshot) { return runIngestCommand(this, id, { type: 'ingest_settlement_evidence', snapshot }, 'ingest_settlement'); }
  applyIngestCoinCapEvidence(id, snapshot) { return runIngestCommand(this, id, { type: 'ingest_coin_cap_evidence', snapshot }, 'ingest_coin_cap'); }
  applyIngestHawkEvidence(id, snapshot) { return runIngestCommand(this, id, { type: 'ingest_hawk_evidence', snapshot }, 'ingest_hawk'); }
  applyIngestLionEvidence(id, snapshot) { return runIngestCommand(this, id, { type: 'ingest_lion_evidence', snapshot }, 'ingest_lion'); }
  applyIngestCombatEvidence(id, snapshot) { return runIngestCommand(this, id, { type: 'ingest_combat_evidence', snapshot }, 'ingest_combat'); }
  /** Public result reads: frozen archive when finished, last projection otherwise.
   * Pure reads — they never derive, refresh or write the room record. */
  results(room) {
    const archived = room?.phase === 'finished' ? confirmedRound(room) : null;
    return structuredClone(archived ? archived.results ?? [] : room?.current?.skillResults ?? []);
  }
  godResult(room) {
    const archived = room?.phase === 'finished' ? confirmedRound(room) : null;
    return structuredClone(archived ? archived.godResult ?? null : room?.current?.godResult ?? null);
  }
  getPrivateRoom(id) { return queryRoom(this, id, null, true); }
  getRoom(id, token = null) { return queryRoom(this, id, token); }
  /** Frozen, no-copy reads. Mutating these views throws instead of silently
   * changing a discarded copy; persistence may serialize them directly. */
  roomIds() { return queryRoomIds(this); }
  roomState(id) { return queryRoomState(this, id); }
  roomStates() { return queryRoomStates(this); }
  findSession(token) { return queryOptionalSession(this, token); }
  sessionStates() { return querySessionStates(this); }
  /** Failed-commit rollback: restore one room (or delete) and optional sessions. */
  rollbackRoom(id, roomState, sessions) { rollbackRoomState(this, id, roomState, sessions); }
  rollbackSessions(sessions) { rollbackSessionStates(this, sessions); }
}
