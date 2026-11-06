import { randomInt } from 'node:crypto';
import { TournamentEngine, TournamentError } from "#server/engine/tournament.mjs";
import {
  ANIMAL_ROLE_COUNT, BATTLE_TRIBES, PASSIVE_ROLE_IDS,
  assertSkillPhase, eliminationRoundFor, pendingViperTargets, requiredEliminationTimingIds,
  roleForSkill, runtimeSkillEffect, skillUseLimit, validateSkillRequest,
} from '#server/engine/skills.mjs';
import { isExecutionAbility, collaborationAwaitingAcknowledgement } from '#server/engine/execution.mjs';
import { pregamePreparation } from '#server/engine/pregame.mjs';
import { postgamePreparation } from '#server/engine/postgame.mjs';
import { rabbitReceiptWindow } from '#server/community/rabbit-notification-window.mjs';
import { demoLionBoardPlan } from '#server/tournament/demo-lion.mjs';
import { demoFactPlan, demoOpeningFactPlan } from '#server/tournament/demo-facts.mjs';
import { effectiveCombatEvents } from '#server/ingest/combat/ingest-combat-state.mjs';

const NAMES = Object.freeze(['云朵', '松果', '晚星', '团子', '竹叶', '泡泡', '月牙', '山风', '小满', '薄荷', '奶糖', '海盐', '小雪', '青柠', '麦芽', '柚子']);
const PASSIVES = new Set(PASSIVE_ROLE_IDS);
const SKILL_PHASES = new Set(['pregame', 'playing', 'postgame']);
const phaseStage = phase => ({ pregame: 'pre', playing: 'during', postgame: 'post' })[phase];
const kindOf = request => request.kind ?? request.payload?.mode ?? 'use';
const roleOf = pick => Number(typeof pick === 'object' ? pick?.roleId : pick);
const allRoles = () => Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1);
const numbered = players => [...players].sort((a, b) => (a.number ?? a.seat ?? 9) - (b.number ?? b.seat ?? 9));
const isPufferfishKill = (room, victimId, gameRound) => (room.current.skills ?? []).some(request => request.status === 'approved'
  && kindOf(request) !== 'copy' && request.playerId === victimId && roleForSkill(room, request) === 26
  && (request.actorType !== 'god' || gameRound >= (room.current.god?.effectStartRound ?? 9)));

// A rabbit notice outside its receipt window waits for no one; like the
// engine's finish guard, it only blocks progress when evidence is required.
const dormantRabbit = (room, request) => request.collaboration?.receiptWindow?.receiptRequired === false
  && !request.evidenceRequired && !request.collaboration.requireEvidence && roleForSkill(room, request) === 9;

/** Only an isolated demonstration engine receives these first-round examples. */
export class DemoTournamentEngine extends TournamentEngine {
  constructor(state = {}, options = {}) {
    super(state, options);
    this.tutorialExamples = options.tutorialExamples !== false;
    this.demoMatchmakingStarts = new Map();
    this.demoMatchmakingNow = options.demoAnimalRefreshNow ?? Date.now;
    if (this.demoAnimalRefreshEnabled && !options.refreshCoinBalance) {
      // The core stages a receipt before checking the pending debit. Read the
      // committed room here, matching the real wallet's pre-debit contract.
      this.refreshCoinBalance = (player, room) => this.demoRefreshBalance(this.rooms[room.id] ?? room, player.id);
    }
  }

  action(roomId, token, payload, authority = null) {
    const previousPhase = this.rooms[roomId]?.phase;
    const result = super.action(roomId, token, payload, authority);
    const room = this.rooms[roomId];
    if (previousPhase === 'pregame' && room?.phase === 'playing') {
      this.demoMatchmakingStarts.set(roomId, { roundNumber: room.roundNumber, at: this.demoMatchmakingNow() });
    }
    return result;
  }

  demoRefreshBalance(room, playerId) {
    return Math.max(0, 2 - (room.current.animalRefreshes ?? []).filter(receipt => receipt.playerId === playerId).length);
  }

  refreshRabbitReceiptWindows(room) {
    super.refreshRabbitReceiptWindows(room);
    // Teaching time is an isolated simulation asset. Present each declared
    // rabbit example at its preceding turn so visitors can practise the real
    // receipt control. The production engine never reads this teaching clock.
    const examples = (room.current?.skills ?? []).filter(request => {
      try { return request.status !== 'rejected' && kindOf(request) !== 'copy' && roleForSkill(room, request) === 9; }
      catch { return false; }
    });
    const gameRound = Math.max(0, ...examples.map(request => Number(request.payload?.gameRound) || 0));
    for (const request of examples) {
      const window = rabbitReceiptWindow(room, request, { roleId: 9, gameRound });
      if (request.collaboration) request.collaboration.receiptWindow = window;
      for (const notice of room.current.notices ?? []) if (notice.requestId === request.id) notice.receiptWindow = structuredClone(window);
    }
  }

  chooseAnimalRefreshIndex(room, player, candidates) {
    if (this.tutorialExamples && room.roundNumber === 1 && player.id === this.demoOpeningPlayerId
        && !(room.current.animalRefreshes ?? []).some(receipt => receipt.playerId === player.id)) {
      // Reserve the deer for the visitor's first real tutorial refresh.
      return candidates.indexOf(4);
    }
    return super.chooseAnimalRefreshIndex(room, player, candidates);
  }

