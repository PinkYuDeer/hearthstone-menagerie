import { randomInt } from 'node:crypto';
import { RoomEngine, RoomError } from '#server/engine/room/engine.mjs';
import { allowedAnimals } from '#server/engine/room/commands/draft.mjs';
import { RULE_SET, animalKeyOf } from '#server/engine/rules/index.mjs';
import { validateDeclaration } from '#server/engine/rules/kernel/declarations.mjs';
import { demoLionBoardPlan } from '#server/tournament/demo-lion.mjs';
import { demoBoardNeeded, demoClockPlan, demoEvidencePlan, demoFactPlan, demoOpeningFactPlan, demoTerminalPlan } from '#server/tournament/demo-facts.mjs';
import { PASSIVE_ROLES, TRIBES, activeUse, animalKeyOfUse, awaitingViperTargets, deathRoundOf, deathRounds,
  definitionFor, demoBoardPlayers, demoRefreshEnabled, effectiveRole, isAnimal, kindOf, latestBoardRound, pufferBlast,
  refreshAnimalEnabled } from '#server/tournament/demo-rules.mjs';

const NAMES = Object.freeze(['云朵', '松果', '晚星', '团子', '竹叶', '泡泡', '月牙', '山风', '小满', '薄荷', '奶糖', '海盐', '小雪', '青柠', '麦芽', '柚子']);
const SKILL_PHASES = new Set(['pregame', 'playing', 'postgame']);
// Notification/execution commands are only legal in these phases; a passive
// notice obligation must never turn into a premature plan during draft.
const EXECUTION_PHASES = new Set(['pregame', 'playing', 'postgame', 'settlement']);
const phaseStage = phase => ({ pregame: 'pre', playing: 'during', postgame: 'post' })[phase];
const roleOf = pick => pick;
const numbered = players => [...players].sort((a, b) => (a.number ?? a.seat ?? 9) - (b.number ?? b.seat ?? 9));
const animalOfPick = animalKey => { try { return animalKeyOf(roleOf(animalKey)); } catch { return null; } };
const prep = room => room.current.preparation ?? {};
const postgame = room => room.current.postgamePreparation ?? {};

/** The isolated demonstration owns its own engine; the live room never sees it. */
export class DemoEngine {
  constructor(state = {}, options = {}) {
    this.tutorialExamples = options.tutorialExamples !== false;
    this.demoOpeningPlayerId = null;
    this.demoMatchmakingStarts = new Map();
    this.demoAnimalRefreshClockOffset = 0;
    const refreshNow = typeof options.demoAnimalRefreshNow === 'function' ? options.demoAnimalRefreshNow : Date.now;
    this.engine = new RoomEngine(state, {
      ...options,
      // Explicit marker: account and animal statistics never read an isolated demo engine.
      isolatedDemo: true,
      refreshAnimalEnabled: options.refreshAnimalEnabled !== false,
      demoAnimalRefreshEnabled: true,
      demoAnimalRefreshNow: () => refreshNow() + this.demoAnimalRefreshClockOffset,
      refreshCoinBalance: (player, room) => this.demoRefreshBalance(room, player.id),
      assignFirstRoundDraw: room => this.assignFirstRoundDraw(room),
      chooseAnimalRefreshIndex: (room, player, candidates) => this.chooseAnimalRefreshIndex(room, player, candidates),
    });
  }

  action(roomId, token, payload = {}, capability = null) {
    const result = this.engine.action(roomId, token, payload, capability);
    // The isolated demo timestamps the matchmaking start of a fresh game.
    if (payload?.type === 'start_game' && result?.phase === 'playing') {
      this.demoMatchmakingStarts.set(roomId, { roundNumber: result.roundNumber, at: this.animalRefreshNow() });
    }
    return result;
  }
  serialize() { return this.engine.serialize(); }
  restore(state) { return this.engine.restore(state); }
  session(token) { return this.engine.session(token); }
  createSession(payload = {}) { return this.engine.createSession(payload); }
  createRoom(token, payload = {}) { return this.engine.createRoom(token, payload); }
  listRooms() { return this.engine.listRooms(); }
  resolveRoomId(reference) { return this.engine.resolveRoomId(reference); }
  getRoom(id, token = null) { return this.engine.getRoom(id, token); }
  getPrivateRoom(id) { return this.engine.getPrivateRoom(id); }
  roomState(id) { return this.engine.roomState(id); }
  storedRoom(id) { return this.engine.storedRoom(id); }
  findSession(token) { return this.engine.findSession(token); }
  isJudge(room, actor) { return this.engine.isJudge(room, actor); }
  judge(room, actor) { return this.engine.judge(room, actor); }
  animalRefreshNow() { return this.engine.animalRefreshNow(); }
  animalRefreshAvailability(room, playerId) { return this.engine.animalRefreshAvailability(room, playerId); }
  get rooms() { return this.engine.roomStates(); }
  get sessions() { return this.engine.sessionStates(); }
  get options() { return this.engine.options; }

  demoRefreshBalance(room, playerId) {
    return Math.max(0, 2 - (room.current.animalRefreshes ?? []).filter(receipt => receipt.playerId === playerId).length);
  }

  /** Teaching time is an isolated simulation asset: present each declared rabbit
   * example at its preceding turn so visitors can practise the real receipt
   * control. The production room never uses this hook. */
  assignFirstRoundDraw(room) {
    if (!this.tutorialExamples || room.roundNumber !== 1) return;
    const opening = room.players.find(player => player.id === this.demoOpeningPlayerId);
    const first = room.players.find(player => player.number === 1);
    if (opening && first) [opening.number, first.number] = [first.number, opening.number];
    const examples = [opening ? 'elephant' : 'deer', 'rabbit', 'panda', 'weasel', 'viper', 'monkey', 'wolf', 'pangolin'];
    numbered(room.players).forEach((player, index) => { room.current.picks[player.id] = examples[index]; });
  }

  chooseAnimalRefreshIndex(room, player, candidates) {
    if (this.tutorialExamples && room.roundNumber === 1 && player.id === this.demoOpeningPlayerId
        && !(room.current.animalRefreshes ?? []).some(receipt => receipt.playerId === player.id)) return candidates.indexOf('deer');
    return (this.engine.options?.randomInt ?? randomInt)(candidates.length);
  }
}

/**
 * Small, timer-free demonstration driver. Every change goes through the same
 * new command layer as a real room, and every gate reads the public projection
 * the last command left behind. The caller owns the timers and the isolated
 * engine. Bot operations and referee plans remain separate so each
 * demonstration view can decide which confirmations the visitor controls.
 */
export class DemoController {
  constructor(engine, { random = Math.random, preferUnseen = true, mode = null } = {}) {
    this.engine = engine;
    this.random = random;
    this.preferUnseen = preferUnseen;
    this.mode = mode;
    this.rooms = new Map();
    this.identities = new Map();
    this.internals = new Map();
    this.views = new Map();
    this.revisions = new Map();
    this.koiSerial = 0;
  }

