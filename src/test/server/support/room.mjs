import { stored as storedView } from '#test/server/support/room-builder.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { seedObservationSources } from '#test/server/support/observation-fixtures.mjs';
import { createTestEngine, roomReader, observationDocuments } from '#test/server/support/engine.mjs';
import { readonly } from '#server/engine/room/command.mjs';
import { animalKeys } from '#test/server/support/animals.mjs';
import { lastLifecycle, missingPostgameDeclarations } from '#server/engine/room/commands/phase-gates.mjs';
import { projectCollaboration } from '#server/engine/room/projections/collaboration-projection.mjs';

const first = ['deer', 'weasel', 'mouse', 'fox', 'cat', 'rabbit', 'spider', 'mandarin-duck'];
const engineOptions = () => ({ randomInt: max => max - 1, allowedAnimalKeys: [...first, ...animalKeys.filter(key => !first.includes(key))] });

function scenarioOver(engine, roomId, judge, players) {
  const reader = roomReader(engine);
  const scenario = { engine, judge, players, roomId, observationRepository: engine.options.observationRepository,
    /** Saved records and the live projection, read by name; see room-builder.mjs. */
    stored() { return storedView(reader.privateRoom(roomId)); },
    /** What one viewer sees: the page projection, the judge's by default. */
    page(actor = judge) { return reader.page(roomId, actor?.token ?? null); },
    act(type, payload = {}, actor = judge) { return engine.action(roomId, actor.token, { ...payload, type, revision: reader.revision(roomId) }); },
    // Declarations are always enforced (stage 10 kept only the confirmation workflow): the judge
    // starts and settles with the exact list of players who did not declare, as the page does.
    start() { return scenario.act('start_game', { skipPregamePlayerIds: scenario.stored().live.preparation?.waitingIds ?? [] }); },
    prepare() { return scenario.act('prepare_settlement', { skipPostgamePlayerIds: postgameSkips(scenario.stored().room) }); },
    player(index) { return scenario.stored().players.find(player => player.seat === index + 1); },
    id(index) { return scenario.player(index).id; },
  };
  return scenario;
}

/** The exact owner list prepare_settlement checks: open enforced postgame declarations nobody has submitted. */
function postgameSkips(room) {
  return [...new Set(missingPostgameDeclarations(lastLifecycle(room)).map(row => row.content.ownerId))];
}

/** Review status of a declaration: pending, approved or rejected. */
export const statusOf = (s, id) => s.stored().review(id)?.status;

/** The delivered collaboration of a declaration, as the rules project it from its obligations. */
export const collaborationOf = (s, id) => collaborationIn(s.stored(), id);
/** The same read on any `stored()` view, for example a reloaded engine's room. */
export function collaborationIn(saved, id) {
  return projectCollaboration(saved.live.obligations ?? {}, id)
    ?? saved.receipts.declarationReceipts?.find(row => row.id === id)?.collaboration;
}

/**
 * Common starting points are built once per test file through real commands and
 * kept as `serialize()` output; every caller gets a new engine restored from it.
 * Saves stay in memory and are never written by hand.
 */
const saves = new Map();
// Builder engines only produce a save; the score record (scripts/dev/test-score-hook.mjs) skips them.
const SAVE_BUILDERS = Symbol.for('zoo.test.saveBuilders');
let unsavedOptions = null;
const newEngine = () => createTestEngine({}, { ...engineOptions(), ...unsavedOptions?.() });
/**
 * Runs `build` on one engine per scenario without shared saves, with extra engine
 * options (fixed ids, tokens and clock). Committed fixture generators need this:
 * a restored engine would restart such an id counter.
 */
export function unsaved(options, build) {
  const previous = unsavedOptions;
  unsavedOptions = options;
  try { return build(); } finally { unsavedOptions = previous; }
}
function savePoint(key, build) {
  if (unsavedOptions) return build();
  if (!saves.has(key)) {
    const s = build();
    (globalThis[SAVE_BUILDERS] ??= new WeakSet()).add(s.engine);
    saves.set(key, readonly({ state: s.engine.serialize(), observationDocuments: observationDocuments(s.engine), roomId: s.roomId,
      judge: s.judge, players: s.players }));
  }
  const saved = saves.get(key);
  const observationRepository = createObservationRepository();
  seedObservationSources(observationRepository, saved.observationDocuments);
  return scenarioOver(createTestEngine(saved.state, { ...engineOptions(), observationRepository }), saved.roomId,
    structuredClone(saved.judge), structuredClone(saved.players));
}