  assignFirstRoundDraw(room) {
    super.assignFirstRoundDraw(room);
    if (room.roundNumber !== 1 || !this.tutorialExamples) return;
    const opening = room.players.find(player => player.id === this.demoOpeningPlayerId);
    const first = room.players.find(player => player.number === 1);
    if (opening && first) [opening.number, first.number] = [first.number, opening.number];
    const examples = [opening ? 2 : 4, 9, 20, 6, 13, 14, 17, 15];
    numbered(room.players).forEach((player, index) => {
      room.current.picks[player.id] = examples[index];
    });
  }
}

/**
 * Small, timer-free demonstration driver. Every change goes through the same
 * TournamentEngine actions as a real room. The caller owns the timers and the
 * isolated engine. Bot operations and referee plans remain separate so each
 * demonstration view can decide which confirmations the visitor controls.
 */
export class DemoController {
  constructor(engine, { random = Math.random, preferUnseen = true, mode = null } = {}) {
    this.engine = engine;
    this.random = random;
    this.preferUnseen = preferUnseen;
    this.mode = mode;
    this.rooms = new Map();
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

  room(roomId, judgeToken) {
    const room = this.engine.getPrivateRoom(roomId);
    this.engine.judge(room, this.engine.session(judgeToken));
    return room;
  }

  act(roomId, token, payload) {
    const room = this.engine.getPrivateRoom(roomId);
    return this.engine.action(roomId, token, { ...payload, revision: room.revision });
  }

  botToken(room, playerId) {
    const token = this.state(room.id).bots.get(playerId);
    const player = room.players.find(item => item.id === playerId);
    return player && token && player.sessionToken === token && player.membership !== 'left' && this.engine.sessions[token] ? token : null;
  }

  frozen(room, playerId) {
    if (room.phase !== 'playing') return false;
    return (room.current.skills ?? []).some(request => {
      if (request.status !== 'approved' || kindOf(request) === 'copy' || roleForSkill(room, request) !== 1
          || !request.executionConfirmed && request.executionStatus !== 'awaiting_execution' && !request.collaboration) return false;
      const runtime = runtimeSkillEffect(room, request);
      return !runtime.ineffective && runtime.targetIds?.includes(playerId);
    });
  }

  fillSeat(roomId, judgeToken, requestedSeat) {
    const room = this.room(roomId, judgeToken);
    const occupied = new Set(room.players.filter(player => player.membership !== 'left').map(player => player.seat));
    const explicit = requestedSeat !== undefined;
    const seat = explicit ? Number(requestedSeat) : this.choose(Array.from({ length: 8 }, (_, index) => index + 1).filter(value => !occupied.has(value)));
    if (explicit && (!Number.isSafeInteger(seat) || seat < 1 || seat > 8)) throw new TournamentError('座位必须是 1–8 的整数');
    if (explicit && (room.phase !== 'lobby' || occupied.has(seat))) throw new TournamentError('这个座位暂时不能入座，请选择空座位', 409);
    if (room.phase !== 'lobby' || seat == null) return this.result(room, false, false, null);
    const takenNames = new Set(room.players.map(player => player.name));
    let name;
    for (let attempt = 0; attempt < 20; attempt++) {
      name = `${this.choose(NAMES)}${this.choose(NAMES)}#${randomInt(1000, 10000)}`;
      if (!takenNames.has(name)) break;
    }
    if (takenNames.has(name)) name = `游客${seat}#${randomInt(1000, 10000)}`;
    const actor = this.engine.createSession({ name, role: 'player' });
    try {
      this.act(roomId, actor.token, { type: 'join', seat });
    } catch (error) {
      // A failed registration must not leave a spare anonymous session behind.
      delete this.engine.sessions[actor.token];
      throw error;
    }
    const updated = this.engine.getPrivateRoom(roomId);
    const player = updated.players.find(item => item.sessionToken === actor.token);
    this.state(roomId).bots.set(player.id, actor.token);
    return { ...this.result(updated, true, updated.players.filter(item => item.membership !== 'left').length < 8, 'join'), playerId: player.id, name };
  }

  seenRoles(room) {
    const seen = new Set();
    for (const round of [...room.rounds, room.current]) {
      for (const pick of Object.values(round.picks ?? {})) seen.add(roleOf(pick));
      const borrowed = round.god?.borrowedRoleId;
      if (borrowed) seen.add(roleOf(borrowed));
      for (const request of round.skills ?? []) if (request.payload?.copiedRoleId) seen.add(Number(request.payload.copiedRoleId));
    }
    return seen;
  }

  randomRolePool(room, available) {
    // Later guided rounds avoid repeating whole-table acknowledgements.
    // The novice player also skips hawk's whole-table armor lesson. Referee
    // teaching, manual picks, observer modes and the ordinary driver retain it.
    return ['player', 'judge'].includes(this.mode) && [2, 3].includes(room.roundNumber)
      ? available.filter(role => role !== 8 && role !== 9 && (this.mode !== 'player' || role !== 16)) : available;
  }

  chooseRole(room, available) {
    available = this.randomRolePool(room, available);
    if (!this.preferUnseen) return this.choose(available);
    const seen = this.seenRoles(room);
    const fresh = available.filter(role => !seen.has(role));
    return this.choose(fresh.length ? fresh : available);
  }

  draftPlan(room, judgeToken, { firstChoice = false, preferredPlayerId = null } = {}) {
    const banned = Object.values(room.current.bans ?? {}).flat();
    const picked = Object.values(room.current.picks ?? {}).map(roleOf);
    if (room.phase === 'ban' && room.current.draftTurnId) {
      const playerId = room.current.draftTurnId, token = this.botToken(room, playerId);
      if (!token) return null;
      const available = allRoles().filter(role => !banned.includes(role) && !picked.includes(role));
      const roleId = firstChoice ? this.randomRolePool(room, available)[0] : this.chooseRole(room, available);
      if (!roleId) return null;
      const count = room.current.banOrder.indexOf(playerId) + 1;
      const seen = this.seenRoles(room);
      const leftovers = available.filter(role => role !== roleId);
      // Keeping already demonstrated animals in the ban examples lets the
      // normal three-round workflow show the whole roster without fixed picks.
      const choices = this.preferUnseen
        ? [...this.shuffle(leftovers.filter(role => seen.has(role))), ...this.shuffle(leftovers.filter(role => !seen.has(role)))]
        : this.shuffle(leftovers);
      return { token, playerId, roleId, payload: { type: 'stage_draft', roleId, roles: choices.slice(0, count), confirmed: true } };
    }
    if (room.phase === 'pick') {
      const eligible = id => room.current.pickOrder.includes(id) && !(room.current.lockedPickIds ?? []).includes(id)
        && !room.current.picks[id] && this.botToken(room, id);
      const playerId = preferredPlayerId && eligible(preferredPlayerId) ? preferredPlayerId : room.current.pickOrder.find(eligible);
      if (!playerId) {
        if (room.workflowVersion !== 2 || room.roundNumber < 2 || (room.current.draftWorkflowVersion ?? room.settings?.draftWorkflowVersion ?? 2) < 3) return null;
        const waiting = room.current.pickOrder.find(id => !(room.current.lockedPickIds ?? []).includes(id)
          && room.current.picks[id] && this.botToken(room, id)
          && (room.current.pickReady?.[id]?.roundNumber !== room.roundNumber
            || room.current.pickReady[id].roleId !== room.current.picks[id]));
        return waiting ? { token: this.botToken(room, waiting), playerId: waiting, roleId: roleOf(room.current.picks[waiting]),
          payload: { type: 'confirm_pick_animal', draftRound: room.roundNumber, expectedRoleId: room.current.picks[waiting] } } : null;
      }
      const roleId = this.chooseRole(room, allRoles().filter(role => !banned.includes(role) && !picked.includes(role)));
      return roleId ? { token: this.botToken(room, playerId), playerId, roleId, payload: { type: 'pick', roleId } } : null;
    }
    if (['draw', 'pregame'].includes(room.phase) && !room.current.god?.borrowedRoleId && room.players.length === 8 && room.players.every(player => room.current.picks[player.id])) {
      // The fixed opening tutorial teaches a normal elimination before the
      // settlement lesson. A borrowed pufferfish could end it prematurely;
      // later rounds and unrestricted observer modes retain the whole roster.
      const guidedOpening = room.roundNumber === 1 && ['player', 'judge'].includes(this.mode);
      const roleId = this.chooseRole(room, allRoles().filter(role => !banned.includes(role) && !picked.includes(role)
        && (!guidedOpening || role !== 26)));
      return roleId ? { token: judgeToken, roleId, payload: { type: 'choose_god_role', roleId } } : null;
    }
    return null;
  }

  acknowledgementPlan(room, requestId = null) {
    for (const request of room.current.skills ?? []) {
      if (requestId != null && request.id !== requestId) continue;
      const collaboration = request.collaboration;
      if (!['pending', 'approved'].includes(request.status) || !collaboration || collaboration.completedAt) continue;
      if (collaboration.receiptWindow?.receiptRequired === false) continue;
      for (const { id: playerId } of numbered(room.players.filter(player => (collaboration.playerIds ?? []).includes(player.id)))) {
        const token = this.botToken(room, playerId);
        if (!token || (collaboration.acknowledgedPlayerIds ?? []).includes(playerId)) continue;
        return { token, playerId, payload: { type: 'acknowledge_skill_collaboration', requestId: request.id } };
      }
    }
    return null;
  }

  sources(room, judgeToken) {
    const sources = numbered(room.players).filter(player => this.botToken(room, player.id) && !this.frozen(room, player.id)).map(player => ({
      playerId: player.id, roleId: roleOf(room.current.picks[player.id]), token: this.botToken(room, player.id),
    }));
    if (room.current.god?.borrowedRoleId && (room.current.god.boundPlayerId || room.phase === 'pregame')) sources.push({
      actorType: 'god', ownerId: room.god.id, playerId: room.current.god.boundPlayerId ?? null,
      roleId: room.current.god.borrowedRoleId, token: judgeToken,
      declarationPhase: phaseStage(room.phase), declaredBeforeBinding: !room.current.god.boundPlayerId,
    });
    return sources;
  }

  skillPlans(room, judgeToken) {
    const plans = [];
    for (const source of this.sources(room, judgeToken)) {
      const own = (room.current.skills ?? []).filter(request => source.actorType === 'god'
        ? request.actorType === 'god' && request.ownerId === source.ownerId
        : request.actorType !== 'god' && request.playerId === source.playerId);
      if (own.some(request => request.status === 'pending')) continue;
      const copy = own.find(request => kindOf(request) === 'copy' && request.status === 'approved');
      const kind = source.roleId === 7 && !copy ? 'copy' : 'use';
      const envelope = { ...source, kind, payload: {} };
      let effective;
      try {
        effective = kind === 'copy' ? 7 : roleForSkill(room, envelope);
        if (kind !== 'copy' && PASSIVES.has(effective)) continue;
        const spent = own.filter(request => kindOf(request) === kind).length;
        if (spent >= skillUseLimit(room, envelope)) continue;
      } catch { continue; }
      for (const payload of this.payloads(room, source, effective, kind, own)) {
        try {
          const request = { ...envelope, payload };
          // The live action rolls koi dice on the server. A harmless preview
          // value validates this plan without predicting or supplying that roll.
          const preview = effective === 28 ? { ...request, payload: { ...payload, dice: [1, 1] } } : request;
          const validated = validateSkillRequest(room, preview);
          assertSkillPhase(room, { ...request, ...validated });
          plans.push({ token: source.token, playerId: source.playerId, roleId: effective, actorType: source.actorType ?? 'player', payload: { type: source.actorType === 'god' ? 'request_god_skill' : 'request_skill', payload } });
          break;
        } catch { /* A blocked choice is omitted instead of bypassing its rule. */ }
      }
    }
    return plans;
  }

  playerPlan(room, judgeToken, playerId) {
    return this.skillPlans(room, judgeToken).find(plan => plan.actorType === 'player' && plan.playerId === playerId) ?? null;
  }

  /** A legal referee operation, never applied by a snapshot or a bot tick. */
  judgePlan(room, judgeToken, { requestId = null } = {}) {
    const plan = (payload, lesson, request = null) => ({ token: judgeToken, payload, lesson,
      ...(request ? { playerId: request.playerId, roleId: roleForSkill(room, request) } : {}) });
    for (const request of room.current.skills ?? []) {
      if (requestId && request.id !== requestId) continue;
      if (request.status === 'pending') {
        if (isExecutionAbility(room, request)) return plan({ type: 'acknowledge_skill', requestId: request.id },
          `receipt:${request.targetIds?.length > 1 ? 'all' : 'target'}`, request);
        return plan({ type: 'resolve_skill', requestId: request.id, approved: true }, 'application', request);
      }
      const lionBoard = demoLionBoardPlan(room, judgeToken, request.id);
      if (lionBoard) return lionBoard;
      if (room.phase === 'playing' && request.status === 'approved' && request.collaboration?.mode === 'two_step'
          && !request.collaboration.autoCompleteOnAcknowledgement
          && !request.collaboration.completedAt && !collaborationAwaitingAcknowledgement(request)
          && !['immune', 'ineffective'].includes(request.executionStatus)) {
        return plan({ type: 'complete_skill_collaboration', requestId: request.id },
          `execution:${request.collaboration.playerIds.length > 1 ? 'all' : 'target'}`, request);
      }
    }
    // An active skill guide must never accidentally confirm another request.
    if (requestId) return null;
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
      const check = postgamePreparation(room).combatChecks?.find(item => item.status === 'pending');
      if (check) return plan({ type: 'resolve_postgame_combat_check', skillRequestId: check.skillRequestId, approved: true },
        'postgame-combat-check', room.current.skills.find(request => request.id === check.skillRequestId));
    }
    if (room.phase === 'playing') {
      if (room.current.god?.borrowedRoleId && !room.current.god.boundPlayerId) {
        // Independent teaching rankings include eliminated players. This is a
        // referee fallback rehearsal, not evidence submitted by a collector.
        const playerId = this.simulationRankings(room).at(-1);
        const player = room.players.find(person => person.id === playerId);
        if (player) return { ...plan({ type: 'bind_god', gameRound: 8, playerId: player.id }, 'god-binding'), playerId: player.id };
      }
    }
    if (['playing', 'postgame'].includes(room.phase)) {
      const poison = pendingViperTargets(room)[0];
      if (poison) return plan({ type: 'confirm_viper_target', requestId: poison.id,
        payload: { targetId: this.choose(room.players).id } }, 'viper-target', poison);
      const playerId = requiredEliminationTimingIds(room).find(id => eliminationRoundFor(room, id) == null && room.current.rankings.includes(id));
      if (playerId) {
        const event = effectiveCombatEvents(room).find(item => item.victimId === playerId && item.lethal !== false);
        return { ...plan({ type: 'set_elimination_round', playerId, gameRound: event?.gameRound ?? 14 }, 'elimination-round'), playerId };
      }
    }
    return null;
  }