  state(roomId) {
    if (!this.rooms.has(roomId)) this.rooms.set(roomId, { bots: new Map() });
    return this.rooms.get(roomId);
  }

  choose(items) {
    if (!items.length) return null;
    const value = Number(this.random());
    const normalized = Number.isFinite(value) ? Math.max(0, Math.min(value, 0.999999999)) : 0;
    return items[Math.floor(normalized * items.length)];
  }

  shuffle(items) {
    const result = [...items];
    for (let end = result.length - 1; end > 0; end--) {
      const selected = this.choose(Array.from({ length: end + 1 }, (_, index) => index));
      [result[end], result[selected]] = [result[selected], result[end]];
    }
    return result;
  }

  get demoRefresh() { return demoRefreshEnabled(this.engine); }
  get refreshEnabled() { return refreshAnimalEnabled(this.engine); }
  get openingPlayerId() { return this.engine.demoOpeningPlayerId ?? null; }

  /** Judge view of the last command's projection; cached per committed revision. */
  room(roomId, judgeToken) {
    const revision = this.revisions.get(roomId);
    const cached = this.views.get(roomId);
    if (cached && cached.revision === revision) return cached.room;
    const room = this.engine.getRoom(roomId, judgeToken);
    this.engine.judge(room, this.engine.session(judgeToken));
    this.views.set(roomId, { revision: room.revision, room });
    this.revisions.set(roomId, room.revision);
    return room;
  }

  /** Direct engine transactions and state restores must drop the read caches. */
  invalidated(roomId) {
    this.views.delete(roomId);
    this.revisions.delete(roomId);
    this.identities.delete(roomId);
    this.internals.delete(roomId);
  }

  /** Every command advances the committed revision by exactly one. */
  act(roomId, token, payload) {
    let revision = this.revisions.get(roomId);
    if (revision == null) {
      revision = this.engine.storedRoom(roomId).revision;
      this.revisions.set(roomId, revision);
    }
    const result = this.engine.action(roomId, token, { ...payload, revision });
    if (result && Number.isSafeInteger(result.revision)) {
      this.revisions.set(roomId, result.revision);
      this.views.delete(roomId);
    }
    return result;
  }

  /** Private-room identities once per revision; public rooms hide session tokens. */
  identity(roomId, revision) {
    const cached = this.identities.get(roomId);
    if (cached?.revision === revision) return cached.room;
    const room = this.engine.storedRoom(roomId);
    this.identities.set(roomId, { revision, room });
    return room;
  }

  /** Physical placements are records; the public ranking is a rule projection
   * that animal placement effects may override during play. */
  physicalRankings(room) {
    return [...(this.internal(room).current.physicalRankings ?? Array(room.players.length).fill(null))];
  }
  /** The executor's stored projection for work the public room redacts
   * (open obligations, rule terminal, physical placements). Never re-derived. */
  internal(room) { return this.privateRoom(room.id, room.revision); }

  /** Private planning record cached per committed revision. */
  privateRoom(roomId, revision = null) {
    const known = revision ?? this.revisions.get(roomId);
    const cached = this.internals.get(roomId);
    if (cached && (known == null || cached.revision === known)) return cached.room;
    const value = this.engine.storedRoom(roomId);
    this.internals.set(roomId, { revision: value.revision, room: value });
    this.revisions.set(roomId, value.revision);
    return value;
  }

  botToken(room, playerId) {
    const token = this.state(room.id).bots.get(playerId);
    if (!token) return null;
    const identity = this.identity(room.id, room.revision);
    const player = (identity.players ?? []).find(item => item.id === playerId);
    return player && player.sessionToken === token && (player.membership ?? 'active') !== 'left' ? token : null;
  }

  frozen(input, playerId) {
    const room = this.internal(input);
    if (room.phase !== 'playing') return false;
    const states = room.current.ruleProjection?.executionStates ?? {};
    return (room.current.skills ?? []).some(request => {
      if (request.status !== 'approved' || kindOf(request) === 'copy' || effectiveRole(room, request) !== 'lion') return false;
      const runtime = states[request.id];
      if (!runtime || runtime.executionConfirmed || (!runtime.executionStatus && !runtime.collaboration)) return false;
      return !runtime.ineffective && runtime.targetIds?.includes(playerId);
    });
  }

  fillSeat(roomId, judgeToken, requestedSeat) {
    const room = this.room(roomId, judgeToken);
    const occupied = new Set(room.players.filter(player => player.membership !== 'left').map(player => player.seat));
    const explicit = requestedSeat !== undefined;
    const seat = explicit ? Number(requestedSeat) : this.choose(Array.from({ length: 8 }, (_, index) => index + 1).filter(value => !occupied.has(value)));
    if (explicit && (!Number.isSafeInteger(seat) || seat < 1 || seat > 8)) throw new RoomError('座位必须是 1–8 的整数');
    if (explicit && (room.phase !== 'lobby' || occupied.has(seat))) throw new RoomError('这个座位暂时不能入座，请选择空座位', 409);
    if (room.phase !== 'lobby' || seat == null) return this.result(room, false, false, null);
    const takenNames = new Set(room.players.map(player => player.name));
    let name;
    for (let attempt = 0; attempt < 20; attempt++) {
      name = `${this.choose(NAMES)}${this.choose(NAMES)}#${randomInt(1000, 10000)}`;
      if (!takenNames.has(name)) break;
    }
    if (takenNames.has(name)) name = `游客${seat}#${randomInt(1000, 10000)}`;
    const actor = this.engine.createSession({ name, role: 'player' });
    this.act(roomId, actor.token, { type: 'join', seat });
    const updated = this.room(roomId, judgeToken);
    const identity = this.identity(roomId, updated.revision);
    const player = (identity.players ?? []).find(item => item.sessionToken === actor.token);
    this.state(roomId).bots.set(player.id, actor.token);
    return { ...this.result(updated, true, updated.players.filter(item => item.membership !== 'left').length < 8, 'join'), playerId: player.id, name };
  }

  seenRoles(room) {
    const seen = new Set();
    for (const round of [...(room.rounds ?? []), room.current]) {
      for (const pick of Object.values(round.picks ?? {})) seen.add(roleOf(pick));
      const borrowed = round.god?.borrowedAnimalKey;
      if (borrowed) seen.add(roleOf(borrowed));
      for (const request of round.skills ?? []) if (request.payload?.copiedAnimalKey) seen.add(request.payload.copiedAnimalKey);
    }
    return seen;
  }

  randomRolePool(room, available) {
    // Later guided rounds avoid repeating whole-table acknowledgements.
    // The novice player also skips hawk's whole-table armor lesson. Referee
    // teaching, manual picks, observer modes and the ordinary driver retain it.
    return ['player', 'judge'].includes(this.mode) && [2, 3].includes(room.roundNumber)
      ? available.filter(role => role !== 'cat' && role !== 'rabbit' && (this.mode !== 'player' || role !== 'goshawk')) : available;
  }

