import { ANIMAL_ROLE_COUNT, PASSIVE_ROLE_IDS, assertSkillPhase, roleForSkill, runtimeSkillEffect, validateSkillRequest, chameleonDrawFor } from './skills.mjs';
import { ANIMAL_REFRESH_REVEAL_MS } from './tournament.mjs';
import { collaborationAwaitingAcknowledgement } from './execution.mjs';

const PHASES = new Set(['lobby', 'draw', 'ban', 'pick', 'pregame', 'playing', 'postgame', 'settlement']);
const PASSIVES = new Set(PASSIVE_ROLE_IDS);
const numbered = players => [...players].sort((a, b) => (a.number ?? a.seat ?? 9) - (b.number ?? b.seat ?? 9));
const roleOf = pick => Number(typeof pick === 'object' ? pick?.roleId : pick);
const copy = value => value == null ? null : structuredClone(value);
// A score-only skill is explained and acknowledged; an accepted notice instead
// continues once its recipients have confirmed receipt.
const automaticWithoutNotice = request => request?.status === 'approved' && !request.collaboration;

/** Tutorial steps use ordinary controller plans; snapshots never issue room actions. */
export class DemoGuideController {
  constructor(controller, { now = Date.now, random = max => Math.floor(Math.random() * max) } = {}) {
    this.controller = controller;
    this.now = now;
    this.random = random;
    this.states = new Map();
    this.mode = null;
    this.teachSettlement = false;
    this.receiptTaught = new Set();
    this.orientationTaught = new Set();
  }

  manualDraftPlayer(room) {
    const playerId = room.current.banOrder?.[0];
    return this.mode === 'player' && room.roundNumber === 2 && room.phase === 'ban'
      && playerId && !room.current.banConfirmed[playerId] ? playerId : null;
  }

  scope(room) {
    const seats = this.mode === 'player' ? room.players.length === 8 ? 'full'
      : this.controller.botToken(room, this.controller.engine.demoOpeningPlayerId) ? 'seating' : 'empty'
      : this.mode === 'judge' ? room.players.length === 8 ? 'full' : 'seating' : room.players.length;
    return `${this.mode ?? ''}:${room.roundNumber}:${room.phase}:${room.phase === 'draw' ? room.current.drawStartedAt ?? '' : room.phase === 'lobby' ? seats : ''}`;
  }

  state(room, judgeToken) {
    const scope = this.scope(room);
    let state = this.states.get(room.id);
    if (state?.scope === scope) return state;
    const queue = numbered(room.players).filter(player => this.controller.botToken(room, player.id));
    state = { scope, roundNumber: room.roundNumber, phase: room.phase, queue: ['pregame', 'settlement'].includes(room.phase) ? queue.map(player => player.id)
      : queue.filter(player => this.controller.playerPlan(room, judgeToken, player.id) || this.reviewFor(room, player.id)).map(player => player.id),
    cursor: 0, serial: 0, active: null, done: !PHASES.has(room.phase) || room.phase === 'settlement'
      && (!this.teachSettlement || room.roundNumber !== 1 && !(this.mode === 'player' && room.roundNumber === 2)) };
    if (this.mode === 'judge' && room.roundNumber === 1 && room.phase === 'pregame') {
      state.queue = [...queue.filter(player => player.number === 1 || player.number === 8),
        ...queue.filter(player => player.number !== 1 && player.number !== 8)].map(player => player.id);
    }
    this.states.set(room.id, state);
    return state;
  }

  pendingFor(room, playerId) {
    return (room.current.skills ?? []).find(request => request.actorType !== 'god' && request.playerId === playerId && request.status === 'pending' && (() => {
      try { assertSkillPhase(room, request); return true; } catch { return false; }
    })()) ?? null;
  }

  reviewFor(room, playerId) {
    return this.pendingFor(room, playerId) ?? (room.phase === 'playing' ? (room.current.skills ?? []).find(request => request.actorType !== 'god'
      && request.playerId === playerId && request.status === 'approved' && request.collaboration?.mode === 'two_step'
      && !request.collaboration.completedAt && !['immune', 'ineffective'].includes(request.executionStatus)) : null)
      ?? (room.phase === 'pregame' ? this.entryNoticeFor(room, playerId) : null) ?? null;
  }

  // Notification abilities take effect without the referee and notify the
  // field at once; the tutorial still stops at the owner to show the notice
  // and its receipts.
  entryNoticeFor(room, playerId) {
    return (room.current.skills ?? []).find(request => request.actorType !== 'god' && request.playerId === playerId
      && request.status === 'approved' && request.autoAccepted && collaborationAwaitingAcknowledgement(request)) ?? null;
  }

  publicPayload(plan) {
    if (!plan) return null;
    if (plan.payload.payload) return copy(plan.payload.payload);
    const { type, ...payload } = plan.payload;
    return copy(payload);
  }

  rabbitUses(room, playerId) {
    return (room.current.skills ?? []).filter(request => request.actorType !== 'god' && request.playerId === playerId
      && request.roleId === 9 && request.status !== 'rejected');
  }