  stagePlan(room, judgeToken) {
    const pending = (room.current.skills ?? []).some(request => request.status === 'pending')
      || ['damageReports', 'combatReports', 'battleReports'].some(key => (room.current[key] ?? []).some(report => report.status === 'pending'));
    const executing = (room.current.skills ?? []).some(request => request.status !== 'rejected' && request.collaboration && !request.collaboration.completedAt && !dormantRabbit(room, request));
    let type = null;
    if (room.phase === 'lobby' && room.players.length === 8) type = 'draw';
    else if (['draw', 'pick'].includes(room.phase) && room.players.length === 8
        && room.players.every(player => room.current.picks[player.id]) && (room.phase === 'pick' || room.current.god?.borrowedRoleId)
        && (room.phase !== 'pick' || !this.draftPlan(room, judgeToken))
        && (room.phase !== 'draw' || !this.engine.demoAnimalRefreshEnabled || room.players.every(player => room.current.animalDrawConfirmed?.[player.id])
          && room.players.every(player => Date.parse(this.engine.animalRefreshAvailability(room, player.id).opensAt) <= this.engine.animalRefreshNow()))) type = 'advance';
    else if (room.phase === 'pregame' && !pending && pregamePreparation(room).ready) type = 'start_game';
    else if (room.phase === 'playing' && room.current.rankings.filter(Boolean).length === 8 && !pending && !executing
        && (!room.current.god?.borrowedRoleId || room.current.god.boundPlayerId) && !pendingViperTargets(room).length
        && requiredEliminationTimingIds(room).every(id => eliminationRoundFor(room, id) != null)) type = 'finish_game';
    else if (room.phase === 'postgame' && !pending && !executing && postgamePreparation(room).ready) type = 'prepare_settlement';
    else if (room.phase === 'settlement' && !pending && !executing
        && postgamePreparation(room).combatReady !== false && postgamePreparation(room).armorReady !== false) type = 'confirm_settlement';
    return type ? { token: judgeToken, payload: { type } } : null;
  }