  chooseRole(room, available) {
    available = this.randomRolePool(room, available);
    if (!this.preferUnseen) return this.choose(available);
    const seen = this.seenRoles(room);
    const fresh = available.filter(role => !seen.has(role));
    return this.choose(fresh.length ? fresh : available);
  }

  draftPlan(input, judgeToken, { firstChoice = false, preferredPlayerId = null } = {}) {
    const room = this.internal(input), pool = allowedAnimals(room);
    const banned = Object.values(room.current.bans ?? {}).flat();
    const picked = Object.values(room.current.picks ?? {}).map(roleOf);
    if (room.phase === 'ban' && room.current.draftTurnId) {
      const playerId = room.current.draftTurnId, token = this.botToken(room, playerId);
      if (!token) return null;
      const available = pool.filter(role => !banned.includes(role) && !picked.includes(role));
      const animalKey = firstChoice ? this.randomRolePool(room, available)[0] : this.chooseRole(room, available);
      if (!animalKey) return null;
      const count = room.current.banOrder.indexOf(playerId) + 1;
      const seen = this.seenRoles(room);
      const leftovers = available.filter(role => role !== animalKey);
      // Keeping already demonstrated animals in the ban examples lets the
      // normal three-round workflow show the whole roster without fixed picks.
      const choices = this.preferUnseen
        ? [...this.shuffle(leftovers.filter(role => seen.has(role))), ...this.shuffle(leftovers.filter(role => !seen.has(role)))]
        : this.shuffle(leftovers);
      return { token, playerId, animalKey, payload: { type: 'stage_draft', animalKey, roles: choices.slice(0, count), confirmed: true } };
    }
    if (room.phase === 'pick') {
      const eligible = id => room.current.pickOrder.includes(id) && !(room.current.lockedPickIds ?? []).includes(id)
        && !room.current.picks[id] && this.botToken(room, id);
      const playerId = preferredPlayerId && eligible(preferredPlayerId) ? preferredPlayerId : room.current.pickOrder.find(eligible);
      if (!playerId) {
        if (room.roundNumber < 2) return null;
        const waiting = room.current.pickOrder.find(id => !(room.current.lockedPickIds ?? []).includes(id)
          && room.current.picks[id] && this.botToken(room, id)
          && (room.current.pickReady?.[id]?.roundNumber !== room.roundNumber
            || room.current.pickReady[id].animalKey !== room.current.picks[id]));
        return waiting ? { token: this.botToken(room, waiting), playerId: waiting, animalKey: roleOf(room.current.picks[waiting]),
          payload: { type: 'confirm_pick_animal', draftRound: room.roundNumber, expectedAnimalKey: room.current.picks[waiting] } } : null;
      }
      const animalKey = this.chooseRole(room, pool.filter(role => !banned.includes(role) && !picked.includes(role)));
      return animalKey ? { token: this.botToken(room, playerId), playerId, animalKey, payload: { type: 'pick', animalKey } } : null;
    }
    if (['draw', 'pregame'].includes(room.phase) && !room.current.god?.borrowedAnimalKey && room.players.length === 8 && room.players.every(player => room.current.picks[player.id])) {
      // The fixed opening tutorial teaches a normal elimination before the
      // settlement lesson. A borrowed pufferfish could end it prematurely;
      // later rounds and unrestricted observer modes retain the whole roster.
      const guidedOpening = room.roundNumber === 1 && ['player', 'judge'].includes(this.mode);
      const animalKey = this.chooseRole(room, pool.filter(role => !banned.includes(role) && !picked.includes(role)
        && (!guidedOpening || role !== 'pufferfish')));
      return animalKey ? { token: judgeToken, animalKey, payload: { type: 'choose_god_role', animalKey } } : null;
    }
    return null;
  }

  acknowledgementPlan(room, requestId = null) {
    const internal = this.internal(room);
    for (const row of this.executionRows(room, requestId, 'acknowledge')) {
      if (!this.delivered(room, row)) continue;
      const root = row.useId ?? row.instanceId;
      const state = internal.current.ruleProjection?.executionStates?.[root];
      if (state?.receiptWindow?.receiptRequired === false) continue;
      for (const playerId of row.audience ?? []) {
        const token = this.botToken(room, playerId);
        if (!token || (row.receipts ?? []).some(receipt => receipt.actorId === playerId)) continue;
        return { token, playerId, payload: { type: 'acknowledge_skill_collaboration', requestId: root } };
      }
    }
    return null;
  }

  /** Open execution work from the last projection: deliver notices before any
   * personal receipt, confirm execution only after delivery. */
  executionRows(room, requestId = null, kind = null) {
    return Object.values(this.internal(room).current.obligations ?? {}).filter(row => row.state === 'open'
      && row.slot?.startsWith('execution:') && (!kind || row.kind === kind)
      && (requestId == null || (row.useId ?? row.instanceId) === requestId));
  }

  /** A notification obligation counts as delivered only from its own system receipt. */
  delivered(room, row) {
    const root = row.useId ?? row.instanceId;
    return Object.values(this.internal(room).current.obligations ?? {}).some(notice => notice.kind === 'notify'
      && notice.state === 'completed' && (notice.useId ?? notice.instanceId) === root
      && notice.instanceId === row.instanceId && notice.slot === row.slot
      && (notice.receipts ?? []).some(receipt => receipt.actorRole === 'system' && receipt.kind === 'notify'));
  }

  deliveryPlan(room, judgeToken, requestId = null) {
    const row = this.executionRows(room, requestId, 'notify')[0];
    if (!row) return null;
    return { token: judgeToken, payload: { type: 'notify_skill', requestId: row.useId ?? row.instanceId },
      lesson: `receipt:${(row.audience?.length ?? 0) > 1 ? 'all' : 'target'}` };
  }

  confirmationPlan(room, judgeToken, requestId = null) {
    const row = this.executionRows(room, requestId, 'confirmExecution').find(item => item.receiptRole === 'judge');
    if (!row) return null;
    return { token: judgeToken, payload: { type: 'complete_skill_collaboration', requestId: row.useId ?? row.instanceId },
      lesson: `execution:${(row.audience?.length ?? 0) > 1 ? 'all' : 'target'}` };
  }

  sources(input, judgeToken) {
    const room = this.internal(input);
    const sources = numbered(room.players).filter(player => this.botToken(room, player.id) && !this.frozen(room, player.id)).map(player => ({
      playerId: player.id, animalKey: roleOf(room.current.picks[player.id]), token: this.botToken(room, player.id),
    }));
    if (room.current.god?.borrowedAnimalKey && (room.current.god.boundPlayerId || room.phase === 'pregame')) sources.push({
      actorType: 'god', ownerId: room.god.id, playerId: room.current.god.boundPlayerId ?? null,
      animalKey: room.current.god.borrowedAnimalKey, token: judgeToken,
      declarationPhase: phaseStage(room.phase), declaredBeforeBinding: !room.current.god.boundPlayerId,
    });
    return sources;
  }