  set(state, room, { kind, step = 'intro', playerId = null, sourcePlayerId = null, roleId = null, requestId = null, plan = null, payload = null, actionType = null, explainAutomatic = false, detailed = null, selectionPractice = null, targetRoleId = null }) {
    const player = room.players.find(item => item.id === playerId);
    const number = player?.number ?? null;
    state.serial++;
    state.active = {
      key: `${room.id}:${state.scope}:${playerId ?? 'god'}:${kind}:${step}:${state.serial}`,
      kind, step, playerId, sourcePlayerId, number, roleId: roleId ?? ((player ? roleOf(room.current.picks[player.id]) : null) || payload?.roleId || plan?.payload.roleId || room.current.god?.borrowedRoleId || null),
      requestId, detailed: detailed ?? (room.roundNumber === 1 && (kind === 'god' || number != null && number <= 4)),
      payload: payload ?? this.publicPayload(plan), actionType: actionType ?? plan?.payload.type ?? null,
      waiting: false, plan, explainAutomatic,
    };
    if (this.mode === 'player' && kind === 'draft') {
      state.active.selectionRank = 8 - room.current.pickOrder.indexOf(playerId);
      if (selectionPractice) state.active.selectionPractice = selectionPractice;
      if (targetRoleId) state.active.targetRoleId = targetRoleId;
      state.active.manualDraft = state.active.actionType === 'stage_draft'
        && playerId === this.manualDraftPlayer(room);
      state.active.manualPick = ['pick', 'confirm_pick_animal'].includes(state.active.actionType) && !!selectionPractice;
      if (state.active.manualDraft || state.active.manualPick) {
        state.active.waiting = ['operate', 'ready'].includes(step);
        state.active.roleId = roleOf(room.current.picks[playerId]) || null;
        state.active.payload = { roleId: room.current.picks[playerId] || null,
          ...(state.active.manualDraft ? { roles: copy(room.current.bans[playerId] ?? []) } : {}) };
      } else state.active.observingDraft = true;
    }
    if (this.mode === 'player' && room.roundNumber === 1 && room.phase === 'playing' && number === 2 && state.active.roleId === 9) {
      const uses = this.rabbitUses(room, playerId);
      const index = requestId ? uses.findIndex(request => request.id === requestId) : uses.length;
      if (index === 1) {
        state.active.skillUseNumber = 2;
        state.active.previousEffectiveRound = uses[0].payload.effectiveRound;
      }
    }
    return state.active;
  }

  scheduleRabbitReceipts(state, room, request) {
    if (!request?.collaboration) return;
    state.scheduledRabbitReceipts ??= new Set();
    if (state.scheduledRabbitReceipts.has(request.id)) return;
    state.scheduledRabbitReceipts.add(request.id);
    const acknowledged = request.collaboration.acknowledgedPlayerIds ?? [], startedAt = this.now();
    state.receiptSchedule = { requestId: request.id, entries: (request.collaboration.playerIds ?? [])
      .filter(id => id !== request.playerId && !acknowledged.includes(id) && this.controller.botToken(room, id))
      .map(playerId => ({ playerId, dueAt: startedAt + 100 + this.random(1701) })).sort((a, b) => a.dueAt - b.dueAt) };
  }

  guide(state) {
    if (!state?.active) return null;
    const { plan, explainAutomatic, ...guide } = state.active;
    return copy(guide);
  }

  /** Snapshot reads do not create steps, issue acknowledgements or change rooms. */
  peek(roomId) {
    const state = this.states.get(roomId);
    const room = this.controller.engine.rooms[roomId];
    return room && state?.scope === this.scope(room) ? this.guide(state) : null;
  }

  planValid(room, plan) {
    // A chameleon's disguise choice has no skill payload; it stays valid until the form is chosen.
    if (plan?.payload?.type === 'choose_chameleon_form') {
      const draw = chameleonDrawFor(room, plan.payload.god ? room.god?.id : plan.playerId);
      return room.phase === 'pregame' && draw?.status === 'drawn' && draw.options?.includes(plan.payload.roleId) && !this.controller.frozen(room, plan.playerId);
    }
    if (!plan?.payload?.payload || !plan.playerId) return false;
    try {
      const request = { playerId: plan.playerId, roleId: roleOf(room.current.picks[plan.playerId]), payload: plan.payload.payload };
      const preview = roleForSkill(room, request) === 28 ? { ...request, payload: { ...request.payload, dice: [1, 1] } } : request;
      const validated = validateSkillRequest(room, preview);
      assertSkillPhase(room, { ...request, ...validated });
      return !this.controller.frozen(room, plan.playerId);
    } catch { return false; }
  }

  reviewReady(room, request) {
    if (!request || request.status === 'rejected') return true;
    if (request.status !== 'approved') return false;
    const collaboration = request.collaboration;
    if (!collaboration || collaboration.completedAt || ['immune', 'ineffective'].includes(request.executionStatus)) return true;
    if (['two_step', 'acknowledgement'].includes(collaboration.mode)
        && (collaboration.playerIds ?? []).some(id => !(collaboration.acknowledgedPlayerIds ?? []).includes(id))) return false;
    // Directed declarations need recipients to know the rule before play;
    // the referee confirms their actual execution later. Field-wide notices
    // are already completed by the engine when their last receipt arrives.
    if (room.phase === 'pregame' && collaboration.mode === 'two_step') return true;
    return !!collaboration.completedAt;
  }