/** Eight seated players in the lobby. */
export function lobby(settings = {}) {
  return savePoint(`lobby:${JSON.stringify(settings)}`, () => {
    const engine = newEngine();
    const judge = engine.createSession({ name: 'GuardJudge#1001', role: 'judge' });
    const room = engine.createRoom(judge.token, { title: 'guard public actions', plannedRounds: 3, settings });
    const scenario = scenarioOver(engine, room.id, judge, []);
    for (let index = 0; index < 8; index++) {
      const actor = engine.createSession({ name: `GuardPlayer${index}#1001`, role: 'player' });
      scenario.players.push(actor);
      scenario.act('join', { seat: index + 1 }, actor);
    }
    return scenario;
  });
}

export function rank(s, order = [1, 3, 2, 0, 4, 5, 6, 7], eliminationRounds = {}) {
  for (const [index, seat] of order.entries()) {
    if (s.stored().live.rankings[index] === s.id(seat)) continue;
    s.act('rank', { rank: index + 1, playerId: s.id(seat) });
  }
  for (const seat of order.slice(1)) s.act('set_elimination_round', { playerId: s.id(seat), gameRound: eliminationRounds[seat] ?? 20 });
}

/** Game one settled and archived; the room waits in game two's draft. */
function secondRoundDraft(settings) {
  return savePoint(`draft:${JSON.stringify(settings)}`, () => {
    const s = lobby(settings);
    s.act('draw');
    s.act('advance');
    s.act('choose_god_role', { animalKey: 'bear' });
    confirmEntryNotices(s);
    s.start();
    const order = [7, 6, 5, 4, 3, 2, 1, 0];
    s.act('bind_god', { gameRound: 8, rankings: order.map(index => s.id(index)) });
    rank(s, order);
    confirmOpenNotices(s);
    s.act('finish_game');
    if (s.stored().phase === 'postgame') s.prepare();
    s.act('confirm_settlement');
    return s;
  });
}

/** Game two drafted with `picks` and God `god`; the room waits in pregame. */
export function secondRound(picks, god = 'bear', settings = {}) {
  return savePoint(`pregame:${JSON.stringify([picks, god, settings])}`, () => {
    const s = secondRoundDraft(settings);
    const unused = animalKeys.filter(key => !picks.includes(key) && key !== god);
    while (s.stored().phase === 'ban') {
      const playerId = s.stored().live.draftTurnId;
      const seat = s.stored().players.find(player => player.id === playerId).seat - 1;
      const count = s.stored().live.banOrder.indexOf(playerId) + 1;
      s.act('stage_draft', { playerId, animalKey: picks[seat], roles: unused.splice(0, count), confirmed: true });
    }
    for (const [seat, key] of picks.entries()) {
      if (!s.stored().draft.picks[s.id(seat)]) s.act('pick', { playerId: s.id(seat), animalKey: key });
    }
    for (const [seat, key] of picks.entries()) {
      if (s.stored().live.lockedPickIds.includes(s.id(seat))) continue;
      s.act('confirm_pick_animal', { draftRound: 2, expectedAnimalKey: key }, s.players[seat]);
    }
    s.act('advance');
    s.act('choose_god_role', { animalKey: god });
    return s;
  });
}

export function sourceScenario(key, source, settings = {}) {
  const picks = Array(8).fill(null);
  picks[0] = source === 'copy' ? 'parrot' : source === 'god' ? (key === 'deer' ? 'mouse' : 'deer') : key;
  if (source === 'copy') picks[1] = key;
  if (key === 'parrot') picks[3] = 'mouse';
  const god = source === 'god' ? key : key === 'peacock' ? 'owl' : 'peacock';
  if (['turtle', 'bear', 'skunk'].includes(key)) picks[2] = 'weasel';
  const fillers = ['deer', 'weasel', 'mouse', 'monkey', 'spider', 'mandarin-duck', 'flamingo', 'fox', 'cat', 'rabbit', 'viper', 'peacock', 'owl'];
  for (let index = 0; index < 8; index++) if (!picks[index]) picks[index] = fillers.find(candidate => candidate !== god && !picks.includes(candidate));
  return secondRound(picks, god, settings);
}

