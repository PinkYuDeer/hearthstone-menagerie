/** Minimal new command container; business commands are registered in steps 5–12.
 * It neither subclasses nor delegates to the retired old room engine. */
import { initializeEngine, restoreEngine, snapshotEngine, snapshotPersistentEngine, rollbackEngineState,
  queryRoom, queryRoomPage, querySession, queryRoomIds, queryRoomRevision, queryRoomState,
  queryRoomStates, queryObservedRoom, queryStoredRoom, querySessionStates, queryOptionalSession, rollbackRoomState, rollbackSessionStates,
  runCommand, runContainer, queryOptions, runServerCommand, runIngestCommand } from '#server/engine/room/command.mjs';
import { randomInt } from 'node:crypto';
import { ROOM_CONTAINER_COMMANDS, resolveRoomId, listRooms, shuffle } from '#server/engine/room/commands/rooms.mjs';
import { animalRefreshAvailability, activePlayer } from '#server/engine/room/commands/room-roster.mjs';
import { validateAllowedAnimalKeys } from '#server/engine/room/commands/draft.mjs';
import { reject } from '#server/engine/room/authority.mjs';
import { confirmedRound } from '#server/engine/room/records/persistence.mjs';
import { acceptFormalDeclarations, advanceFormalRoom } from '#server/engine/room/commands/pregame.mjs';
export { RoomError } from '#server/engine/room/authority.mjs';

export class RoomEngine {
  constructor(state = {}, options = {}) {
    if (options.allowedAnimalKeys !== undefined)
      options = { ...options, allowedAnimalKeys: validateAllowedAnimalKeys(options.allowedAnimalKeys) };
    initializeEngine(this, options);
    restoreEngine(this, state);
    // Behaviour comes only from construction options and commands; a field
    // assigned on the instance later (the retired engine's style) now throws.
    Object.preventExtensions(this);
  }
  action(id, token, payload = {}, capability = null) { return runCommand(this, id, token, payload, capability); }
  /** Save inputs only; projections are rebuilt when durable state is restored. */
  serialize() { return { version: 1, ...snapshotPersistentEngine(this) }; }
  /** Failed-save checkpoint includes the last committed in-memory projections. */
  checkpoint() { return { version: 1, ...snapshotEngine(this) }; }
  rollback(state) { rollbackEngineState(this, state); }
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
  isJudge(room, actor) { return actor?.role === 'judge' && (room.roster?.judges ?? []).some(judge => judge.name === actor.name); }
  judge(room, actor) { if (!this.isJudge(room, actor)) reject('只有本房间裁判可以执行此操作', 403); }
  ownedPlayer(room, actor) {
    const player = room.roster.players.find(item => item.sessionToken === actor?.token && activePlayer(item));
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
      ...(roomEvent ? { roomEvent } : {}), ...(refreshCatalog ? { refreshCatalog: true } : {}) }, 'reconcile', admission);
  }
  /** Public result reads: frozen archive when finished, last projection otherwise.
   * Pure reads — they never derive, refresh or write the room record. */
  results(room) {
    return structuredClone((room?.meta?.phase === 'finished' ? confirmedRound(room)?.results : room?.current?.skillResults) ?? []);
  }
  godResult(room) {
    return structuredClone((room?.meta?.phase === 'finished' ? confirmedRound(room)?.godResult : room?.current?.godResult) ?? null);
  }
  getPrivateRoom(id) { return queryRoom(this, id, null, true); }
  getRoom(id, token = null) { return queryRoom(this, id, token); }
  getRoomPage(id, token = null) { return queryRoomPage(this, id, token); }
  roomRevision(id) { return queryRoomRevision(this, id); }
  /** Frozen RAM views retain the last committed projection for reads and rollback. */
  roomIds() { return queryRoomIds(this); }
  roomState(id) { return queryRoomState(this, id); }
  /** Frozen stored record without a copy; never edit it (write through commands). */
  storedRoom(id) { return queryStoredRoom(this, id); }
  roomStates() { return queryRoomStates(this); }
  observedRoom(room) { return queryObservedRoom(this, room); }
  findSession(token) { return queryOptionalSession(this, token); }
  sessionStates() { return querySessionStates(this); }
  /** Failed-commit rollback: restore one room (or delete) and optional sessions. */
  rollbackRoom(id, roomState, sessions) { rollbackRoomState(this, id, roomState, sessions); }
  rollbackSessions(sessions) { rollbackSessionStates(this, sessions); }
}