  skillPlans(input, judgeToken) {
    const room = this.internal(input);
    const plans = [];
    for (const source of this.sources(room, judgeToken)) {
      const own = (room.current.skills ?? []).filter(request => source.actorType === 'god'
        ? request.actorType === 'god' && request.ownerId === source.ownerId
        : request.actorType !== 'god' && request.playerId === source.playerId);
      if (own.some(request => request.status === 'pending')) continue;
      const copy = own.find(request => kindOf(request) === 'copy' && request.status === 'approved');
      const parrotRole = 'parrot';
      if (source.animalKey === parrotRole && !copy) {
        for (const payload of this.payloads(room, source, source.animalKey, 'copy', own)) {
          if (this.declaration(room, source, source.animalKey, 'copy', payload)) {
            plans.push(this.planned(room, source, source.animalKey, 'copy', payload));
            break;
          }
        }
        continue;
      }
      const effective = source.animalKey === parrotRole
        ? copy.payload?.copiedAnimalKey ?? roleOf(room.current.picks[copy.payload?.targetId])
        : source.animalKey;
      const definition = definitionFor(effective);
      if (!definition || PASSIVE_ROLES.has(effective)) continue;
      const spent = own.filter(request => kindOf(request) === 'use' && request.status !== 'rejected').length;
      if (spent >= (definition.declare?.charges ?? 0)) continue;
      for (const payload of this.payloads(room, source, effective, 'use', own)) {
        if (this.declaration(room, source, source.animalKey, 'use', payload)) {
          plans.push(this.planned(room, source, effective, 'use', payload));
          break;
        }
      }
    }
    return plans;
  }

  /** Validate a candidate declaration against the current public projection. */
  declaration(room, source, animalKey, kind, payload) {
    try {
      validateDeclaration(RULE_SET, room, { playerId: source.playerId ?? null, animalKey, kind, payload,
        ...(source.actorType === 'god' ? { actorType: 'god', ownerId: source.ownerId } : {}) });
      return true;
    } catch { return false; }
  }

  planned(room, source, effective, kind, payload) {
    const plan = { token: source.token, playerId: source.playerId ?? null, animalKey: effective,
      actorType: source.actorType ?? 'player',
      payload: { type: source.actorType === 'god' ? 'request_god_skill' : 'request_skill', payload, kind } };
    // The live room rolls koi dice server-side; only the declaration needs a
    // unique operation id so the command can lock that roll.
    if (effective === 'koi') plan.payload.operationId =
      `demo-koi-${room.id.slice(0, 8)}-${room.roundNumber}-${++this.koiSerial}-physical`;
    return plan;
  }

  playerPlan(input, judgeToken, playerId) {
    return this.skillPlans(input, judgeToken).find(plan => plan.actorType === 'player' && plan.playerId === playerId) ?? null;
  }

  /** A legal referee operation, never applied by a snapshot or a bot tick. */
  judgePlan(input, judgeToken, { requestId = null } = {}) {
    const room = this.internal(input);
    const plan = (payload, lesson, request = null) => ({ token: judgeToken, payload, lesson,
      ...(request ? { playerId: request.playerId, animalKey: effectiveRole(room, request) } : {}) });
    for (const request of room.current.skills ?? []) {
      if (requestId && request.id !== requestId) continue;
      if (request.status === 'pending') return plan({ type: 'resolve_skill', requestId: request.id, approved: true }, 'application', request);
      const lionBoard = demoLionBoardPlan(this.internal(room), judgeToken, request.id);
      if (lionBoard) return lionBoard;
      const execution = EXECUTION_PHASES.has(room.phase)
        ? this.deliveryPlan(room, judgeToken, request.id) ?? this.confirmationPlan(room, judgeToken, request.id) : null;
      if (execution) return { ...execution, playerId: request.playerId, animalKey: effectiveRole(room, request) };
    }
    // An active skill guide must never accidentally confirm another request.
    if (requestId) return null;
    const delivery = EXECUTION_PHASES.has(room.phase) ? this.deliveryPlan(room, judgeToken) : null;
    if (delivery) return delivery;
    const confirmation = EXECUTION_PHASES.has(room.phase) ? this.confirmationPlan(room, judgeToken) : null;
    if (confirmation) return confirmation;
    for (const [collection, type, lesson] of [
      ['damageReports', 'resolve_skunk_damage', 'damage-report'],
      ['combatReports', 'resolve_combat_report', 'combat-report'],
      ['battleReports', 'resolve_skill_battle', 'battle-report'],
    ]) {
      const report = (room.current[collection] ?? []).find(item => item.status === 'pending');
      if (report) return plan({ type, reportId: report.id, approved: true }, lesson,
        room.current.skills.find(request => request.id === report.skillRequestId));
    }
    if (['postgame', 'settlement'].includes(room.phase)) {
      const check = (postgame(room).combatChecks ?? []).find(item => item.status === 'pending');
      if (check) return plan({ type: 'resolve_postgame_combat_check', skillRequestId: check.skillRequestId, approved: true },
        'postgame-combat-check', room.current.skills.find(request => request.id === check.skillRequestId));
    }
    if (room.phase === 'playing') {
      if (room.current.god?.borrowedAnimalKey && !room.current.god.boundPlayerId) {
        // Independent teaching rankings include eliminated players. This is a
        // referee fallback rehearsal, not evidence submitted by a collector.
        const playerId = this.simulationRankings(room).at(-1);
        const player = room.players.find(person => person.id === playerId);
        if (player) return { ...plan({ type: 'bind_god', gameRound: 8, playerId: player.id }, 'god-binding'), playerId: player.id };
      }
    }
    if (['playing', 'postgame'].includes(room.phase)) {
      const poison = awaitingViperTargets(room)[0];
      if (poison) return plan({ type: 'confirm_viper_target', requestId: poison.id,
        payload: { targetId: this.choose(room.players).id } }, 'viper-target', poison);
      const playerId = (room.current.timingMissingPlayerIds ?? []).find(id => room.current.rankings.includes(id));
      if (playerId) {
        const deaths = deathRounds(room);
        return { ...plan({ type: 'set_elimination_round', playerId, gameRound: deaths.length ? Math.max(...deaths) : 14 }, 'elimination-round'), playerId };
      }
    }
    return null;
  }