  progress(state, room) {
    const active = state.active;
    return this.set(state, room, { kind: 'progress', playerId: active.playerId, requestId: active.requestId,
      payload: copy(active.payload), actionType: active.actionType, detailed: active.detailed });
  }

  pregameReady(room, judgeToken) {
    return this.controller.stagePlan(room, judgeToken)?.payload.type === 'start_game';
  }

  begin(state, room, judgeToken) {
    if (state.done) return;
    if (room.phase === 'lobby') {
      const started = this.orientationTaught.has(`${room.id}:${this.mode}:start`);
      if (this.mode === 'judge' && (!started || room.players.length !== 8)) {
        this.set(state, room, { kind: 'orientation', step: started ? 'fill' : 'start',
          actionType: started ? 'demo_fill' : null, detailed: true });
        state.active.waiting = started;
        return;
      }
      if (this.mode === 'player' && room.players.length !== 8) {
        const seated = this.controller.botToken(room, this.controller.engine.demoOpeningPlayerId);
        this.set(state, room, { kind: 'orientation', step: started ? seated ? 'fill' : 'seats' : 'start',
          actionType: started ? seated ? 'demo_fill' : 'join' : null, detailed: true });
        state.active.waiting = started;
        return;
      }
      if (room.players.length !== 8) { state.done = true; return; }
      this.set(state, room, { kind: 'orientation', step: 'room-setup', actionType: 'draw', detailed: true });
      state.active.waiting = this.mode === 'judge';
      return;
    }
    if (room.phase === 'settlement') {
      const results = room.current.skillResults ?? [];
      const playerId = results.find(result => result.trace?.some(item => Number(item.delta ?? item.score ?? 0) !== 0))?.playerId ?? state.queue[0];
      this.set(state, room, { kind: 'settlement', step: this.mode === 'player' && room.roundNumber === 2 ? 'overview' : 'details',
        playerId, detailed: true });
      return;
    }
    if (['ban', 'pick'].includes(room.phase)) {
      if (this.mode === 'judge' && room.roundNumber === 2 && room.phase === 'pick'
          && !this.orientationTaught.has(`${room.id}:crowd-ready`)) {
        this.set(state, room, { kind: 'orientation', step: 'crowd-ready', detailed: true });
        return;
      }
      if (room.roundNumber === 3 && !this.orientationTaught.has(`${room.id}:round-three`)) {
        this.set(state, room, { kind: 'orientation', step: 'round-three', detailed: true });
        return;
      }
      let selectionPractice = null, preferredPlayerId = null;
      if (this.mode === 'player' && room.phase === 'pick') {
        if (room.roundNumber === 2 && !state.sharedFirstRoleId) {
          selectionPractice = 'shared-first';
          preferredPlayerId = room.current.pickOrder.at(-1);
        } else if (room.roundNumber === 2 && !state.sharedPriorityDone) {
          selectionPractice = 'shared-priority';
          preferredPlayerId = room.current.pickOrder[3];
        }
      }
      const practicedRoleId = preferredPlayerId && room.current.picks[preferredPlayerId];
      let plan = selectionPractice && practicedRoleId ? {
        token: this.controller.botToken(room, preferredPlayerId), playerId: preferredPlayerId, roleId: practicedRoleId,
        payload: { type: 'pick', roleId: practicedRoleId },
      } : this.controller.draftPlan(room, judgeToken, { firstChoice: room.roundNumber === 2 && room.phase === 'ban', preferredPlayerId });
      if (!plan) { state.done = true; return; }
      if (selectionPractice === 'shared-priority') plan = { ...plan, roleId: state.sharedFirstRoleId,
        payload: { ...plan.payload, roleId: state.sharedFirstRoleId } };
      const manualDraft = plan.payload.type === 'stage_draft' && plan.playerId === this.manualDraftPlayer(room);
      this.set(state, room, { kind: plan.payload.type === 'choose_god_role' ? 'god' : 'draft',
        step: manualDraft || selectionPractice ? 'intro' : 'operate', playerId: plan.playerId, plan,
        selectionPractice, sourcePlayerId: selectionPractice === 'shared-priority' ? state.sharedFirstPlayerId : null,
        targetRoleId: selectionPractice === 'shared-priority' ? state.sharedFirstRoleId : null });
      return;
    }
    if (room.phase === 'draw') {
      if (this.mode === 'player' && !state.drawAcknowledged) {
        this.set(state, room, { kind: 'orientation', step: 'draw', detailed: true });
        return;
      }
      if (this.mode === 'player' && room.roundNumber === 1 && !state.refreshPracticed) {
        const playerId = room.players.find(player => player.number === 1)?.id;
        const roleId = room.current.picks[playerId];
        this.set(state, room, { kind: 'refresh', step: 'refresh', playerId, roleId,
          payload: { roleId, balance: 2, remaining: 5, simulated: true }, actionType: 'refresh_animal', detailed: true });
        state.active.waiting = true;
        return;
      }
      let plan = room.current.god?.borrowedRoleId ? null : this.controller.draftPlan(room, judgeToken);
      if (this.mode === 'judge' && room.roundNumber === 1 && plan) {
        // Keep the borrowing lesson stable and distinct from the eight drawn animals.
        plan = { ...plan, roleId: 12, payload: { ...plan.payload, roleId: 12 } };
      }
      this.set(state, room, { kind: 'god', plan, payload: room.current.god?.borrowedRoleId ? { roleId: room.current.god.borrowedRoleId } : null, actionType: 'choose_god_role' });
      return;
    }
    if (this.mode === 'judge' && room.roundNumber === 1 && room.phase === 'pregame') {
      if (!state.pregameIntroduced) {
        this.set(state, room, { kind: 'orientation', step: 'pregame-progress', detailed: true });
        return;
      }
      const playerId = state.queue[state.cursor], player = room.players.find(item => item.id === playerId);
      if (player?.number === 8) {
        const notice = this.reviewFor(room, playerId);
        if (notice) {
          this.set(state, room, { kind: 'review', step: 'intro', playerId,
            requestId: notice.id, payload: copy(notice.payload), actionType: 'request_skill', explainAutomatic: true, detailed: true });
          return;
        }
      }
    }
    if (this.mode === 'player' && room.roundNumber === 1 && room.phase === 'playing'
        && !this.orientationTaught.has(`${room.id}:playing-start`)) {
      this.set(state, room, { kind: 'orientation', step: 'playing-start', detailed: true });
      return;
    }
    const playerId = state.queue[state.cursor];
    if (playerId == null) { state.done = true; return; }
    this.set(state, room, { kind: 'player', playerId, plan: this.controller.playerPlan(room, judgeToken, playerId) });
  }