  payloads(room, source, roleId, kind, own) {
    const others = this.shuffle(room.players.filter(player => player.id !== source.playerId).map(player => player.id));
    const use = extra => ({ ...(source.roleId === 7 ? { mode: 'use', copiedRoleId: roleId } : {}), ...extra });
    if (kind === 'copy') return others.filter(id => roleOf(room.current.picks[id]) !== 7).map(targetId => ({ mode: 'copy', targetId }));
    const times = own.filter(request => kindOf(request) === 'use').length;
    const start = source.actorType === 'god' && room.roundNumber === 1 ? 9 : 1;
    if ([3, 4, 6, 12, 18, 19, 25].includes(roleId)) {
      const targets = roleId === 12 ? this.shuffle([...others, source.playerId].filter(Boolean)) : others;
      return targets.map(targetId => use({ targetId }));
    }
    if (roleId === 16) return [use({ armorBased: true, initialArmorByPlayer: Object.fromEntries(room.players.map((player, index) => [player.id, index * 2])) })];
    if (roleId === 1) return [use({ gameRound: Math.max(10, start) })];
    if (roleId === 9) {
      const previous = own.filter(request => kindOf(request) === 'use' && request.status !== 'rejected')
        .reduce((latest, request) => Math.max(latest, Number(request.payload.effectiveRound) || 0), 0);
      const effectiveRound = Math.max(2, start, previous + 1);
      return effectiveRound <= 10 ? [use({ effectiveRound, gameRound: effectiveRound - 1 })] : [];
    }
    if (roleId === 8) return [use({ effectiveRound: Math.min(10, Math.max(2, start) + times), gameRound: Math.min(9, Math.max(2, start) + times - 1) })];
    if (roleId === 10) return others.map(targetId => use({ targetId, gameRound: Math.max(2, start) + times, effectiveRound: Math.max(2, start) + times + 1 }));
    if (roleId === 13) return [use({ gameRound: Math.max(6, start) + Math.floor(this.choose([0, 1, 2, 3])), targetRank: this.choose([1, 2, 3, 4, 5, 6, 7, 8]) })];
    if (roleId === 14) {
      const ids = this.shuffle(room.players.map(player => player.id));
      return [use({ predictions: ids.map((playerId, index) => ({ playerId, rank: index + 1 })) })];
    }
    if (roleId === 15) return [use({})];
    if (roleId === 17) {
      // Try all triples: a bear or copied bear may eliminate some choices.
      const triples = [];
      for (let a = 0; a < others.length; a++) for (let b = a + 1; b < others.length; b++) for (let c = b + 1; c < others.length; c++) triples.push(use({ targetIds: [others[a], others[b], others[c]] }));
      return triples;
    }
    if (roleId === 22) {
      const first = Math.max(3, start);
      return [use({ gameRounds: [first, first + 2, first + 4], tribes: [this.choose(BATTLE_TRIBES)] })];
    }
    if (roleId === 23) return [use({ gameRound: Math.max(6, start + 1) })];
    if (roleId === 28) return [use({})];
    return [];
  }

