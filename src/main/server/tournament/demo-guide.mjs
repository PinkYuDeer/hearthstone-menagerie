import { decisionRecords } from '#server/engine/rules/shared/decision-records.mjs';
import { declarationUses, declarationReview, declarationReviews } from '#server/engine/rules/shared/declaration-records.mjs';
import { productionAnimalKeys, productionRuleSet } from '#server/engine/rules/index.mjs';
import { validateDeclaration } from '#server/engine/rules/kernel/declarations.mjs';
import { ANIMAL_REFRESH_REVEAL_MS } from '#server/engine/room/commands/room-roster.mjs';
import { PASSIVE_ROLES, definitionFor, effectiveRole, stageFor, lessonFor, openingGodRole }
  from '#server/tournament/demo-rules.mjs';

const PHASES = new Set(['lobby', 'draw', 'ban', 'pick', 'pregame', 'playing', 'postgame', 'settlement']);
const PASSIVES = PASSIVE_ROLES;
const numbered = players => [...players].sort((a, b) => (a.number ?? a.seat ?? 9) - (b.number ?? b.seat ?? 9));
const roleOf = pick => pick;
const copy = value => value == null ? null : structuredClone(value);
const declarationFor = (room, review) => declarationUses(room).find(use => use.id === review?.id) ?? null;
const referenceFor = (room, review) => declarationFor(room, review) ?? review?.abilityRef ?? null;
const runtimeFor = (room, request) => room.current.ruleProjection?.executionStates?.[request?.id] ?? null;
const collaborationFor = (room, request) => runtimeFor(room, request)?.collaboration ?? null;
/** A declaration is offered in a phase only when its animal allows that stage. */
function declarationStageAllowed(room, request) {
  const definition = definitionFor(effectiveRole(room, request));
  const stage = stageFor(room);
  return !!stage && Array.isArray(definition?.declare?.stages) && definition.declare.stages.includes(stage);
}
// A score-only skill is explained and acknowledged; an accepted notice instead
// continues once its recipients have confirmed receipt.
const automaticWithoutNotice = (room, request) => request?.status === 'approved' && !collaborationFor(room, request);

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
    return this.mode === 'player' && room.meta?.gameNumber === 2 && room.meta?.phase === 'ban'
      && playerId && !room.current.records.draft.banConfirmations[playerId] ? playerId : null;
  }

  scope(room) {
    const seats = this.mode === 'player' ? room.roster.players.length === 8 ? 'full'
      : this.controller.botToken(room, this.controller.openingPlayerId) ? 'seating' : 'empty'
      : this.mode === 'judge' ? room.roster.players.length === 8 ? 'full' : 'seating' : room.roster.players.length;
    return `${this.mode ?? ''}:${room.meta?.gameNumber}:${room.meta?.phase}:${room.meta?.phase === 'draw' ? room.current.records.draft.drawStartedAt ?? '' : room.meta?.phase === 'lobby' ? seats : ''}`;
  }

  state(room, judgeToken) {
    const scope = this.scope(room);
    let state = this.states.get(room.id);
    if (state?.scope === scope) return state;
    const queue = numbered(room.roster.players).filter(player => this.controller.botToken(room, player.id));
    state = { scope, roundNumber: room.meta?.gameNumber, phase: room.meta?.phase, queue: ['pregame', 'settlement'].includes(room.meta?.phase) ? queue.map(player => player.id)
      : queue.filter(player => this.controller.playerPlan(room, judgeToken, player.id) || this.reviewFor(room, player.id)).map(player => player.id),
    cursor: 0, serial: 0, active: null, done: !PHASES.has(room.meta?.phase) || room.meta?.phase === 'settlement'
      && (!this.teachSettlement || room.meta?.gameNumber !== 1 && !(this.mode === 'player' && room.meta?.gameNumber === 2)) };
    if (this.mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame') {
      state.queue = [...queue.filter(player => player.number === 1 || player.number === 8),
        ...queue.filter(player => player.number !== 1 && player.number !== 8)].map(player => player.id);
    }
    this.states.set(room.id, state);
    return state;
  }

  pendingFor(room, playerId) {
    const declaration = declarationUses(room).find(request => request.actorType !== 'god' && request.playerId === playerId
      && declarationReview(room, request)?.status === 'pending' && (() => {
        try { declarationStageAllowed(room, request); return true; } catch { return false; }
      })());
    return declaration ? declarationReview(room, declaration) : null;
  }

  reviewFor(room, playerId) {
    return this.pendingFor(room, playerId) ?? (room.meta?.phase === 'playing' ? declarationReviews(room).find(request =>
      referenceFor(room, request)?.actorType !== 'god'
      && referenceFor(room, request)?.playerId === playerId && request.status === 'approved'
      && collaborationFor(room, request)?.mode === 'two_step'
      && !collaborationFor(room, request).completedAt
      && !['immune', 'ineffective'].includes(runtimeFor(room, request)?.executionStatus)) : null)
      ?? (room.meta?.phase === 'pregame' ? this.entryNoticeFor(room, playerId) : null) ?? null;
  }

  // Notification abilities take effect without the referee and notify the
  // field at once; the tutorial still stops at the owner to show the notice
  // and its receipts.
  entryNoticeFor(room, playerId) {
    return declarationReviews(room).find(request => referenceFor(room, request)?.actorType !== 'god'
      && referenceFor(room, request)?.playerId === playerId
      && request.status === 'approved' && request.reviewAuthority === 'system' && !!collaborationFor(room, request)
      && !collaborationFor(room, request).completedAt) ?? null;
  }

  publicPayload(plan) {
    if (!plan) return null;
    if (plan.payload.payload) return copy(plan.payload.payload);
    const { type, ...payload } = plan.payload;
    return copy(payload);
  }

  lesson(room, guide, review = null, purpose = 'guide', payload = null) {
    const request = declarationFor(room, review);
    const playerId = guide?.playerId ?? referenceFor(room, review)?.playerId ?? null;
    const player = room.roster.players.find(item => item.id === playerId);
    const animalKey = request || review?.abilityRef ? effectiveRole(room, request, review) : guide?.animalKey ?? room.current.records.draft.picks[playerId];
    if (!animalKey) return {};
    const state = this.states.get(room.id);
    return lessonFor(animalKey, { purpose, room, guide, request, review, mode: this.mode, payload,
      source: { playerId, number: player?.number ?? guide?.number ?? null,
        atQueueCursor: state?.queue[state.cursor] === playerId, receiptTaught: this.receiptTaught.has(room.id) },
      helpers: { numbered, botToken: id => this.controller.botToken(room, id) } }) ?? {};
  }

  set(state, room, { kind, step = 'intro', playerId = null, sourcePlayerId = null, animalKey = null, requestId = null, plan = null, payload = null, actionType = null, explainAutomatic = false, detailed = null, selectionPractice = null, targetAnimalKey = null }) {
    const player = room.roster.players.find(item => item.id === playerId);
    const number = player?.number ?? null;
    state.serial++;
    state.active = {
      key: `${room.id}:${state.scope}:${playerId ?? 'god'}:${kind}:${step}:${state.serial}`,
      kind, step, playerId, sourcePlayerId, number, animalKey: animalKey ?? ((player ? roleOf(room.current.records.draft.picks[player.id]) : null) || payload?.animalKey || plan?.payload.animalKey || room.current.records.draft.godAnimalKey || null),
      requestId, detailed: detailed ?? (room.meta?.gameNumber === 1 && (kind === 'god' || number != null && number <= 4)),
      payload: payload ?? this.publicPayload(plan), actionType: actionType ?? plan?.payload.type ?? null,
      waiting: false, plan, explainAutomatic,
    };
    if (this.mode === 'player' && kind === 'draft') {
      state.active.selectionRank = 8 - room.current.pickOrder.indexOf(playerId);
      if (selectionPractice) state.active.selectionPractice = selectionPractice;
      if (targetAnimalKey) state.active.targetAnimalKey = targetAnimalKey;
      state.active.manualDraft = state.active.actionType === 'stage_draft'
        && playerId === this.manualDraftPlayer(room);
      state.active.manualPick = ['pick', 'confirm_pick_animal'].includes(state.active.actionType) && !!selectionPractice;
      if (state.active.manualDraft || state.active.manualPick) {
        state.active.waiting = ['operate', 'ready'].includes(step);
        state.active.animalKey = roleOf(room.current.records.draft.picks[playerId]) || null;
        state.active.payload = { animalKey: room.current.records.draft.picks[playerId] || null,
          ...(state.active.manualDraft ? { roles: copy(room.current.records.draft.bans[playerId] ?? []) } : {}) };
      } else state.active.observingDraft = true;
    }
    const request = declarationReviews(room).find(item => item.id === requestId);
    const lesson = this.lesson(room, state.active, request);
    if (lesson.useNumber != null) state.active.skillUseNumber = lesson.useNumber;
    if (lesson.previousEffectiveRound != null) state.active.previousEffectiveRound = lesson.previousEffectiveRound;
    return state.active;
  }

  scheduleReceipts(state, room, request) {
    if (!collaborationFor(room, request)) return;
    state.scheduledReceipts ??= new Set();
    if (state.scheduledReceipts.has(request.id)) return;
    state.scheduledReceipts.add(request.id);
    const acknowledged = collaborationFor(room, request).acknowledgedPlayerIds ?? [], startedAt = this.now();
    state.receiptSchedule = { requestId: request.id, entries: (collaborationFor(room, request).playerIds ?? [])
      .filter(id => id !== referenceFor(room, request)?.playerId && !acknowledged.includes(id) && this.controller.botToken(room, id))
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
    const room = this.controller.engine.roomState(roomId);
    return room && state?.scope === this.scope(room) ? this.guide(state) : null;
  }

  planValid(room, plan) {
    if (!plan?.payload?.payload || !plan.playerId) return false;
    try {
      validateDeclaration(productionRuleSet(), room, { playerId: plan.playerId, animalKey: roleOf(room.current.records.draft.picks[plan.playerId]),
        kind: plan.payload.kind, payload: plan.payload.payload });
      return !this.controller.frozen(room, plan.playerId);
    } catch { return false; }
  }

  reviewReady(room, request) {
    if (!request || request.status === 'rejected') return true;
    if (request.status !== 'approved') return false;
    const collaboration = collaborationFor(room, request);
    if (!collaboration || collaboration.completedAt
      || ['immune', 'ineffective'].includes(runtimeFor(room, request)?.executionStatus)) return true;
    if (['two_step', 'acknowledgement'].includes(collaboration.mode)
        && (collaboration.playerIds ?? []).some(id => !(collaboration.acknowledgedPlayerIds ?? []).includes(id))) return false;
    // Directed declarations need recipients to know the rule before play;
    // the referee confirms their actual execution later. Field-wide notices
    // are already completed by the engine when their last receipt arrives.
    if (room.meta?.phase === 'pregame' && collaboration.mode === 'two_step') return true;
    // A mechanical restriction whose range only closes later (e.g. goshawk dark gifts until the game
    // end) cannot be confirmed yet: nothing waits on the referee now, so the lesson moves on and the
    // execution is confirmed once its range closes.
    if (runtimeFor(room, request)?.executionStatus === 'pending_evidence') return true;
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
    if (room.meta?.phase === 'lobby') {
      const started = this.orientationTaught.has(`${room.id}:${this.mode}:start`);
      if (this.mode === 'judge' && (!started || room.roster.players.length !== 8)) {
        this.set(state, room, { kind: 'orientation', step: started ? 'fill' : 'start',
          actionType: started ? 'demo_fill' : null, detailed: true });
        state.active.waiting = started;
        return;
      }
      if (this.mode === 'player' && room.roster.players.length !== 8) {
        const seated = this.controller.botToken(room, this.controller.openingPlayerId);
        this.set(state, room, { kind: 'orientation', step: started ? seated ? 'fill' : 'seats' : 'start',
          actionType: started ? seated ? 'demo_fill' : 'join' : null, detailed: true });
        state.active.waiting = started;
        return;
      }
      if (room.roster.players.length !== 8) { state.done = true; return; }
      this.set(state, room, { kind: 'orientation', step: 'room-setup', actionType: 'draw', detailed: true });
      state.active.waiting = this.mode === 'judge';
      return;
    }
    if (room.meta?.phase === 'settlement') {
      const results = room.current.skillResults ?? [];
      const playerId = results.find(result => result.trace?.some(item => Number(item.delta ?? item.score ?? 0) !== 0))?.playerId ?? state.queue[0];
      this.set(state, room, { kind: 'settlement', step: this.mode === 'player' && room.meta?.gameNumber === 2 ? 'overview' : 'details',
        playerId, detailed: true });
      return;
    }
    if (['ban', 'pick'].includes(room.meta?.phase)) {
      if (this.mode === 'judge' && room.meta?.gameNumber === 2 && room.meta?.phase === 'pick'
          && !this.orientationTaught.has(`${room.id}:crowd-ready`)) {
        this.set(state, room, { kind: 'orientation', step: 'crowd-ready', detailed: true });
        return;
      }
      if (room.meta?.gameNumber === 3 && !this.orientationTaught.has(`${room.id}:round-three`)) {
        this.set(state, room, { kind: 'orientation', step: 'round-three', detailed: true });
        return;
      }
      let selectionPractice = null, preferredPlayerId = null;
      if (this.mode === 'player' && room.meta?.phase === 'pick') {
        if (room.meta?.gameNumber === 2 && !state.sharedFirstAnimalKey) {
          selectionPractice = 'shared-first';
          preferredPlayerId = room.current.pickOrder.at(-1);
        } else if (room.meta?.gameNumber === 2 && !state.sharedPriorityDone) {
          selectionPractice = 'shared-priority';
          preferredPlayerId = room.current.pickOrder[3];
        }
      }
      const practicedAnimalKey = preferredPlayerId && room.current.records.draft.picks[preferredPlayerId];
      let plan = selectionPractice && practicedAnimalKey ? {
        token: this.controller.botToken(room, preferredPlayerId), playerId: preferredPlayerId, animalKey: practicedAnimalKey,
        payload: { type: 'pick', animalKey: practicedAnimalKey },
      } : this.controller.draftPlan(room, judgeToken, { firstChoice: room.meta?.gameNumber === 2 && room.meta?.phase === 'ban', preferredPlayerId });
      if (!plan) { state.done = true; return; }
      if (selectionPractice === 'shared-priority') plan = { ...plan, animalKey: state.sharedFirstAnimalKey,
        payload: { ...plan.payload, animalKey: state.sharedFirstAnimalKey } };
      const manualDraft = plan.payload.type === 'stage_draft' && plan.playerId === this.manualDraftPlayer(room);
      this.set(state, room, { kind: plan.payload.type === 'choose_god_role' ? 'god' : 'draft',
        step: manualDraft || selectionPractice ? 'intro' : 'operate', playerId: plan.playerId, plan,
        selectionPractice, sourcePlayerId: selectionPractice === 'shared-priority' ? state.sharedFirstPlayerId : null,
        targetAnimalKey: selectionPractice === 'shared-priority' ? state.sharedFirstAnimalKey : null });
      return;
    }
    if (room.meta?.phase === 'draw') {
      if (this.mode === 'player' && !state.drawAcknowledged) {
        this.set(state, room, { kind: 'orientation', step: 'draw', detailed: true });
        return;
      }
      if (this.mode === 'player' && room.meta?.gameNumber === 1 && !state.refreshPracticed) {
        const playerId = room.roster.players.find(player => player.number === 1)?.id;
        const animalKey = room.current.records.draft.picks[playerId];
        this.set(state, room, { kind: 'refresh', step: 'refresh', playerId, animalKey,
          payload: { animalKey, balance: 2, remaining: 5, simulated: true }, actionType: 'refresh_animal', detailed: true });
        state.active.waiting = true;
        return;
      }
      let plan = room.current.records.draft.godAnimalKey ? null : this.controller.draftPlan(room, judgeToken);
      if (this.mode === 'judge' && room.meta?.gameNumber === 1 && plan) {
        // Opening metadata chooses a stable borrowing example distinct from the draw.
        const animalKey = openingGodRole(this.mode);
        if (animalKey) plan = { ...plan, animalKey, payload: { ...plan.payload, animalKey } };
      }
      this.set(state, room, { kind: 'god', plan, payload: room.current.records.draft.godAnimalKey ? { animalKey: room.current.records.draft.godAnimalKey } : null, actionType: 'choose_god_role' });
      return;
    }
    if (this.mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame') {
      if (!state.pregameIntroduced) {
        this.set(state, room, { kind: 'orientation', step: 'pregame-progress', detailed: true });
        return;
      }
      const playerId = state.queue[state.cursor], player = room.roster.players.find(item => item.id === playerId);
      if (player?.number === 8) {
        const notice = this.reviewFor(room, playerId);
        if (notice) {
          this.set(state, room, { kind: 'review', step: 'intro', playerId,
            requestId: notice.id, payload: copy(declarationFor(room, notice)?.payload), actionType: 'request_skill', explainAutomatic: true, detailed: true });
          return;
        }
      }
    }
    if (this.mode === 'player' && room.meta?.gameNumber === 1 && room.meta?.phase === 'playing'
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
    if (this.mode === 'player' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame') {
      // Finish the required declarations and referee receipts before teaching the
      // ready state. A withdrawn or revised declaration invalidates its key.
      const readyGate = state.active?.kind === 'orientation' && state.active.step === 'pregame-ready';
      if (readyGate && !this.pregameReady(room, judgeToken)) state.active = null;
      else if (!state.active && state.done && this.pregameReady(room, judgeToken)) {
        this.set(state, room, { kind: 'orientation', step: 'pregame-ready', actionType: 'start_game', detailed: true });
      }
    }
    if (!state.active && state.done && room.meta?.phase === 'playing' && room.meta?.gameNumber === 1 && !state.eliminationDone) {
      const plan = this.controller.plan(room, judgeToken);
      if (plan?.payload.type === 'record_elimination') {
        this.set(state, room, { kind: 'elimination', playerId: plan.playerId, plan, detailed: true });
      }
    }
    const active = state.active;
    if (!active) return null;
    if (active.kind === 'refresh') {
      const receipts = (room.current.records.draft.refreshes ?? []).filter(receipt => receipt.playerId === active.playerId);
      const receipt = receipts.at(-1);
      if (receipt && room.current.records.draft.drawConfirmations?.[active.playerId]) {
        state.refreshPracticed = true;
        state.active = null;
        this.begin(state, room, judgeToken);
      } else if (receipt) {
        if (active.step !== 'ready') this.set(state, room, { kind: 'refresh', step: 'ready', playerId: active.playerId,
          animalKey: receipt.toAnimalKey, payload: { animalKey: receipt.toAnimalKey, previousAnimalKey: receipt.fromAnimalKey,
            balance: 2 - receipts.length, remaining: 5 - receipts.length, simulated: true,
            revealUntil: Date.parse(receipt.createdAt) + ANIMAL_REFRESH_REVEAL_MS }, actionType: 'confirm_draw_animal', detailed: true });
        state.active.waiting = this.controller.engine.animalRefreshNow() < state.active.payload.revealUntil;
      } else active.waiting = true;
    } else if (active.kind === 'settlement' && active.step === 'adjustment') {
      if (Number(decisionRecords(room)?.scoreAdjustments?.[active.playerId]) === -3
        && decisionRecords(room)?.scoreNotes?.[active.playerId]?.trim()) {
        this.set(state, room, { kind: 'settlement', step: 'adjustment-review', playerId: active.playerId, detailed: true });
      }
    } else if (active.kind === 'receipt') {
      const request = declarationReviews(room).find(item => item.id === active.requestId);
      if (!request || (collaborationFor(room, request)?.acknowledgedPlayerIds ?? []).includes(active.playerId)) {
        this.receiptTaught.add(room.id);
        this.set(state, room, { kind: 'review', playerId: active.sourcePlayerId, sourcePlayerId: active.sourcePlayerId, requestId: active.requestId,
          payload: copy(declarationFor(room, request)?.payload), actionType: 'request_skill' });
        state.active.waiting = !this.reviewReady(room, request);
      }
    } else if (active.kind === 'elimination' && room.current.rankings.includes(active.playerId)) {
      state.eliminationDone = true;
      state.active = null;
    } else if (active.kind === 'god' && room.current.records.draft.godAnimalKey && active.animalKey !== room.current.records.draft.godAnimalKey) {
      this.set(state, room, { kind: 'god', payload: { animalKey: room.current.records.draft.godAnimalKey }, actionType: 'choose_god_role' });
    } else if (active.kind === 'review') {
      const request = declarationReviews(room).find(item => item.id === active.requestId);
      const lesson = this.lesson(room, active, request);
      if (lesson.holdReviewIntro) return this.guide(state);
      const orientation = lesson.receiptOrientation;
      if (orientation && !this.orientationTaught.has(`${room.id}:${orientation.taughtKey}`)) {
        state.receiptOrientation = orientation;
        this.set(state, room, { kind: 'orientation', step: orientation.step, playerId: active.playerId,
          requestId: request.id, payload: copy(declarationFor(room, request)?.payload), detailed: true });
        return this.guide(state);
      }
      if (lesson.scheduleReceipts) this.scheduleReceipts(state, room, request);
      if (lesson.recipientId) {
        this.set(state, room, { kind: 'receipt', step: 'operate', sourcePlayerId: referenceFor(room, request)?.playerId,
          playerId: lesson.recipientId, animalKey: effectiveRole(room, declarationFor(room, request), request), requestId: request.id,
          payload: { requestId: request.id }, actionType: 'acknowledge_skill_collaboration', detailed: true });
        return this.guide(state);
      }
      const ready = this.reviewReady(room, request);
      active.waiting = !ready;
      if (ready && !active.explainAutomatic) this.progress(state, room);
    } else if (active.kind === 'draft') {
      const playerId = active.playerId, selected = room.current.records.draft.picks[playerId];
      const bans = room.current.records.draft.bans[playerId] ?? [];
      if (active.manualPick) {
        const correctSelection = selected && (!active.targetAnimalKey || roleOf(selected) === active.targetAnimalKey);
        const receipt = room.current.records.draft.pickConfirmations?.[playerId];
        const ready = correctSelection && receipt?.roundNumber === room.meta?.gameNumber && receipt.animalKey === selected;
        if (ready) {
          if (active.selectionPractice === 'shared-first') {
            state.sharedFirstAnimalKey = roleOf(selected);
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
              selectionPractice: active.selectionPractice, sourcePlayerId: active.sourcePlayerId, targetAnimalKey: active.targetAnimalKey });
          } else {
            active.payload = { animalKey: selected || null };
            active.animalKey = roleOf(selected) || null;
          }
        }
      } else if (active.actionType === 'pick' && selected || active.actionType === 'stage_draft' && room.current.records.draft.banConfirmations[playerId]) {
        active.payload = { animalKey: selected, ...(active.actionType === 'stage_draft' ? { roles: copy(bans), confirmed: true } : {}) };
        this.progress(state, room);
      } else if (active.manualDraft) {
        // Only real player choices and the native confirmation can lock this
        // tutorial turn; acknowledging the explanation never chooses for them.
        const ready = selected && bans.length === room.current.banOrder.indexOf(playerId) + 1;
        if (active.step === 'intro' && ready) {
          this.set(state, room, { kind: 'draft', step: 'operate', playerId, plan: active.plan });
        }
        state.active.payload = { animalKey: selected || null, roles: copy(bans) };
        state.active.animalKey = selected || null;
      } else if (active.actionType === 'stage_draft' && (selected || bans.length)) {
        // Practising with the real left/right-click controls takes precedence
        // over the initial random preview. Complete only its missing choices.
        const unavailable = new Set([...Object.entries(room.current.records.draft.picks).filter(([id]) => id !== playerId).map(([, role]) => roleOf(role)),
          ...Object.entries(room.current.records.draft.bans).filter(([id]) => id !== playerId).flatMap(([, roles]) => roles)]);
        const available = productionAnimalKeys().filter(key => !unavailable.has(key));
        const previous = active.plan.payload;
        const animalKey = selected || this.controller.randomRolePool(room, [previous.animalKey, ...available])
          .find(id => available.includes(id) && !bans.includes(id));
        const count = room.current.banOrder.indexOf(playerId) + 1;
        const choices = [...new Set([...bans, ...previous.roles, ...available])].filter(id => id !== animalKey && available.includes(id)).slice(0, count);
        active.plan = { ...active.plan, animalKey, payload: { ...previous, animalKey, roles: choices } };
        active.payload = this.publicPayload(active.plan);
        active.animalKey = animalKey;
      }
    } else if (active.kind === 'player' && active.step === 'operate' && !this.planValid(room, active.plan)) {
      const plan = this.controller.playerPlan(room, judgeToken, active.playerId);
      const pending = this.reviewFor(room, active.playerId);
      if (plan) this.set(state, room, { kind: 'player', step: 'operate', playerId: active.playerId, plan });
      else if (pending) this.set(state, room, { kind: 'review', playerId: active.playerId, requestId: pending.id, payload: copy(declarationFor(room, pending)?.payload), actionType: 'request_skill' });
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
        const request = declarationReviews(room).find(item => item.id === result.requestId);
        this.set(state, room, { kind: 'review', step: 'automatic', playerId,
          requestId: request?.id, payload: copy(declarationFor(room, request)?.payload), actionType: 'request_skill',
          explainAutomatic: true, detailed: true });
        return { ...result, guide: this.guide(state) };
      }
      if (['player', 'judge'].includes(this.mode) && active.step === 'start') {
        this.orientationTaught.add(`${room.id}:${this.mode}:start`);
        if (this.mode === 'judge' && room.roster.players.length === 8) {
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
      if (state.receiptOrientation && active.step === state.receiptOrientation.step) {
        this.orientationTaught.add(`${room.id}:${state.receiptOrientation.taughtKey}`);
        const request = declarationReviews(room).find(item => item.id === active.requestId);
        this.scheduleReceipts(state, room, request);
        this.set(state, room, { kind: 'review', playerId: active.playerId, requestId: active.requestId,
          payload: copy(declarationFor(room, request)?.payload), actionType: 'request_skill' });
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
      if (this.mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame' && active.step === 'intro') {
        // The notice went out on declaration; the simulated recipients now
        // confirm receipt one by one, as the field does in a real room.
        const request = declarationReviews(room).find(item => item.id === active.requestId);
        this.set(state, room, { kind: 'review', step: 'receipts', playerId: active.playerId,
          requestId: active.requestId, payload: copy(active.payload), actionType: active.actionType, detailed: true });
        state.active.waiting = !this.reviewReady(room, request);
        return { changed: false, guide: this.sync(roomId, judgeToken) };
      }
      if (this.mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame' && active.step === 'automatic') {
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
      if (room.meta?.phase === 'draw' && this.mode === 'player') {
        const plan = this.controller.stagePlan(room, judgeToken);
        if (!plan || plan.payload.type !== 'advance') return { changed: false, guide: this.guide(state) };
        const result = this.controller.applyPlan(roomId, judgeToken, plan);
        return { ...result, guide: this.sync(roomId, judgeToken) };
      }
      if (active.playerId && !['ban', 'pick'].includes(room.meta?.phase) && this.controller.playerPlan(room, judgeToken, active.playerId)) {
        this.set(state, room, { kind: 'player', playerId: active.playerId, plan: this.controller.playerPlan(room, judgeToken, active.playerId) });
      } else {
        state.active = null;
        if (room.meta?.phase === 'draw') {
          this.set(state, room, { kind: 'orientation', step: 'identities', actionType: this.mode === 'judge' ? null : 'advance', detailed: true });
        }
        else { state.cursor++; this.begin(state, room, judgeToken); }
      }
      return { changed: false, guide: this.guide(state) };
    }
    if (active.kind === 'god') {
      if (this.mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'draw' && active.step === 'intro') {
        this.set(state, room, { kind: 'god', step: 'operate', plan: active.plan,
          payload: copy(active.payload), actionType: 'choose_god_role', detailed: true });
        state.active.waiting = true;
        return { changed: false, guide: this.guide(state) };
      }
      if (active.waiting) return { changed: false, guide: this.guide(state), waiting: true };
      const plan = room.current.records.draft.godAnimalKey ? null : active.plan;
      const result = plan?.payload.type === 'choose_god_role' ? this.controller.applyPlan(roomId, judgeToken, plan) : { changed: false };
      room = this.controller.room(roomId, judgeToken);
      active.animalKey = room.current.records.draft.godAnimalKey;
      active.payload = { animalKey: active.animalKey };
      this.progress(state, room);
      return { ...result, guide: this.guide(state) };
    }
    if (active.kind === 'draft') {
      if (active.manualDraft || active.manualPick) {
        if (active.step === 'intro') this.set(state, room, { kind: 'draft', step: 'operate', playerId: active.playerId, plan: active.plan,
          selectionPractice: active.selectionPractice, sourcePlayerId: active.sourcePlayerId, targetAnimalKey: active.targetAnimalKey });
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
      if (pending && !PASSIVES.has(active.animalKey)) {
        this.set(state, room, { kind: 'review', playerId: active.playerId, requestId: pending.id, payload: copy(declarationFor(room, pending)?.payload), actionType: 'request_skill' });
        state.active.waiting = !this.reviewReady(room, pending);
      } else if (plan) this.set(state, room, { kind: 'player', step: 'operate', playerId: active.playerId, plan });
      else this.progress(state, room);
      return { changed: false, guide: this.guide(state) };
    }
    if (active.kind === 'player' && active.step === 'operate') {
      const result = this.controller.applyPlan(roomId, judgeToken, active.plan);
      room = this.controller.room(roomId, judgeToken);
      const request = declarationReviews(room).find(item => item.id === result.requestId);
      this.set(state, room, { kind: 'review', playerId: active.playerId, requestId: result.requestId,
        payload: copy(declarationFor(room, request)?.payload ?? active.payload), actionType: active.actionType,
        step: this.lesson(room, active, request).reviewStep ?? 'intro',
        explainAutomatic: automaticWithoutNotice(room, request) });
      return { ...result, guide: this.sync(roomId, judgeToken) };
    }
    return { changed: false, guide: this.guide(state) };
  }

  // A tutorial visitor uses the ordinary player form. Attach that real request
  // to the guide without submitting the preselected bot payload a second time.
  playerSubmitted(roomId, judgeToken, requestId) {
    const room = this.controller.room(roomId, judgeToken), state = this.state(room, judgeToken);
    const request = declarationReviews(room).find(item => item.id === requestId);
    if (!request || state.active?.playerId !== referenceFor(room, request)?.playerId) return;
    this.set(state, room, { kind: 'review', playerId: referenceFor(room, request)?.playerId, requestId,
      payload: copy(declarationFor(room, request)?.payload), actionType: 'request_skill',
      explainAutomatic: automaticWithoutNotice(room, request) });
    state.active.waiting = !this.reviewReady(room, request);
  }

  /** One ordinary recipient acknowledgement; this does not substitute for approval. */
  tick(roomId, judgeToken) {
    const guide = this.sync(roomId, judgeToken);
    const room = this.controller.room(roomId, judgeToken);
    const request = guide?.kind === 'review' ? declarationReviews(room).find(item => item.id === guide.requestId) : null;
    const state = this.states.get(roomId), schedule = state?.receiptSchedule;
    if (schedule && request?.id === schedule.requestId) {
      let changed = false;
      while (schedule.entries.length && schedule.entries[0].dueAt <= this.now()) {
        const { playerId } = schedule.entries.shift();
        if ((collaborationFor(room, request)?.acknowledgedPlayerIds ?? []).includes(playerId)) continue;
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
    const introducing = this.mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame' && guide.step === 'intro'
      && request?.reviewAuthority === 'system' && !!collaborationFor(room, request);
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
    for (const key of this.orientationTaught) if (key.startsWith(`${roomId}:`)) this.orientationTaught.delete(key);
  }
}