/** Declares through the real command, approves a pending review, and returns the saved declaration. */
export function declare(s, payload, source = 'native', seat = 0, fields = {}) {
  const before = new Set(s.stored().uses.map(use => use.id));
  s.act(source === 'god' ? 'request_god_skill' : 'request_skill', { payload, ...fields }, source === 'god' ? s.judge : s.players[seat]);
  const use = s.stored().uses.find(row => !before.has(row.id));
  if (!use) throw new Error('Declaration did not create a saved use');
  if (statusOf(s, use.id) === 'pending') {
    try { s.act('resolve_skill', { requestId: use.id, approved: true }); }
    catch (error) { if (error.status !== 409) throw error; s.act('acknowledge_skill', { requestId: use.id }); }
  }
  return s.stored().use(use.id);
}

export function receipts(s, requestId) {
  if (!s.stored().execution(requestId)?.receiptWindow?.receiptRequired) return;
  const c = collaborationOf(s, requestId);
  if (!c || c.closedAt || c.completedAt) return;
  const acknowledged = seat => collaborationOf(s, requestId).acknowledgedPlayerIds?.includes(s.id(seat));
  for (let seat = 0; seat < 8; seat++) if (c.playerIds.includes(s.id(seat)) && !acknowledged(seat))
    s.act('acknowledge_skill_collaboration', { requestId }, s.players[seat]);
}

/** Public order notice audience for a declared skill, from the last projection. */
export function audience(s, requestId) {
  const room = s.stored().room;
  const rows = Object.values(room.current.obligations ?? {}).filter(row => row.kind === 'acknowledge'
    && (row.useId ?? row.instanceId) === requestId);
  return [...new Set(rows.flatMap(row => row.audience ?? []))];
}

/** Automatic entry abilities ask the field for knowledge receipts before the
 * referee may start the game; the judge delivers and confirms every open
 * notification obligation instead of waiting for simulated players. */
export function confirmOpenNotices(s) {
  for (const use of s.stored().uses.filter(row => row.originReason === 'entry_execution' && statusOf(s, row.id) === 'pending'))
    s.act('resolve_skill', { requestId: use.id, approved: true });
  for (let pass = 0; pass < 5; pass++) {
    const obligations = Object.values(s.stored().live.obligations ?? {})
      .filter(row => ['open', 'completed'].includes(row.state));
    const roots = [...new Set(obligations
      .filter(row => row.state === 'open' && ['notify', 'acknowledge', 'confirmExecution'].includes(row.kind))
      .map(row => row.useId ?? row.instanceId))];
    if (!roots.length) return;
    for (const requestId of roots) {
      const rows = obligations.filter(row => (row.useId ?? row.instanceId) === requestId);
      if (rows.some(row => row.kind === 'notify')) s.act('notify_skill', { requestId });
      const state = s.stored().live.ruleProjection?.executionStates?.[requestId];
      if (!(state?.receiptWindow && !state.receiptWindow.receiptRequired)
          && rows.some(row => row.kind === 'acknowledge' && row.state === 'open')) s.act('confirm_skill_notification', { requestId, allPlayersInformed: true });
      if (rows.some(row => row.kind === 'confirmExecution' && row.state === 'open')) s.act('complete_skill_collaboration', { requestId });
    }
  }
}

export const confirmEntryNotices = confirmOpenNotices;

export function complete(s, requestId) {
  receipts(s, requestId);
  const room = s.stored().room;
  const rows = Object.values(room.current.obligations ?? {}).filter(row => (row.useId ?? row.instanceId) === requestId);
  if (rows.some(row => row.kind === 'notify')) s.act('notify_skill', { requestId });
  const open = rows.filter(row => row.state === 'open' && row.kind === 'confirmExecution' && row.receiptRole === 'judge');
  if (open.length) s.act('complete_skill_collaboration', { requestId });
}

export function settle(s, { order, eliminationRounds, afterFinish } = {}) {
  rank(s, order, eliminationRounds);
  confirmOpenNotices(s);
  if (s.stored().phase === 'playing') s.act('finish_game');
  afterFinish?.();
  if (s.stored().phase === 'postgame') s.prepare();
  return s.stored().live.skillResults;
}