  stagePlan(input, judgeToken) {
    const room = this.internal(input);
    const pending = (room.current.skills ?? []).some(request => request.status === 'pending')
      || ['damageReports', 'combatReports', 'battleReports'].some(key => (room.current[key] ?? []).some(report => report.status === 'pending'));
    const executing = this.executionRows(room).some(row => (row.blocks ?? []).some(edge => edge.startsWith(`${room.phase}->`)));
    let type = null;
    if (room.phase === 'lobby' && room.players.length === 8) type = 'draw';
    else if (['draw', 'pick'].includes(room.phase) && room.players.length === 8
        && room.players.every(player => room.current.picks[player.id]) && (room.phase === 'pick' || room.current.god?.borrowedAnimalKey)
        && (room.phase !== 'pick' || !this.draftPlan(room, judgeToken))
        && (room.phase !== 'draw' || !this.demoRefresh || room.players.every(player => room.current.animalDrawConfirmed?.[player.id])
          && room.players.every(player => Date.parse(this.engine.animalRefreshAvailability(room, player.id).opensAt) <= this.engine.animalRefreshNow()))) type = 'advance';
    else if (room.phase === 'pregame' && !pending && prep(room).ready) type = 'start_game';
    else if (room.phase === 'playing' && this.physicalRankings(room).filter(Boolean).length >= room.players.length - 1 && !pending && !executing
        && (!room.current.god?.borrowedAnimalKey || room.current.god.boundPlayerId) && !awaitingViperTargets(room).length
        && (room.current.timingMissingPlayerIds ?? []).length === 0) type = 'finish_game';
    else if (room.phase === 'postgame' && !pending && !executing && postgame(room).ready) type = 'prepare_settlement';
    else if (room.phase === 'settlement' && !pending && !executing
        && postgame(room).combatReady !== false && postgame(room).armorReady !== false) type = 'confirm_settlement';
    return type ? { token: judgeToken, payload: { type } } : null;
  }

  payloads(room, source, animalKey, kind, own) {
    const others = this.shuffle(room.players.filter(player => player.id !== source.playerId).map(player => player.id));
    const use = extra => ({ ...(source.animalKey === 'parrot' ? { mode: 'use', copiedAnimalKey: animalKey } : {}), ...extra });
    if (kind === 'copy') return others.filter(id => roleOf(room.current.picks[id]) !== 'parrot').map(targetId => ({ mode: 'copy', targetId }));
    const times = own.filter(request => kindOf(request) === 'use').length;
    const start = source.actorType === 'god' && room.roundNumber === 1 ? 9 : 1;
    if (['mouse', 'deer', 'weasel', 'skunk', 'spider', 'mandarin-duck', 'flamingo'].includes(animalKey)) {
      const targets = animalKey === 'skunk' ? this.shuffle([...others, source.playerId].filter(Boolean)) : others;
      return targets.map(targetId => use({ targetId }));
    }
    if (animalKey === 'goshawk') return [use({})];
    if (animalKey === 'lion') return [use({ gameRound: Math.max(10, start) })];
    if (animalKey === 'rabbit') {
      const previous = own.filter(request => kindOf(request) === 'use' && request.status !== 'rejected')
        .reduce((latest, request) => Math.max(latest, Number(request.payload?.effectiveRound) || 0), 0);
      const effectiveRound = Math.max(2, start, previous + 1);
      return effectiveRound <= 10 ? [use({ effectiveRound, gameRound: effectiveRound - 1 })] : [];
    }
    if (animalKey === 'cat') return [use({ effectiveRound: Math.min(10, Math.max(2, start) + times), gameRound: Math.min(9, Math.max(2, start) + times - 1) })];
    if (animalKey === 'fox') return others.map(targetId => use({ gameRound: Math.max(2, start) + times, effectiveRound: Math.max(2, start) + times + 1 }));
    if (animalKey === 'viper') return [use({ gameRound: Math.max(6, start) + Math.floor(this.choose([0, 1, 2, 3])), targetRank: this.choose([1, 2, 3, 4, 5, 6, 7, 8]) })];
    if (animalKey === 'monkey') {
      const ids = this.shuffle(room.players.map(player => player.id));
      return [use({ predictions: ids.map((playerId, index) => ({ playerId, rank: index + 1 })) })];
    }
    if (animalKey === 'pangolin') return [use({})];
    if (animalKey === 'wolf') {
      // Try all triples: a bear or copied bear may eliminate some choices.
      const triples = [];
      for (let a = 0; a < others.length; a++) for (let b = a + 1; b < others.length; b++) for (let c = b + 1; c < others.length; c++) triples.push(use({ targetIds: [others[a], others[b], others[c]] }));
      return triples;
    }
    if (animalKey === 'peacock') {
      const first = Math.max(3, start);
      return [use({ gameRounds: [first, first + 2, first + 4], tribes: [this.choose(TRIBES)] })];
    }
    if (animalKey === 'owl') return [use({ gameRound: Math.max(6, start + 1) })];
    if (animalKey === 'koi') return [use({})];
    return [];
  }