  reportPlan(room, judgeToken) {
    const endedRound = room.current.pufferfishEndedRound;
    const unresolvedSkills = (room.current.skills ?? []).some(request => request.status === 'pending'
      || request.status !== 'rejected' && request.collaboration && !request.collaboration.completedAt);
    // Record the dog's surviving battle before a later lethal report can end
    // the game. The fact still uses the ordinary reporting and approval flow.
    const requests = [...(room.current.skills ?? [])].sort((a, b) => Number(roleForSkill(room, b) === 27) - Number(roleForSkill(room, a) === 27));
    for (const request of requests) {
      if (request.status !== 'approved' || kindOf(request) === 'copy' || !request.playerId) continue;
      const roleId = roleForSkill(room, request), god = request.actorType === 'god';
      const token = god ? judgeToken : this.botToken(room, request.playerId);
      if (!token || !god && this.frozen(room, request.playerId)) continue;
      const start = god ? room.current.god.effectStartRound : 1;
      const others = this.shuffle(room.players.filter(player => player.id !== request.playerId).map(player => player.id));
      if (roleId === 27 && !(room.current.battleReports ?? []).some(report => report.skillRequestId === request.id)) {
        const gameRound = Math.max(6, start);
        if (endedRound != null && gameRound > endedRound) continue;
        return { token, playerId: request.playerId, roleId, payload: { type: 'record_skill_battle', skillRequestId: request.id,
          opponentId: this.choose(others), gameRound, killable: true, survived: true, hasIceBlock: false } };
      }
      if ([22, 23].includes(roleId)) {
        const rounds = roleId === 22 ? request.payload.gameRounds.filter(round => round >= start)
          : [Math.max(start, request.payload.gameRound - 1), Math.max(start, request.payload.gameRound + 1)].filter(round => round !== request.payload.gameRound);
        for (const gameRound of rounds) {
          if (endedRound != null && gameRound > endedRound) continue;
          if ((room.current.battleReports ?? []).some(report => report.skillRequestId === request.id && report.gameRound === gameRound)) continue;
          return { token, playerId: request.playerId, roleId, payload: { type: 'record_skill_battle', skillRequestId: request.id, opponentId: this.choose(others), gameRound,
            ...(roleId === 22 ? { selfCount: this.choose([1, 2, 3]), opponentCount: this.choose([1, 2, 3]) } : { outcome: gameRound < request.payload.gameRound ? 'loss' : 'win' }) } };
        }
      }
      if (roleId === 21 && (endedRound == null || Math.max(7, start) <= endedRound) && !(room.current.damageReports ?? []).some(report => report.skillRequestId === request.id)) return {
        token, playerId: request.playerId, roleId, payload: { type: 'report_skunk_damage', skillRequestId: request.id, entries: [{ killerId: this.choose(others), gameRound: Math.max(7, start), damage: this.choose([10, 12, 15]) }] },
      };
      if (endedRound == null && !unresolvedSkills && (!room.current.god?.borrowedRoleId || room.current.god.boundPlayerId)
          && [17, 18].includes(roleId) && !(room.current.combatReports ?? []).some(report => report.skillRequestId === request.id)
          && !this.state(room.id)[`combat:${request.id}`]) {
        // Deferred God declarations can include the eventual host. Hunt another
        // declared target so the simulated kill still belongs to the skill owner.
        // Each simulated death has one actual killer. A pending report already
        // reserves that death before the referee approves it; Spider may attest
        // the same event, while Wolf hunts another still-living declared target.
        const deaths = [...effectiveCombatEvents(room), ...(room.current.combatReports ?? []).filter(report => report.status === 'pending')]
          .filter(event => event.lethal !== false);
        const victimId = roleId === 17 ? this.choose((request.targetIds ?? []).filter(id => id !== request.playerId
          && !deaths.some(event => event.victimId === id))) : request.payload.targetId;
        if (!victimId) continue;
        const existing = deaths.find(event => event.victimId === victimId);
        const killerId = existing?.killerId ?? (victimId === request.playerId ? this.choose(others) : request.playerId);
        const gameRound = existing?.gameRound ?? Math.max(10, start);
        if (gameRound < start || eliminationRoundFor(room, killerId) < gameRound) continue;
        const alivePlayerIds = existing?.alivePlayerIds ?? room.players.filter(player => player.id !== victimId
          && !deaths.some(event => event.victimId === player.id && event.gameRound <= gameRound)
          && (eliminationRoundFor(room, player.id) == null || eliminationRoundFor(room, player.id) > gameRound)).map(player => player.id);
        return { token, playerId: request.playerId, roleId, marker: `combat:${request.id}`, payload: { type: 'record_combat', skillRequestId: request.id, killerId, victimId, gameRound, damage: existing?.damage ?? 15, lethal: true,
          ...(!isPufferfishKill(room, victimId, gameRound) ? { alivePlayerIds } : {}) } };
      }
    }
    return null;
  }