  /** Synchronization changes only guide state; normal bot actions are in tick/next. */
  sync(roomId, judgeToken) {
    const room = this.controller.room(roomId, judgeToken);
    const state = this.state(room, judgeToken);
    const manualPlayerId = this.manualDraftPlayer(room);
    if (manualPlayerId && (state.active?.kind !== 'draft' || !state.active.manualDraft
        || state.active.playerId !== manualPlayerId || state.active.actionType !== 'stage_draft')) {
      // The real eighth-place confirmation is the gate, even if an older
      // guide or learned-control cache has already marked the lesson complete.
      state.done = false;
      state.active = null;
    }
    if (!state.active) this.begin(state, room, judgeToken);
    if (this.mode === 'player' && room.roundNumber === 1 && room.phase === 'pregame') {
      // Finish the required declarations and referee receipts before teaching the
      // ready state. A withdrawn or revised declaration invalidates its key.
      const readyGate = state.active?.kind === 'orientation' && state.active.step === 'pregame-ready';
      if (readyGate && !this.pregameReady(room, judgeToken)) state.active = null;
      else if (!state.active && state.done && this.pregameReady(room, judgeToken)) {
        this.set(state, room, { kind: 'orientation', step: 'pregame-ready', actionType: 'start_game', detailed: true });
      }
    }
    if (!state.active && state.done && room.phase === 'playing' && room.roundNumber === 1 && !state.eliminationDone) {
      const plan = this.controller.plan(room, judgeToken);
      if (plan?.payload.type === 'record_elimination') {
        this.set(state, room, { kind: 'elimination', playerId: plan.playerId, plan, detailed: true });
      }
    }
    const active = state.active;
    if (!active) return null;
    if (active.kind === 'refresh') {
      const receipts = (room.current.animalRefreshes ?? []).filter(receipt => receipt.playerId === active.playerId);
      const receipt = receipts.at(-1);
      if (receipt && room.current.animalDrawConfirmed?.[active.playerId]) {
        state.refreshPracticed = true;
        state.active = null;
        this.begin(state, room, judgeToken);
      } else if (receipt) {
        if (active.step !== 'ready') this.set(state, room, { kind: 'refresh', step: 'ready', playerId: active.playerId,
          roleId: receipt.toRoleId, payload: { roleId: receipt.toRoleId, previousRoleId: receipt.fromRoleId,
            balance: 2 - receipts.length, remaining: 5 - receipts.length, simulated: true,
            revealUntil: Date.parse(receipt.createdAt) + ANIMAL_REFRESH_REVEAL_MS }, actionType: 'confirm_draw_animal', detailed: true });
        state.active.waiting = this.controller.engine.animalRefreshNow() < state.active.payload.revealUntil;
      } else active.waiting = true;
    } else if (active.kind === 'settlement' && active.step === 'adjustment') {
      if (Number(room.current.adjustments[active.playerId]) === -3 && room.current.notes[active.playerId]?.trim()) {
        this.set(state, room, { kind: 'settlement', step: 'adjustment-review', playerId: active.playerId, detailed: true });
      }
    } else if (active.kind === 'receipt') {
      const request = room.current.skills.find(item => item.id === active.requestId);
      if (!request || (request.collaboration?.acknowledgedPlayerIds ?? []).includes(active.playerId)) {
        this.receiptTaught.add(room.id);
        this.set(state, room, { kind: 'review', playerId: active.sourcePlayerId, sourcePlayerId: active.sourcePlayerId, requestId: active.requestId,
          payload: copy(request?.payload), actionType: 'request_skill' });
        state.active.waiting = !this.reviewReady(room, request);
      }
    } else if (active.kind === 'elimination' && room.current.rankings.includes(active.playerId)) {
      state.eliminationDone = true;
      state.active = null;
    } else if (active.kind === 'god' && room.current.god?.borrowedRoleId && active.roleId !== room.current.god.borrowedRoleId) {
      this.set(state, room, { kind: 'god', payload: { roleId: room.current.god.borrowedRoleId }, actionType: 'choose_god_role' });
    } else if (active.kind === 'review') {
      const request = room.current.skills.find(item => item.id === active.requestId);
      if (this.mode === 'judge' && room.roundNumber === 1 && room.phase === 'pregame'
          && active.step === 'intro' && active.roleId === 15) {
        return this.guide(state);
      }
      if (this.mode === 'player' && room.roundNumber === 1 && room.phase === 'playing' && active.number === 2
          && request?.status === 'approved' && roleForSkill(room, request) === 9 && request.collaboration
          && !this.orientationTaught.has(`${room.id}:rabbit-receipts`)) {
        this.set(state, room, { kind: 'orientation', step: 'rabbit-receipts', playerId: active.playerId,
          requestId: request.id, payload: copy(request.payload), detailed: true });
        return this.guide(state);
      }
      if (active.skillUseNumber === 2 && request?.status === 'approved' && roleForSkill(room, request) === 9) {
        this.scheduleRabbitReceipts(state, room, request);
      }
      if (this.mode === 'player' && room.roundNumber === 1 && room.phase === 'pregame' && !this.receiptTaught.has(room.id)
          && active.number === 8 && state.queue[state.cursor] === active.playerId && request?.playerId === active.playerId
          && request.actorType !== 'god' && request.status === 'approved' && roleForSkill(room, request) === 15 && request.collaboration) {
        // Only the visitor's own seat (number one in the opening) practises the
        // receipt. If they already confirmed from the alert, skip the lesson so
        // the remaining simulated recipients confirm on ordinary ticks.
        const affected = new Set(runtimeSkillEffect(room, request).targetIds);
        const recipient = numbered(room.players).filter(player => player.id !== request.playerId)[0];
        const unconfirmed = recipient && request.collaboration.playerIds.includes(recipient.id) && affected.has(recipient.id)
          && !request.collaboration.acknowledgedPlayerIds?.includes(recipient.id) && this.controller.botToken(room, recipient.id);
        if (!unconfirmed) this.receiptTaught.add(room.id);
        else {
          this.set(state, room, { kind: 'receipt', step: 'operate', sourcePlayerId: request.playerId,
            playerId: recipient.id, roleId: 15, requestId: request.id, payload: { requestId: request.id },
            actionType: 'acknowledge_skill_collaboration', detailed: true });
          return this.guide(state);
        }
      }
      const ready = this.reviewReady(room, request);
      active.waiting = !ready;
      if (ready && !active.explainAutomatic) this.progress(state, room);
    } else if (active.kind === 'draft') {
      const playerId = active.playerId, selected = room.current.picks[playerId];
      const bans = room.current.bans[playerId] ?? [];
      if (active.manualPick) {
        const correctSelection = selected && (!active.targetRoleId || roleOf(selected) === active.targetRoleId);
        const receipt = room.current.pickReady?.[playerId];
        const ready = correctSelection && receipt?.roundNumber === room.roundNumber && receipt.roleId === selected;
        if (ready) {
          if (active.selectionPractice === 'shared-first') {
            state.sharedFirstRoleId = roleOf(selected);
            state.sharedFirstPlayerId = playerId;
          } else if (active.selectionPractice === 'shared-priority') state.sharedPriorityDone = true;
          state.active = null;
          this.begin(state, room, judgeToken);
        } else {
          // A temporary card choice is not readiness. Keep the native prepare
          // action visible, and restore picking if the animal is cleared or
          // the priority exercise no longer points at its required animal.
          const step = correctSelection ? 'ready' : active.step === 'intro' ? 'intro' : 'operate';
          const actionType = step === 'ready' ? 'confirm_pick_animal' : 'pick';
          if (active.step !== step || active.actionType !== actionType) {
            this.set(state, room, { kind: 'draft', step, playerId, plan: active.plan, actionType,
              selectionPractice: active.selectionPractice, sourcePlayerId: active.sourcePlayerId, targetRoleId: active.targetRoleId });
          } else {
            active.payload = { roleId: selected || null };
            active.roleId = roleOf(selected) || null;
          }
        }
      } else if (active.actionType === 'pick' && selected || active.actionType === 'stage_draft' && room.current.banConfirmed[playerId]) {
        active.payload = { roleId: selected, ...(active.actionType === 'stage_draft' ? { roles: copy(bans), confirmed: true } : {}) };
        this.progress(state, room);
      } else if (active.manualDraft) {
        // Only real player choices and the native confirmation can lock this
        // tutorial turn; acknowledging the explanation never chooses for them.
        const ready = selected && bans.length === room.current.banOrder.indexOf(playerId) + 1;
        if (active.step === 'intro' && ready) {
          this.set(state, room, { kind: 'draft', step: 'operate', playerId, plan: active.plan });
        }
        state.active.payload = { roleId: selected || null, roles: copy(bans) };
        state.active.roleId = selected || null;
      } else if (active.actionType === 'stage_draft' && (selected || bans.length)) {
        // Practising with the real left/right-click controls takes precedence
        // over the initial random preview. Complete only its missing choices.
        const unavailable = new Set([...Object.entries(room.current.picks).filter(([id]) => id !== playerId).map(([, role]) => roleOf(role)),
          ...Object.entries(room.current.bans).filter(([id]) => id !== playerId).flatMap(([, roles]) => roles)]);
        const available = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(id => !unavailable.has(id));
        const previous = active.plan.payload;
        const roleId = selected || this.controller.randomRolePool(room, [previous.roleId, ...available])
          .find(id => available.includes(id) && !bans.includes(id));
        const count = room.current.banOrder.indexOf(playerId) + 1;
        const choices = [...new Set([...bans, ...previous.roles, ...available])].filter(id => id !== roleId && available.includes(id)).slice(0, count);
        active.plan = { ...active.plan, roleId, payload: { ...previous, roleId, roles: choices } };
        active.payload = this.publicPayload(active.plan);
        active.roleId = roleId;
      }
    } else if (active.kind === 'player' && active.step === 'operate' && !this.planValid(room, active.plan)) {
      const plan = this.controller.playerPlan(room, judgeToken, active.playerId);
      const pending = this.reviewFor(room, active.playerId);
      if (plan) this.set(state, room, { kind: 'player', step: 'operate', playerId: active.playerId, plan });
      else if (pending) this.set(state, room, { kind: 'review', playerId: active.playerId, requestId: pending.id, payload: copy(pending.payload), actionType: 'request_skill' });
      else this.progress(state, room);
      if (state.active.kind === 'review') state.active.waiting = !this.reviewReady(room, pending);
    }
    return this.guide(state);
  }