  reportPlan(room, judgeToken) {
    const deaths = deathRounds(room), endedRound = deaths.length ? Math.max(...deaths) : null;
    const unresolvedSkills = (room.current.skills ?? []).some(request => request.status === 'pending'
      || request.status !== 'rejected' && request.collaboration && !request.collaboration.completedAt);
    // Record the dog's surviving battle before a later lethal report can end
    // the game. The fact still uses the ordinary reporting and approval flow.
    const requests = [...(room.current.skills ?? [])].sort((a, b) => Number(isAnimal(room, b, 'dog')) - Number(isAnimal(room, a, 'dog')));
    for (const request of requests) {
      if (!activeUse(request) || request.status !== 'approved' || kindOf(request) === 'copy' || !request.playerId) continue;
      const animal = animalKeyOfUse(room, request), god = request.actorType === 'god';
      const token = god ? judgeToken : this.botToken(room, request.playerId);
      if (!token || !god && this.frozen(room, request.playerId)) continue;
      const start = god ? (room.current.god?.effectStartRound ?? 1) : 1;
      const others = this.shuffle(room.players.filter(player => player.id !== request.playerId).map(player => player.id));
      if (animal === 'dog' && !(room.current.battleReports ?? []).some(report => report.skillRequestId === request.id)) {
        const gameRound = Math.max(6, start);
        if (endedRound != null && gameRound > endedRound) continue;
        return { token, playerId: request.playerId, animalKey: effectiveRole(room, request), payload: { type: 'record_skill_battle', skillRequestId: request.id,
          opponentId: this.choose(others), gameRound, killable: true, survived: true, hasIceBlock: false } };
      }
      if (['peacock', 'owl'].includes(animal)) {
        const rounds = animal === 'peacock' ? (request.payload.gameRounds ?? []).filter(round => round >= start)
          : [Math.max(start, Number(request.payload.gameRound) - 1), Math.max(start, Number(request.payload.gameRound) + 1)]
            .filter(round => round !== Number(request.payload.gameRound));
        for (const gameRound of rounds) {
          if (endedRound != null && gameRound > endedRound) continue;
          if ((room.current.battleReports ?? []).some(report => report.skillRequestId === request.id && report.gameRound === gameRound)) continue;
          return { token, playerId: request.playerId, animalKey: effectiveRole(room, request), payload: { type: 'record_skill_battle', skillRequestId: request.id, opponentId: this.choose(others), gameRound,
            ...(animal === 'peacock' ? { tribes: [...(request.payload.tribes ?? [this.choose(TRIBES)])], selfCount: this.choose([1, 2, 3]), opponentCount: this.choose([1, 2, 3]) }
              : { outcome: gameRound < Number(request.payload.gameRound) ? 'loss' : 'win' }) } };
        }
      }
      if (animal === 'hedgehog' && (endedRound == null || Math.max(7, start) <= endedRound) && !(room.current.damageReports ?? []).some(report => report.skillRequestId === request.id)) return {
        token, playerId: request.playerId, animalKey: effectiveRole(room, request), payload: { type: 'report_skunk_damage', skillRequestId: request.id, entries: [{ killerId: this.choose(others), gameRound: Math.max(7, start), damage: this.choose([10, 12, 15]) }] },
      };
      if (endedRound == null && !unresolvedSkills && (!room.current.god?.borrowedAnimalKey || room.current.god.boundPlayerId)
          && ['wolf', 'spider'].includes(animal) && !(room.current.combatReports ?? []).some(report => report.skillRequestId === request.id)
          && !this.state(room.id)[`combat:${request.id}`]) {
        // Deferred God declarations can include the eventual host. Hunt another
        // declared target so the simulated kill still belongs to the skill owner.
        // Each simulated death has one actual killer. A pending report already
        // reserves that death before the referee approves it; Spider may attest
        // the same event, while Wolf hunts another still-living declared target.
        const lethal = [...(room.current.combatEvents ?? []).filter(event => event.lethal !== false),
          ...(room.current.combatReports ?? []).filter(report => report.status === 'pending' && report.lethal !== false)];
        const victimId = animal === 'wolf' ? this.choose((request.payload.targetIds ?? []).filter(id => id !== request.playerId
          && !lethal.some(event => event.victimId === id))) : request.payload.targetId;
        if (!victimId) continue;
        const existing = lethal.find(event => event.victimId === victimId);
        const killerId = existing?.killerId ?? (victimId === request.playerId ? this.choose(others) : request.playerId);
        const gameRound = existing?.gameRound ?? Math.max(10, start, latestBoardRound(room));
        if (gameRound < start || deathRoundOf(room, killerId) != null && deathRoundOf(room, killerId) < gameRound) continue;
        const alivePlayerIds = existing?.alivePlayerIds ?? room.players.filter(player => player.id !== victimId
          && !lethal.some(event => event.victimId === player.id && event.gameRound <= gameRound)
          && (deathRoundOf(room, player.id) == null || deathRoundOf(room, player.id) > gameRound)).map(player => player.id);
        return { token, playerId: request.playerId, animalKey: effectiveRole(room, request), marker: `combat:${request.id}`, payload: { type: 'record_combat', skillRequestId: request.id, killerId, victimId, gameRound, damage: existing?.damage ?? 15, lethal: true,
          ...(!isPufferfishKill(room, victimId, gameRound) ? { alivePlayerIds } : {}) } };
      }
    }
    // Passive animals have no declaration row: record their simulated battles
    // through the ordinary player command so the tutorial still shows them.
    for (const player of numbered(room.players)) {
      const token = this.botToken(room, player.id);
      if (!token || this.frozen(room, player.id)) continue;
      const animal = animalOfPick(room.current.picks[player.id]);
      const busy = (room.current.skills ?? []).some(request => activeUse(request) && request.actorType !== 'god'
        && request.playerId === player.id && !PASSIVE_ROLES.has(roleOf(room.current.picks[player.id])));
      if (busy) continue;
      if (animal === 'dog' && !(room.current.battleReports ?? []).some(report => report.playerId === player.id && report.metric === 'survival')) {
        const earliest = [...deathRounds(room)].sort((a, b) => a - b)[0];
        const gameRound = Math.max(6, earliest == null ? 6 : earliest - 1);
        if (endedRound != null && gameRound > endedRound) continue;
        return { token, playerId: player.id, animalKey: roleOf(room.current.picks[player.id]), payload: { type: 'record_skill_battle', playerId: player.id,
          opponentId: this.choose(room.players.filter(other => other.id !== player.id).map(other => other.id)), gameRound, killable: true, survived: true, hasIceBlock: false } };
      }
      if (animal === 'hedgehog' && !(room.current.damageReports ?? []).some(report => report.playerId === player.id)) {
        return { token, playerId: player.id, animalKey: roleOf(room.current.picks[player.id]), payload: { type: 'report_skunk_damage', playerId: player.id,
          entries: [{ killerId: this.choose(room.players.filter(other => other.id !== player.id).map(other => other.id)), gameRound: 7, damage: 12 }] } };
      }
    }
    return null;
  }

  combatCheckPlan(room, judgeToken) {
    if (!['postgame', 'settlement'].includes(room.phase)
        || (room.current.combatReports ?? []).some(report => report.status === 'pending')) return null;
    for (const check of postgame(room).combatChecks ?? []) {
      if (check.status !== 'waiting') continue;
      // A submitted check the rules projection still shows as waiting must be
      // resolved, never submitted twice; the recorded receipt is authoritative.
      const saved = (room.current.postgameCombatChecks ?? []).find(row => row.skillRequestId === check.skillRequestId);
      if (saved && !saved.invalidatedAt && saved.status === 'pending')
        return { token: judgeToken, payload: { type: 'resolve_postgame_combat_check', skillRequestId: check.skillRequestId, approved: true },
          lesson: 'postgame-combat-check' };
      // An approved check the projection still shows as waiting attests an outdated range or
      // trigger (e.g. the game end moved); the obligation ignores it, so attest the current scope.
      // Pending combat evidence must be resolved by the referee lesson first.
      if (check.hasPendingCombat) continue;
      const token = check.kind === 'god' || !check.playerId ? judgeToken
        : this.botToken(room, check.playerId) ?? judgeToken;
      return { token, playerId: check.playerId, animalKey: check.animalKey,
        payload: { type: 'submit_postgame_combat_check', skillRequestId: check.skillRequestId, noTrigger: !check.hasTrigger } };
    }
    return null;
  }