  combatCheckPlan(room, judgeToken) {
    if (!['postgame', 'settlement'].includes(room.phase)
        || (room.current.combatReports ?? []).some(report => report.status === 'pending')) return null;
    for (const check of postgamePreparation(room).combatChecks ?? []) {
      if (check.status !== 'waiting') continue;
      const token = check.kind === 'god' ? judgeToken : this.botToken(room, check.playerId);
      if (!token) continue;
      return { token, playerId: check.playerId, roleId: check.roleId,
        payload: { type: 'submit_postgame_combat_check', skillRequestId: check.skillRequestId, noTrigger: !check.hasTrigger } };
    }
    return null;
  }

  armorCheckPlan(room, judgeToken) {
    if (!['postgame', 'settlement'].includes(room.phase)) return null;
    const preparation = postgamePreparation(room);
    if (preparation.combatReady === false) return null;
    for (const check of preparation.armorChecks ?? []) {
      if (!check.required || check.status !== 'waiting') continue;
      const token = check.kind === 'god' ? judgeToken : this.botToken(room, check.playerId);
      if (!token) continue;
      // A changed winner or final round requires a new report, rather than
      // replaying an obsolete approval or bypassing the championship check.
      const previous = [...(room.current.battleReports ?? [])].reverse().find(report => report.skillRequestId === check.skillRequestId
        && report.metric === 'armored_win' && ['pending', 'approved'].includes(report.status));
      if (previous) return { token: judgeToken, playerId: check.playerId, roleId: 24,
        payload: { type: 'remove_skill_battle', reportId: previous.id } };
      const gameRound = check.gameRound ?? Math.min(100, Math.max(14, Number(room.current.god?.effectStartRound) || 1,
        ...Object.values(room.current.eliminationRounds ?? {}).map(Number),
        ...(room.current.combatEvents ?? []).map(event => Number(event.gameRound) || 1)));
      return { token, playerId: check.playerId, roleId: 24,
        payload: { type: 'record_skill_battle', skillRequestId: check.skillRequestId, metric: 'armored_win',
          gameRound, armor: this.choose([0, 1, 3, 5]) } };
    }
    return null;
  }