  next(roomId, judgeToken) {
    const previousKey = this.states.get(roomId)?.active?.key;
    const synchronized = this.sync(roomId, judgeToken);
    // A button belonging to an earlier phase or a just-resolved review cannot
    // advance the replacement explanation in the same request.
    if (previousKey && synchronized?.key !== previousKey) return { changed: false, guide: synchronized };
    let room = this.controller.room(roomId, judgeToken);
    const state = this.states.get(roomId), active = state?.active;
    if (!active) return { changed: false, guide: null };
    if (active.kind === 'refresh') {
      // Only the formal refresh/ready actions advance this lesson. Explanatory
      // next buttons and autoplay cannot spend a simulated coin for the visitor.
      return { changed: false, guide: this.guide(state), waiting: true };
    }
    if (active.kind === 'orientation') {
      if (this.mode === 'judge' && active.step === 'pregame-progress') {
        this.set(state, room, { kind: 'orientation', step: 'pregame-players', detailed: true });
        return { changed: false, guide: this.guide(state) };
      }
      if (this.mode === 'judge' && active.step === 'pregame-players') {
        state.pregameIntroduced = true;
        const playerId = state.queue[0], plan = this.controller.playerPlan(room, judgeToken, playerId);
        const result = plan ? this.controller.applyPlan(roomId, judgeToken, plan) : { changed: false };
        room = this.controller.room(roomId, judgeToken);
        const request = room.current.skills.find(item => item.id === result.requestId);
        this.set(state, room, { kind: 'review', step: 'automatic', playerId,
          requestId: request?.id, payload: copy(request?.payload), actionType: 'request_skill',
          explainAutomatic: true, detailed: true });
        return { ...result, guide: this.guide(state) };
      }
      if (['player', 'judge'].includes(this.mode) && active.step === 'start') {
        this.orientationTaught.add(`${room.id}:${this.mode}:start`);
        if (this.mode === 'judge' && room.players.length === 8) {
          state.active = null;
          this.begin(state, room, judgeToken);
          return { changed: false, guide: this.guide(state) };
        }
        this.set(state, room, { kind: 'orientation', step: this.mode === 'player' ? 'seats' : 'fill',
          actionType: this.mode === 'player' ? 'join' : 'demo_fill', detailed: true });
        state.active.waiting = true;
        return { changed: false, guide: this.guide(state) };
      }
      if (['player', 'judge'].includes(this.mode) && ['seats', 'fill'].includes(active.step)) return { changed: false, guide: this.guide(state), waiting: true };
      if (this.mode === 'judge' && active.step === 'identities') {
        this.set(state, room, { kind: 'orientation', step: 'identities-confirm', actionType: 'advance', detailed: true });
        state.active.waiting = true;
        return { changed: false, guide: this.guide(state) };
      }
      if (this.mode === 'player' && active.step === 'draw') {
        state.drawAcknowledged = true;
        state.active = null;
        this.begin(state, room, judgeToken);
        return { changed: false, guide: this.guide(state) };
      }
      if (active.step === 'playing-start') {
        this.orientationTaught.add(`${room.id}:playing-start`);
        state.active = null;
        this.begin(state, room, judgeToken);
        return { changed: false, guide: this.guide(state) };
      }
      if (active.step === 'rabbit-receipts') {
        this.orientationTaught.add(`${room.id}:rabbit-receipts`);
        const request = room.current.skills.find(item => item.id === active.requestId);
        this.scheduleRabbitReceipts(state, room, request);
        this.set(state, room, { kind: 'review', playerId: active.playerId, requestId: active.requestId,
          payload: copy(request?.payload), actionType: 'request_skill' });
        state.active.waiting = !this.reviewReady(room, request);
        return { changed: false, guide: this.sync(roomId, judgeToken) };
      }
      if (active.step === 'round-three') {
        this.orientationTaught.add(`${room.id}:round-three`);
        state.active = null;
        this.begin(state, room, judgeToken);
        return { changed: false, guide: this.guide(state) };
      }
      if (active.step === 'crowd-ready') {
        this.orientationTaught.add(`${room.id}:crowd-ready`);
        state.active = null;
        this.begin(state, room, judgeToken);
        return { changed: false, guide: this.guide(state) };
      }
      const plan = this.controller.stagePlan(room, judgeToken);
      if (!plan || plan.payload.type !== active.actionType) return { changed: false, guide: this.guide(state) };
      const result = this.controller.applyPlan(roomId, judgeToken, plan);
      return { ...result, guide: this.sync(roomId, judgeToken) };
    }
    if (active.kind === 'receipt') {
      const result = this.controller.applyPlan(roomId, judgeToken, {
        token: this.controller.botToken(room, active.playerId), playerId: active.playerId,
        payload: { type: 'acknowledge_skill_collaboration', requestId: active.requestId },
      });
      return { ...result, guide: this.sync(roomId, judgeToken) };
    }
    if (active.kind === 'elimination') {
      const result = this.controller.applyPlan(roomId, judgeToken, active.plan);
      state.eliminationDone = true;
      state.active = null;
      return { ...result, guide: null };
    }
    if (active.kind === 'settlement') {
      if (active.step === 'overview') {
        this.set(state, room, { kind: 'settlement', step: 'skill-details', playerId: active.playerId, detailed: true });
        return { changed: false, guide: this.guide(state) };
      }
      if (active.step === 'adjustment-review') {
        state.active = null;
        state.done = true;
        return { changed: false, guide: null };
      }
      if (['details', 'skill-details'].includes(active.step)) {
        if (this.mode !== 'judge') {
          state.active = null;
          state.done = true;
        } else {
          this.set(state, room, { kind: 'settlement', step: 'adjustment', playerId: active.playerId, actionType: 'adjust', detailed: true });
          state.active.waiting = true;
        }
      }
      return { changed: false, guide: this.guide(state) };
    }
    if (active.kind === 'review') {
      if (this.mode === 'judge' && room.roundNumber === 1 && room.phase === 'pregame' && active.step === 'intro') {
        // The notice went out on declaration; the simulated recipients now
        // confirm receipt one by one, as the field does in a real room.
        const request = room.current.skills.find(item => item.id === active.requestId);
        this.set(state, room, { kind: 'review', step: 'receipts', playerId: active.playerId,
          requestId: active.requestId, payload: copy(active.payload), actionType: active.actionType, detailed: true });
        state.active.waiting = !this.reviewReady(room, request);
        return { changed: false, guide: this.sync(roomId, judgeToken) };
      }
      if (this.mode === 'judge' && room.roundNumber === 1 && room.phase === 'pregame' && active.step === 'automatic') {
        state.active = null;
        state.cursor++;
        this.begin(state, room, judgeToken);
        return { changed: false, guide: this.guide(state) };
      }
      if (active.waiting) return { changed: false, guide: this.guide(state), waiting: true };
      this.progress(state, room);
      return { changed: false, guide: this.guide(state) };
    }
    if (active.kind === 'progress') {
      if (room.phase === 'draw' && this.mode === 'player') {
        const plan = this.controller.stagePlan(room, judgeToken);
        if (!plan || plan.payload.type !== 'advance') return { changed: false, guide: this.guide(state) };
        const result = this.controller.applyPlan(roomId, judgeToken, plan);
        return { ...result, guide: this.sync(roomId, judgeToken) };
      }
      if (active.playerId && !['ban', 'pick'].includes(room.phase) && this.controller.playerPlan(room, judgeToken, active.playerId)) {
        this.set(state, room, { kind: 'player', playerId: active.playerId, plan: this.controller.playerPlan(room, judgeToken, active.playerId) });
      } else {
        state.active = null;
        if (room.phase === 'draw') {
          this.set(state, room, { kind: 'orientation', step: 'identities', actionType: this.mode === 'judge' ? null : 'advance', detailed: true });
        }
        else { state.cursor++; this.begin(state, room, judgeToken); }
      }
      return { changed: false, guide: this.guide(state) };
    }
    if (active.kind === 'god') {
      if (this.mode === 'judge' && room.roundNumber === 1 && room.phase === 'draw' && active.step === 'intro') {
        this.set(state, room, { kind: 'god', step: 'operate', plan: active.plan,
          payload: copy(active.payload), actionType: 'choose_god_role', detailed: true });
        state.active.waiting = true;
        return { changed: false, guide: this.guide(state) };
      }
      if (active.waiting) return { changed: false, guide: this.guide(state), waiting: true };
      const plan = room.current.god?.borrowedRoleId ? null : active.plan;
      const result = plan?.payload.type === 'choose_god_role' ? this.controller.applyPlan(roomId, judgeToken, plan) : { changed: false };
      room = this.controller.room(roomId, judgeToken);
      active.roleId = room.current.god.borrowedRoleId;
      active.payload = { roleId: active.roleId };
      this.progress(state, room);
      return { ...result, guide: this.guide(state) };
    }
    if (active.kind === 'draft') {
      if (active.manualDraft || active.manualPick) {
        if (active.step === 'intro') this.set(state, room, { kind: 'draft', step: 'operate', playerId: active.playerId, plan: active.plan,
          selectionPractice: active.selectionPractice, sourcePlayerId: active.sourcePlayerId, targetRoleId: active.targetRoleId });
        return { changed: false, guide: this.sync(roomId, judgeToken), waiting: true };
      }
      const result = this.controller.applyPlan(roomId, judgeToken, active.plan);
      room = this.controller.room(roomId, judgeToken);
      // The third sequential confirmation opens the shared selection phase.
      if (this.scope(room) !== state.scope) return { ...result, guide: this.sync(roomId, judgeToken) };
      this.progress(state, room);
      return { ...result, guide: this.guide(state) };
    }
    if (active.kind === 'player' && active.step === 'intro') {
      const plan = this.controller.playerPlan(room, judgeToken, active.playerId);
      const pending = this.reviewFor(room, active.playerId);
      if (pending && !PASSIVES.has(active.roleId)) {
        this.set(state, room, { kind: 'review', playerId: active.playerId, requestId: pending.id, payload: copy(pending.payload), actionType: 'request_skill' });
        state.active.waiting = !this.reviewReady(room, pending);
      } else if (plan) this.set(state, room, { kind: 'player', step: 'operate', playerId: active.playerId, plan });
      else this.progress(state, room);
      return { changed: false, guide: this.guide(state) };
    }
    if (active.kind === 'player' && active.step === 'operate') {
      const result = this.controller.applyPlan(roomId, judgeToken, active.plan);
      room = this.controller.room(roomId, judgeToken);
      const request = room.current.skills.find(item => item.id === result.requestId);
      this.set(state, room, { kind: 'review', playerId: active.playerId, requestId: result.requestId,
        payload: copy(request?.payload ?? active.payload), actionType: active.actionType,
        step: this.mode === 'judge' && room.roundNumber === 1 && room.phase === 'pregame' && request && roleForSkill(room, request) === 13 ? 'viper-live' : 'intro',
        explainAutomatic: automaticWithoutNotice(request) });
      return { ...result, guide: this.sync(roomId, judgeToken) };
    }
    return { changed: false, guide: this.guide(state) };
  }