  armorCheckPlan(room, judgeToken) {
    if (!['postgame', 'settlement'].includes(room.phase)) return null;
    const preparation = postgame(room);
    if (preparation.combatReady === false) return null;
    for (const check of preparation.armorChecks ?? []) {
      if (!check.required || check.status !== 'waiting') continue;
      const token = check.kind === 'god' || !check.playerId ? judgeToken
        : this.botToken(room, check.playerId) ?? judgeToken;
      // A changed winner or final round requires a new report, rather than
      // replaying an obsolete approval or bypassing the championship check.
      // A passive grant (e.g. a God-borrowed rooster) has no declaration: its report names the
      // subject, and for the God also the owner, instead of a request.
      const subject = check.skillRequestId != null ? { skillRequestId: check.skillRequestId }
        : { playerId: check.playerId, ...(check.kind === 'god' ? { actorType: 'god', ownerId: check.participantId } : {}) };
      const previous = [...(room.current.battleReports ?? [])].reverse().find(report => report.skillRequestId === check.skillRequestId
        && (check.skillRequestId != null || report.playerId === check.playerId)
        && report.metric === 'armored_win' && ['pending', 'approved'].includes(report.status));
      if (previous) return { token: judgeToken, playerId: check.playerId, animalKey: 'rooster',
        payload: { type: 'remove_skill_battle', reportId: previous.id } };
      const gameRound = check.gameRound ?? Math.min(100, Math.max(14, Number(room.current.god?.effectStartRound) || 1,
        ...Object.values(room.current.eliminationRounds ?? {}).map(Number),
        ...(room.current.combatEvents ?? []).map(event => Number(event.gameRound) || 1)));
      return { token, playerId: check.playerId, animalKey: 'rooster',
        payload: { type: 'record_skill_battle', ...subject, metric: 'armored_win',
          gameRound, armor: this.choose([0, 1, 3, 5]) } };
    }
    return null;
  }

  waiting(input) {
    const room = this.internal(input);
    if (room.phase === 'finished') return '演示结束';
    if (['postgame', 'settlement'].includes(room.phase)) {
      const preparation = postgame(room);
      if (preparation.combatPendingCount) return '等待裁判确认局后战斗核对';
      if (preparation.combatWaitingIds?.length) return '等待选手登记局后战斗核对';
      if (preparation.armorChecks?.some(check => check.required && check.status === 'pending')) return '等待裁判确认夺冠护甲';
      if (preparation.armorChecks?.some(check => check.required && check.status === 'waiting')) return '等待选手登记夺冠护甲';
    }
    if (room.phase === 'settlement') return '等待手动确认结算';
    if (room.phase === 'draw' || room.phase === 'pick') return '等待手动确认进入赛前准备';
    if (room.phase === 'lobby') return '等待手动开始抽签';
    if ((room.current.skills ?? []).some(request => request.status === 'pending')) return '等待裁判确认技能';
    if (room.phase === 'playing' && room.current.god?.borrowedAnimalKey && !room.current.god.boundPlayerId) return '等待补录第 8 回合完整八人排名末位（含已淘汰选手）';
    if (room.phase === 'playing' && awaitingViperTargets(room).length) return '等待裁判确认毒液目标';
    const states = Object.values(room.current.ruleProjection?.executionStates ?? {});
    if (states.some(state => state.awaitingAcknowledgement)) return '等待相关选手确认收到';
    if (states.some(state => state.executionStatus === 'awaiting_execution')) return '等待裁判确认技能实际生效';
    if ([...(room.current.damageReports ?? []), ...(room.current.combatReports ?? []), ...(room.current.battleReports ?? [])].some(report => report.status === 'pending')) return '等待裁判确认战斗登记';
    return room.phase === 'pregame' ? '等待手动开始对局' : room.phase === 'postgame' ? '等待手动确认局后技能并结算' : '等待手动确认完赛';
  }

  eliminationPlan(room, judgeToken) {
    // Let visitors review applications, notifications and battle facts before
    // generating the eliminations. An execution window that only closes at the
    // real game end is confirmed after the terminal, never before it.
    if (room.phase !== 'playing') return null;
    // The first-game symbiosis host is fixed at round 8, before any simulated death (round 10+);
    // a God-borrowed pufferfish's blast is only derivable once it is bound.
    if (room.current.god?.borrowedAnimalKey && !room.current.god.boundPlayerId) return null;
    if ((room.current.skills ?? []).some(request => request.status === 'pending')) return null;
    if (['damageReports', 'combatReports', 'battleReports'].some(key => (room.current[key] ?? []).some(report => report.status === 'pending'))) return null;
    const blocking = this.executionRows(room).filter(row => row.kind !== 'confirmExecution'
      && (row.blocks ?? []).some(edge => edge.startsWith('playing->')));
    if (blocking.length) return null;
    const order = this.physicalRankings(room);
    const unranked = room.players.filter(player => !order.includes(player.id));
    if (unranked.length <= 1) return null;
    const deaths = room.players.map(player => ({ player, round: deathRoundOf(room, player.id) }))
      .filter(row => row.round != null).sort((a, b) => a.round - b.round);
    // After a pufferfish blast the real game goes on: its casualties drop out first and the
    // survivors play on for the top places, as the blast's survivor ranking requires.
    const { casualties } = pufferBlast(room);
    const blasted = unranked.filter(player => casualties.has(player.id));
    const victim = deaths.find(row => unranked.some(player => player.id === row.player.id))?.player
      ?? this.choose(blasted.length ? blasted : unranked);
    const token = this.botToken(room, victim.id);
    if (!token) return null;
    if (deathRoundOf(room, victim.id) == null) {
      const lastRound = Math.max(12, ...(room.current.skills ?? []).map(request => Math.max(Number(request.payload?.gameRound) || 0, ...(request.payload?.gameRounds ?? []))),
        ...deathRounds(room), ...deaths.map(row => row.round), latestBoardRound(room));
      const gameRound = Math.min(100, lastRound + 1);
      const killer = this.choose(unranked.filter(player => player.id !== victim.id
        && (deathRoundOf(room, player.id) == null || deathRoundOf(room, player.id) > gameRound)));
      if (!killer) return null;
      const killerId = killer.id;
      const alivePlayerIds = unranked.filter(player => player.id !== victim.id
        && (deathRoundOf(room, player.id) == null || deathRoundOf(room, player.id) > gameRound)).map(player => player.id);
      return { token: judgeToken, playerId: victim.id, animalKey: roleOf(room.current.picks[victim.id]), payload: { type: 'record_combat', killerId, victimId: victim.id, gameRound, damage: 15, lethal: true,
        ...(!isPufferfishKill(room, victim.id, gameRound) ? { alivePlayerIds } : {}) } };
    }
    return { token: this.frozen(room, victim.id) ? judgeToken : token, playerId: victim.id,
      animalKey: roleOf(room.current.picks[victim.id]), payload: { type: 'record_elimination', playerId: victim.id } };
  }