  waiting(room) {
    if (room.phase === 'finished') return '演示结束';
    if (['postgame', 'settlement'].includes(room.phase)) {
      const preparation = postgamePreparation(room);
      if (preparation.combatPendingCount) return '等待裁判确认局后战斗核对';
      if (preparation.combatWaitingIds?.length) return '等待选手登记局后战斗核对';
      if (preparation.armorChecks?.some(check => check.required && check.status === 'pending')) return '等待裁判确认夺冠护甲';
      if (preparation.armorChecks?.some(check => check.required && check.status === 'waiting')) return '等待选手登记夺冠护甲';
    }
    if (room.phase === 'settlement') return '等待手动确认结算';
    if (room.phase === 'draw' || room.phase === 'pick') return '等待手动确认进入赛前准备';
    if (room.phase === 'lobby') return '等待手动开始抽签';
    if ((room.current.skills ?? []).some(request => request.status === 'pending')) return '等待裁判确认技能';
    if (room.phase === 'playing' && room.current.god?.borrowedRoleId && !room.current.god.boundPlayerId) return '等待补录第 8 回合完整八人排名末位（含已淘汰选手）';
    if (room.phase === 'playing' && pendingViperTargets(room).length) return '等待裁判确认毒液目标';
    const openNotifications = (room.current.skills ?? []).filter(request => request.status !== 'rejected' && request.collaboration && !request.collaboration.completedAt && !dormantRabbit(room, request));
    if (openNotifications.some(request => ['two_step', 'acknowledgement'].includes(request.collaboration.mode)
      && request.collaboration.playerIds.some(id => !request.collaboration.acknowledgedPlayerIds?.includes(id)))) return '等待相关选手确认收到';
    if (openNotifications.length) return '等待裁判确认技能实际生效';
    if ([...(room.current.damageReports ?? []), ...(room.current.combatReports ?? []), ...(room.current.battleReports ?? [])].some(report => report.status === 'pending')) return '等待裁判确认战斗登记';
    return room.phase === 'pregame' ? '等待手动开始对局' : room.phase === 'postgame' ? '等待手动确认局后技能并结算' : '等待手动确认完赛';
  }

  eliminationPlan(room, judgeToken) {
    // Let visitors review applications, notifications and battle facts before
    // generating the eliminations. Phase and execution confirmations stay manual.
    if (this.waiting(room) !== '等待手动确认完赛') return null;
    const unranked = room.players.filter(player => !room.current.rankings.includes(player.id));
    if (unranked.length <= 1) return null;
    const deaths = room.players.map(player => ({ player, round: eliminationRoundFor(room, player.id) }))
      .filter(row => row.round != null).sort((a, b) => a.round - b.round);
    const victim = deaths.find(row => unranked.some(player => player.id === row.player.id))?.player ?? this.choose(unranked);
    const token = this.botToken(room, victim.id);
    if (!token) return null;
    if (eliminationRoundFor(room, victim.id) == null) {
      const lastRound = Math.max(12, ...room.current.skills.map(request => Math.max(Number(request.payload?.gameRound) || 0, ...(request.payload?.gameRounds ?? []))),
        ...effectiveCombatEvents(room).map(event => event.gameRound), ...deaths.map(row => row.round));
      const gameRound = Math.min(100, lastRound + 1);
      const killer = this.choose(unranked.filter(player => player.id !== victim.id
        && (eliminationRoundFor(room, player.id) == null || eliminationRoundFor(room, player.id) > gameRound)));
      if (!killer) return null;
      const killerId = killer.id;
      const alivePlayerIds = unranked.filter(player => player.id !== victim.id
        && (eliminationRoundFor(room, player.id) == null || eliminationRoundFor(room, player.id) > gameRound)).map(player => player.id);
      return { token: judgeToken, playerId: victim.id, roleId: roleOf(room.current.picks[victim.id]), payload: { type: 'record_combat', killerId, victimId: victim.id, gameRound, damage: 15, lethal: true,
        ...(!isPufferfishKill(room, victim.id, gameRound) ? { alivePlayerIds } : {}) } };
    }
    return { token: this.frozen(room, victim.id) ? judgeToken : token, playerId: victim.id,
      roleId: roleOf(room.current.picks[victim.id]), payload: { type: 'record_elimination', playerId: victim.id } };
  }