  // A tutorial visitor uses the ordinary player form. Attach that real request
  // to the guide without submitting the preselected bot payload a second time.
  playerSubmitted(roomId, judgeToken, requestId) {
    const room = this.controller.room(roomId, judgeToken), state = this.state(room, judgeToken);
    const request = room.current.skills.find(item => item.id === requestId);
    if (!request || state.active?.playerId !== request.playerId) return;
    this.set(state, room, { kind: 'review', playerId: request.playerId, requestId,
      payload: copy(request.payload), actionType: 'request_skill', explainAutomatic: automaticWithoutNotice(request) });
    state.active.waiting = !this.reviewReady(room, request);
  }

  /** One ordinary recipient acknowledgement; this does not substitute for approval. */
  tick(roomId, judgeToken) {
    const guide = this.sync(roomId, judgeToken);
    const room = this.controller.room(roomId, judgeToken);
    const request = guide?.kind === 'review' ? room.current.skills.find(item => item.id === guide.requestId) : null;
    const state = this.states.get(roomId), schedule = state?.receiptSchedule;
    if (schedule && request?.id === schedule.requestId) {
      let changed = false;
      while (schedule.entries.length && schedule.entries[0].dueAt <= this.now()) {
        const { playerId } = schedule.entries.shift();
        if ((request.collaboration?.acknowledgedPlayerIds ?? []).includes(playerId)) continue;
        const result = this.controller.applyPlan(roomId, judgeToken, {
          token: this.controller.botToken(room, playerId), playerId,
          payload: { type: 'acknowledge_skill_collaboration', requestId: request.id },
        });
        changed ||= result.changed;
      }
      const more = schedule.entries.length > 0;
      const nextInMs = more ? Math.max(0, schedule.entries[0].dueAt - this.now()) : 650;
      if (!more) state.receiptSchedule = null;
      return { changed, more, nextInMs, guide: this.sync(roomId, judgeToken) };
    }
    // Receipts start once the referee lesson has introduced the notice.
    const introducing = this.mode === 'judge' && room.roundNumber === 1 && room.phase === 'pregame' && guide.step === 'intro'
      && request?.automaticReason === 'entry_execution';
    const plan = request?.status === 'approved' && !introducing ? this.controller.acknowledgementPlan(room, request.id) : null;
    if (!plan) return { changed: false, more: false, guide };
    const result = this.controller.applyPlan(roomId, judgeToken, plan);
    const current = this.controller.room(roomId, judgeToken);
    return { ...result, more: !!this.controller.acknowledgementPlan(current, request.id), guide: this.sync(roomId, judgeToken) };
  }

  nextReceiptDelay(roomId) {
    const entry = this.states.get(roomId)?.receiptSchedule?.entries[0];
    return entry ? Math.max(0, entry.dueAt - this.now()) : null;
  }

  forget(roomId) {
    this.states.delete(roomId);
    this.receiptTaught.delete(roomId);
    for (const step of ['start', 'round-three', 'playing-start', 'rabbit-receipts', 'crowd-ready']) this.orientationTaught.delete(`${roomId}:${step}`);
  }
}