  terminalRankingPlan(room, judgeToken) {
    if (!['playing', 'postgame'].includes(room.phase)) return null;
    if (!demoBoardNeeded(room)) return null;
    // A pending lethal report is a death not yet in the facts; the board waits for it.
    if ((room.current.combatReports ?? []).some(report => report.status === 'pending' && report.lethal !== false)) return null;
    const hasBoard = round => (room.current.ruleFacts ?? []).some(fact => fact.kind === 'board.recruitStart'
      && fact.status !== 'withdrawn' && Number(fact.key?.gameRound) === round);
    // Boards are physical observations for every recorded death, including one
    // registered as an elimination timing without a combat event (puffer).
    const missing = [...room.players.map(player => deathRoundOf(room, player.id)).filter(round => round != null).map(round => round + 1),
      ...(room.current.combatEvents ?? []).filter(event => event.lethal !== false).map(event => Number(event.gameRound) + 1)]
      .filter((round, index, all) => Number.isSafeInteger(round) && all.indexOf(round) === index && !hasBoard(round))
      .sort((left, right) => left - right)[0];
    if (missing == null) return null;
    const gameRound = missing;
    const rankings = this.state(room.id).simulationRankings ?? this.simulationRankings(room);
    return { token: judgeToken, payload: { type: 'record_rule_fact', kind: 'board.recruitStart', key: { gameRound },
      value: { players: demoBoardPlayers(room, gameRound, rankings.filter(Boolean)) },
      operationId: `demo-recruit-board-${room.roundNumber}-${gameRound}-physical` } };
  }

  simulationRankings(room) {
    const order = this.physicalRankings(room);
    const remaining = numbered(room.players).filter(player => !order.includes(player.id)).map(player => player.id);
    return order.map(id => id ?? remaining.shift());
  }

  drawReadyPlan(input, { excludePlayerId = null } = {}) {
    const room = this.internal(input);
    if (!this.demoRefresh || !this.refreshEnabled || room.roundNumber !== 1 || room.phase !== 'draw') return null;
    const player = numbered(room.players).find(item => item.id !== excludePlayerId
      && !room.current.animalDrawConfirmed?.[item.id] && room.current.picks[item.id] && this.botToken(room, item.id));
    return player ? { token: this.botToken(room, player.id), playerId: player.id,
      animalKey: room.current.picks[player.id], payload: { type: 'confirm_draw_animal', expectedAnimalKey: room.current.picks[player.id] } } : null;
  }

  plan(input, judgeToken) {
    const room = this.internal(input);
    const ready = this.drawReadyPlan(room, { excludePlayerId: this.mode === 'player' ? this.openingPlayerId : null });
    if (ready) return ready;
    const draft = this.draftPlan(room, judgeToken);
    if (draft) return draft;
    const choose = items => this.choose(items);
    const internal = this.internal(room);
    if (room.phase === 'settlement') return demoFactPlan(internal, judgeToken, { choose })
      ?? this.combatCheckPlan(room, judgeToken) ?? this.armorCheckPlan(room, judgeToken) ?? demoEvidencePlan(internal, judgeToken, { choose });
    if (!SKILL_PHASES.has(room.phase)) return null;
    const openingFact = demoOpeningFactPlan(internal, judgeToken);
    if (openingFact) return openingFact;
    const clock = demoClockPlan(internal, judgeToken);
    if (clock) return clock;
    const delivery = this.deliveryPlan(room, judgeToken);
    if (delivery) return delivery;
    const acknowledgement = this.acknowledgementPlan(room);
    if (acknowledgement) return acknowledgement;
    const confirmation = this.confirmationPlan(room, judgeToken);
    if (confirmation) return confirmation;
    const finalRanking = this.terminalRankingPlan(room, judgeToken);
    if (finalRanking) return finalRanking;
    const skills = this.skillPlans(room, judgeToken);
    if (skills.length) {
      const ordinary = skills.filter(plan => plan.animalKey !== 'lion');
      return (ordinary.length ? ordinary : skills)[0];
    }
    const lionBoard = demoLionBoardPlan(this.internal(room), judgeToken);
    if (lionBoard) return lionBoard;
    if (room.phase === 'playing' || room.phase === 'postgame') {
      const report = this.reportPlan(room, judgeToken);
      if (report) return report;
    }
    const terminalFact = demoTerminalPlan(internal, judgeToken);
    if (terminalFact) return terminalFact;
    const fact = demoFactPlan(internal, judgeToken, { choose });
    if (fact) return fact;
    if (room.phase === 'postgame') return this.combatCheckPlan(room, judgeToken) ?? this.armorCheckPlan(room, judgeToken)
      ?? demoEvidencePlan(internal, judgeToken, { choose });
    return room.phase === 'playing' ? this.eliminationPlan(room, judgeToken) : null;
  }

  result(room, changed, more, action) {
    return { changed, more, phase: room.phase, action, waitingForJudge: !more && room.phase !== 'finished', message: more ? '选手正在演示操作' : this.waiting(room) };
  }

  step(roomId, judgeToken) {
    const room = this.privateRoom(roomId);
    const plan = this.plan(room, judgeToken);
    if (!plan) return this.result(room, false, false, null);
    return this.applyPlan(roomId, judgeToken, plan, room);
  }

  applyPlan(roomId, judgeToken, plan, knownRoom = null) {
    const room = knownRoom ?? this.privateRoom(roomId);
    const ownedToken = [...this.state(roomId).bots.values()].includes(plan?.token);
    if (!plan?.payload || plan.token !== judgeToken && !ownedToken) {
      const error = new Error('演示操作不存在或不属于本房间');
      error.status = 403;
      throw error;
    }
    const previous = new Set((room.current.skills ?? []).map(request => request.id));
    if (plan.payload.type === 'record_combat' && plan.payload.lethal !== false) {
      // Preserve the simulated standings before the lethal fact changes phase.
      // Pufferfish settlement reads these standings through the real judge
      // action, then the engine performs the forward/reverse placement order.
      this.state(roomId).simulationRankings = this.simulationRankings(room);
    }
    this.act(roomId, plan.token, plan.payload);
    if (plan.marker) this.state(roomId)[plan.marker] = true;
    const updated = this.privateRoom(roomId);
    const request = (updated.current.skills ?? []).find(item => !previous.has(item.id) && (plan.payload.type === 'request_god_skill'
      ? item.actorType === 'god' : item.actorType !== 'god' && item.playerId === plan.playerId));
    return { ...this.result(updated, true, !!this.plan(updated, judgeToken), plan.payload.type),
      ...(plan.playerId ? { playerId: plan.playerId } : {}),
      ...(request?.id || plan.payload.requestId ? { requestId: request?.id ?? plan.payload.requestId } : {}),
    };
  }

  forget(roomId) {
    this.rooms.delete(roomId);
    this.identities.delete(roomId);
    this.internals.delete(roomId);
    this.views.delete(roomId);
    this.revisions.delete(roomId);
  }
}

/** Physical pufferfish deaths suppress blast casualty claims in the simulation. */
function isPufferfishKill(room, victimId, gameRound) {
  return (room.current.skills ?? []).some(request => request.status === 'approved'
    && kindOf(request) !== 'copy' && request.playerId === victimId && effectiveRole(room, request) === 'pufferfish'
    && (request.actorType !== 'god' || gameRound >= (room.current.god?.effectStartRound ?? 9)));
}