  terminalRankingPlan(room, judgeToken) {
    if (!['playing', 'postgame'].includes(room.phase)) return null;
    const deaths = effectiveCombatEvents(room).filter(event => event.lethal !== false);
    const deathRound = playerId => {
      const explicit = room.current.eliminationRounds?.[playerId];
      if (explicit != null && room.current.pufferfishAutomaticEliminations?.[playerId] !== explicit) return explicit;
      const rounds = deaths.filter(event => event.victimId === playerId).map(event => event.gameRound);
      return rounds.length ? Math.min(...rounds) : null;
    };
    // This is the physical leaderboard after a simulated death, before animal
    // effects. A blast's projected casualties are never physical death evidence.
    const missing = deaths.find(event => !(room.current.ruleFacts ?? []).some(fact => fact.kind === 'board.recruitStart'
      && fact.key.gameRound === event.gameRound + 1));
    if (missing) {
      const gameRound = missing.gameRound + 1;
      const rankings = this.state(room.id).simulationRankings ?? this.simulationRankings(room);
      const alive = playerId => deathRound(playerId) == null || deathRound(playerId) >= gameRound;
      const ids = [...rankings.filter(alive), ...rankings.filter(playerId => !alive(playerId))];
      return { token: judgeToken, payload: { type: 'record_rule_fact', kind: 'board.recruitStart', key: { gameRound },
        value: { players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: alive(playerId) ? 30 : 0 })) },
        operationId: `demo-recruit-board-${room.roundNumber}-${gameRound}` } };
    }
    if (room.current.pufferfishEndedRound != null && !room.current.pufferfishPreRankings) {
      const rankings = this.state(room.id).simulationRankings ?? this.simulationRankings(room);
      return { token: judgeToken, playerId: room.current.pufferfishPlayerId, roleId: 26,
        payload: { type: 'record_pufferfish_order', rankings: [...rankings] } };
    }
    return null;
  }

  simulationRankings(room) {
    const remaining = numbered(room.players).filter(player => !room.current.rankings.includes(player.id)).map(player => player.id);
    return room.current.rankings.map(id => id ?? remaining.shift());
  }

  drawReadyPlan(room, { excludePlayerId = null } = {}) {
    if (!this.engine.demoAnimalRefreshEnabled || !this.engine.refreshAnimalEnabled
        || room.roundNumber !== 1 || room.phase !== 'draw') return null;
    const player = numbered(room.players).find(item => item.id !== excludePlayerId
      && !room.current.animalDrawConfirmed?.[item.id] && room.current.picks[item.id] && this.botToken(room, item.id));
    return player ? { token: this.botToken(room, player.id), playerId: player.id,
      roleId: room.current.picks[player.id], payload: { type: 'confirm_draw_animal', expectedRoleId: room.current.picks[player.id] } } : null;
  }

  plan(room, judgeToken) {
    const ready = this.drawReadyPlan(room, { excludePlayerId: this.mode === 'player' ? this.engine.demoOpeningPlayerId : null });
    if (ready) return ready;
    const draft = this.draftPlan(room, judgeToken);
    if (draft) return draft;
    if (room.phase === 'settlement') return demoFactPlan(room, judgeToken)
      ?? this.combatCheckPlan(room, judgeToken) ?? this.armorCheckPlan(room, judgeToken);
    if (!SKILL_PHASES.has(room.phase)) return null;
    const openingFact = demoOpeningFactPlan(room, judgeToken);
    if (openingFact) return openingFact;
    const acknowledgement = this.acknowledgementPlan(room);
    if (acknowledgement) return acknowledgement;
    const finalRanking = this.terminalRankingPlan(room, judgeToken);
    if (finalRanking) return finalRanking;
    const skills = this.skillPlans(room, judgeToken);
    if (skills.length) {
      const ordinary = skills.filter(plan => plan.roleId !== 1);
      return (ordinary.length ? ordinary : skills)[0];
    }
    const lionBoard = demoLionBoardPlan(room, judgeToken);
    if (lionBoard) return lionBoard;
    if (room.phase === 'playing' || room.phase === 'postgame') {
      const report = this.reportPlan(room, judgeToken);
      if (report) return report;
    }
    const fact = demoFactPlan(room, judgeToken);
    if (fact) return fact;
    if (room.phase === 'postgame') return this.combatCheckPlan(room, judgeToken) ?? this.armorCheckPlan(room, judgeToken);
    return room.phase === 'playing' ? this.eliminationPlan(room, judgeToken) : null;
  }

  result(room, changed, more, action) {
    return { changed, more, phase: room.phase, action, waitingForJudge: !more && room.phase !== 'finished', message: more ? '选手正在演示操作' : this.waiting(room) };
  }

  step(roomId, judgeToken) {
    const room = this.room(roomId, judgeToken);
    const plan = this.plan(room, judgeToken);
    if (!plan) return this.result(room, false, false, null);
    return this.applyPlan(roomId, judgeToken, plan);
  }

  applyPlan(roomId, judgeToken, plan) {
    const room = this.room(roomId, judgeToken);
    const ownedToken = [...this.state(roomId).bots.values()].includes(plan?.token);
    if (!plan?.payload || plan.token !== judgeToken && !ownedToken) {
      const error = new Error('演示操作不存在或不属于本房间');
      error.status = 403;
      throw error;
    }
    const previous = new Set(room.current.skills.map(request => request.id));
    if (plan.payload.type === 'record_combat' && plan.payload.lethal !== false) {
      // Preserve the simulated standings before the lethal fact changes phase.
      // Pufferfish settlement registers these standings through the real judge
      // action, then the engine performs the forward/reverse placement order.
      this.state(roomId).simulationRankings = this.simulationRankings(room);
    }
    this.act(roomId, plan.token, plan.payload);
    if (plan.marker) this.state(roomId)[plan.marker] = true;
    const updated = this.engine.getPrivateRoom(roomId);
    const request = updated.current.skills.find(item => !previous.has(item.id) && (plan.payload.type === 'request_god_skill'
      ? item.actorType === 'god' : item.actorType !== 'god' && item.playerId === plan.playerId));
    return { ...this.result(updated, true, !!this.plan(updated, judgeToken), plan.payload.type),
      ...(plan.playerId ? { playerId: plan.playerId } : {}),
      ...(request?.id || plan.payload.requestId ? { requestId: request?.id ?? plan.payload.requestId } : {}),
    };
  }

  forget(roomId) { this.rooms.delete(roomId); }
}

if (process.env.ZOO_RULES_GOLDEN_DIR || process.env.ZOO_RULES_GOLDEN_REPLAY === '1') {
  const { registerEngineProfile } = await import('#scripts/dev/rules/instrument-engine.mjs');
  registerEngineProfile('demo', DemoTournamentEngine);
}
