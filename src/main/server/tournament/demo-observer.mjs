import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { RoomError } from '#server/engine/room/engine.mjs';
import { ANIMAL_REFRESH_REVEAL_MS } from '#server/engine/room/commands/room-roster.mjs';
import { ANIMAL_KEYS, ANIMAL_NAMES, animalKeyOf, isAnimalKey } from '#server/engine/rules/index.mjs';
import { demoRefreshEnabled, definitionFor, effectiveRole } from '#server/tournament/demo-rules.mjs';

const roleName = animalKey => { try { return ANIMAL_NAMES[animalKeyOf(animalKey)] ?? ''; } catch { return ''; } };

const phaseKey = room => `${room.meta?.gameNumber}:${room.meta?.phase}`;
const ACTION_LABELS = {
  draw: '抽签分配身份', advance: '确认选角，进入赛前准备', start_game: '确认赛前准备，开始游戏',
  finish_game: '确认出局登记，结束本局', prepare_settlement: '核对本局积分', confirm_settlement: '确认结算',
  choose_god_role: '上帝选择借用动物', bind_god: '上帝补录完整八人末位共生', stage_draft: '先选动物再禁用', pick: '选择动物',
  refresh_animal: '刷新随机动物', confirm_draw_animal: '确认动物，准备就绪', confirm_pick_animal: '确认众选动物，准备就绪',
  request_skill: '发动技能', request_god_skill: '上帝发动技能', acknowledge_skill: '裁判确认收到技能',
  resolve_skill: '裁判确认技能申请', acknowledge_skill_collaboration: '确认收到技能通知',
  complete_skill_collaboration: '裁判确认技能生效', record_elimination: '登记出局',
  record_combat: '登记战斗记录', record_skill_battle: '登记技能战斗', resolve_skill_battle: '裁判确认技能战斗',
  resolve_combat_report: '裁判确认战斗记录', report_skunk_damage: '登记受伤记录', resolve_skunk_damage: '裁判确认受伤记录',
  submit_postgame_combat_check: '登记局后战斗核对', resolve_postgame_combat_check: '裁判确认局后战斗核对',
  set_elimination_round: '裁判登记出局回合',
  revise_skill: '修改技能申报', withdraw_skill: '撤回技能申请', reply_skill: '回复技能并提交证据',
  adjust: '修正本局积分', undo_elimination: '撤回出局登记', move_elimination: '调整出局名次',
  choose_god: '更换共生裁判', rename: '修改选手名字', rename_room: '修改赛事名称',
  notify_skill: '通知技能相关选手',
};

/** Poll-driven observation with exact checkpoints, independent of tutorials. */
export class DemoObserverController {
  constructor(entry, { now = Date.now, random = Math.random, maxHistory = 768, maxHistoryBytes = 16 * 1024 * 1024 } = {}) {
    Object.assign(this, { entry, now, random, maxHistory: Math.max(1, maxHistory), maxHistoryBytes: Math.max(1, maxHistoryBytes) });
    this.history = [];
    this.historyBytes = 0;
    this.index = 0;
    this.offset = 0;
    this.view = 'judge';
    this.pendingPlan = null;
    this.revealUntil = 0;
    this.lastSeatDelay = null;
    this.initialize();
  }

  /** Judge view of the last command's projection; the test navigation mirrors
   * the ordinary pages while this controller owns only timers and history. */
  room() { return this.entry.controller.room(this.entry.roomId, this.entry.session.token); }

  initialize() {
    const entry = this.entry;
    entry.engine.tutorialExamples = false;
    entry.controller.preferUnseen = false;
    if (entry.mode === 'auto') {
      entry.observerSession = entry.engine.createSession({ name: '演示辅助裁判', role: 'judge' });
      entry.controller.act(entry.roomId, entry.observerSession.token, { type: 'join_judge' });
    }
    entry.filling = true;
    entry.waiting = false;
    entry.paused = entry.mode === 'test';
    entry.nextAt = this.now();
    this.prepare();
    if (entry.mode === 'test') this.append(this.capture('开始模拟'));
  }

  viewer() {
    const room = this.room();
    if (this.entry.mode === 'auto') return 'judge';
    return this.view === 'judge' || room.roster.players.some(player => player.id === this.view) ? this.view : 'judge';
  }

  actorToken() {
    const view = this.viewer();
    return view === 'judge' ? this.entry.session.token : this.entry.controller.state(this.entry.roomId).bots.get(view);
  }

  drawClock() {
    return demoRefreshEnabled(this.entry.engine) ? this.entry.engine.animalRefreshNow() : this.now();
  }

  drawDeadline() {
    const room = this.room();
    if (room.meta?.phase !== 'draw') return 0;
    const current = room.current;
    return Math.max(Date.parse(current.animalRefreshOpensAt) || 0,
      ...(current.records.draft.refreshes ?? []).map(item => (Date.parse(item.createdAt) || 0) + ANIMAL_REFRESH_REVEAL_MS));
  }

  syncReveal(type = null) {
    if (demoRefreshEnabled(this.entry.engine)) this.revealUntil = this.now() + Math.max(0, this.drawDeadline() - this.drawClock());
    else if (type === 'draw') this.revealUntil = this.now() + 7200;
    else if (type === 'refresh_animal') this.revealUntil = this.now() + ANIMAL_REFRESH_REVEAL_MS;
  }

  skipReveal() {
    if (!demoRefreshEnabled(this.entry.engine) || this.room().meta?.phase !== 'draw') return;
    // Explicit test navigation may skip an animation, while native player
    // actions still pass through the ordinary reveal-time validation.
    this.entry.engine.demoAnimalRefreshClockOffset += Math.max(0, this.drawDeadline() - this.drawClock());
    this.syncReveal();
  }

  /** Test navigation keeps the empty postgame page visible; the ordinary
   * settlement page can always return to it through the public command. */
  retainPostgame(type) {
    if (this.entry.mode !== 'test' || type !== 'finish_game') return;
    const room = this.room();
    if (room.meta?.phase === 'settlement' && room.current.postgameSkipped) {
      const token = this.entry.session.token;
      this.entry.engine.action(this.entry.roomId, token, { type: 'back_to_results', revision: room.meta.revision });
      this.entry.controller.invalidated(this.entry.roomId);
    }
  }

  actionLabel(payload, plan = null) {
    const room = this.room();
    const requestId = payload.requestId ?? payload.skillRequestId;
    const request = requestId == null ? null : declarationUses(room).find(row => row.id === requestId);
    const review = requestId == null ? null : declarationReview(room, requestId);
    const playerId = payload.playerId ?? plan?.playerId;
    const animalKeys = [
      effectiveRole(room, request, review),
      plan?.animalKey,
      payload.actorType === 'god' ? room.current.records.draft.godAnimalKey : room.current.records.draft.picks?.[playerId],
    ];
    for (const animalKey of new Set(animalKeys.filter(Boolean))) {
      const label = definitionFor(animalKey)?.demo?.lesson?.({ purpose: 'actionLabel', payload, request, review, room, plan });
      if (typeof label === 'string') return label;
    }
    return null;
  }

  manual(payload) {
    this.assertTest();
    const { engine, roomId } = this.entry;
    const token = this.actorToken();
    if (!token) throw new RoomError('该观察身份暂时无法操作', 403);
    if (this.viewer() !== 'judge' && payload.playerId && payload.playerId !== this.viewer()) throw new RoomError('请操作当前观察的选手', 403);
    const result = engine.action(roomId, token, payload);
    this.entry.controller.invalidated(roomId);
    if (result.deleted) return result;
    this.retainPostgame(payload.type);
    this.entry.paused = true;
    this.entry.error = '';
    this.entry.filling = this.room().meta?.phase === 'lobby' && this.room().roster.players.length < 8;
    this.syncReveal(payload.type);
    this.pendingPlan = null;
    this.prepare();
    const label = payload.type === 'confirm_pick_animal' && payload.ready === false ? '取消众选准备就绪'
      : this.actionLabel(payload) ?? ACTION_LABELS[payload.type] ?? '手动操作';
    this.save(`${engine.session(token).name} · ${label}`);
    return result;
  }

  prepare() {
    if (this.pendingPlan) return this.pendingPlan;
    const room = this.room(), { controller, session } = this.entry;
    this.pendingPlan = room.meta?.phase === 'lobby' && room.roster.players.length < 8 ? { fill: true }
      : controller.plan(room, session.token) ?? controller.judgePlan(room, session.token) ?? controller.stagePlan(room, session.token);
    return this.pendingPlan;
  }

  label(plan = this.pendingPlan) {
    if (!plan) return this.room().meta?.phase === 'finished' ? '模拟结束' : '等待可执行操作';
    if (plan.fill) return this.entry.mode === 'test' ? '一键上人' : `第 ${this.room().roster.players.length + 1} 名选手入座`;
    if (plan.payload.type === 'advance' && this.room().meta?.phase === 'draw') return '确认身份，进入赛前准备';
    const player = this.room().roster.players.find(item => item.id === plan.playerId);
    const actor = player ? `${player.number ?? player.seat} 号选手 · ` : '';
    const role = plan.animalKey ? `${roleName(plan.animalKey)} · ` : '';
    const label = this.actionLabel(plan.payload, plan) ?? ACTION_LABELS[plan.payload.type] ?? '继续模拟';
    return `${actor}${role}${label}`;
  }

  capture(label) {
    const data = JSON.stringify({ state: this.entry.engine.serialize(),
      bots: [...this.entry.controller.rooms].map(([id, state]) => [id, { ...state, bots: [...state.bots] }]),
      plan: this.pendingPlan, drawHoldMs: Math.max(0, this.revealUntil - this.now()),
      drawClockMs: this.drawClock() });
    return { label, page: phaseKey(this.room()), data, bytes: Buffer.byteLength(data, 'utf8') };
  }

  append(checkpoint) {
    this.history.push(checkpoint);
    this.historyBytes += checkpoint.bytes;
    while (this.history.length > 1 && (this.history.length > this.maxHistory || this.historyBytes > this.maxHistoryBytes)) {
      this.historyBytes -= this.history.shift().bytes;
      this.index--;
      this.offset++;
    }
    // An individual oversized snapshot cannot be retained within the budget.
    // Keep an empty current marker so subsequent smaller states can still undo.
    if (this.historyBytes > this.maxHistoryBytes) {
      this.history[0].data = null;
      this.history[0].bytes = 0;
      this.historyBytes = 0;
    }
  }

  restore(index) {
    const checkpoint = this.history[index];
    const { state, bots, plan, drawHoldMs, drawClockMs } = JSON.parse(checkpoint.data);
    // The engine owns its private state; the checkpoint is restored through the
    // public state interface instead of replacing internal maps.
    this.entry.engine.restore(state);
    this.entry.controller.rooms = new Map(bots.map(([id, value]) => [id, { ...value, bots: new Map(value.bots) }]));
    this.entry.controller.invalidated(this.entry.roomId);
    if (demoRefreshEnabled(this.entry.engine) && Number.isFinite(drawClockMs)) {
      // History preserves the original receipts. Rebase the isolated clock so
      // their remaining animation time is restored even after delayed polls.
      this.entry.engine.demoAnimalRefreshClockOffset += drawClockMs - this.drawClock();
    }
    this.pendingPlan = plan;
    this.revealUntil = this.now() + drawHoldMs;
    this.entry.nextAt = this.revealUntil;
    this.index = index;
    this.entry.snapshotKey = null;
    this.entry.error = '';
    this.entry.lastAction = checkpoint.label;
    this.entry.filling = this.room().meta?.phase === 'lobby' && this.room().roster.players.length < 8;
    this.entry.waiting = false;
  }

  save(label) {
    if (this.entry.mode === 'test') {
      for (const removed of this.history.splice(this.index + 1)) this.historyBytes -= removed.bytes;
      this.index++;
      this.append(this.capture(label));
    } else {
      this.index++;
    }
    this.entry.snapshotKey = null;
    this.entry.lastAction = label;
  }

  forward({ fillAll = false, skipReveal = false } = {}) {
    if (this.index + 1 < this.history.length) { this.restore(this.index + 1); return true; }
    const plan = this.prepare();
    if (!plan) {
      if (this.room().meta?.phase !== 'finished') throw new RoomError('当前模拟没有合法的后续操作', 409);
      return false;
    }
    const label = plan.fill && !fillAll ? `第 ${this.room().roster.players.length + 1} 名选手入座` : this.label(plan);
    const { controller, session, roomId } = this.entry;
    if (skipReveal) this.skipReveal();
    if (plan.fill) {
      do { controller.fillSeat(roomId, session.token); }
      while (fillAll && this.room().roster.players.length < 8);
    }
    else controller.applyPlan(roomId, session.token, plan);
    // Test navigation exposes every phase even when a live match would skip
    // the empty postgame stage. This change belongs only to the isolated demo.
    this.retainPostgame(plan.payload?.type);
    this.syncReveal(plan.payload?.type);
    this.pendingPlan = null;
    this.entry.filling = this.room().meta?.phase === 'lobby' && this.room().roster.players.length < 8;
    this.prepare();
    this.save(label);
    return true;
  }

  tick() {
    const entry = this.entry;
    if (entry.paused || this.now() < entry.nextAt || this.room().meta?.phase === 'finished'
        || this.room().meta?.phase === 'draw' && this.now() < this.revealUntil) return;
    try {
      this.forward();
      const count = this.room().roster.players.length;
      const candidate = Math.round((400 - count * 250 / 8) * (0.9 + this.random() * 0.2));
      const seatDelay = this.lastSeatDelay == null ? candidate : Math.min(candidate, this.lastSeatDelay - 12);
      if (entry.filling) this.lastSeatDelay = Math.max(120, seatDelay);
      entry.nextAt = Math.max(this.now() + (entry.filling ? this.lastSeatDelay : 650), this.room().meta?.phase === 'draw' ? this.revealUntil : 0);
      entry.message = this.room().meta?.phase === 'finished' ? '模拟结束' : '正在模拟比赛流程';
    } catch (error) { entry.error = error.message; entry.paused = true; }
  }

  assertTest() {
    if (this.entry.mode !== 'test') throw new RoomError('自动演示只允许暂停和继续', 403);
  }

  direction(value) {
    if (![1, -1].includes(value)) throw new RoomError('请选择前一步或后一步');
    return value;
  }

  navigate(type, direction) {
    this.assertTest();
    this.direction(direction);
    this.entry.paused = true;
    if (type === 'step') {
      if (direction < 0 && this.index > 0 && this.history[this.index - 1].data) this.restore(this.index - 1);
      else if (direction > 0) this.forward({ fillAll: true, skipReveal: true });
    } else if (direction > 0) {
      const page = phaseKey(this.room());
      for (let guard = 0; guard < 1000 && phaseKey(this.room()) === page; guard++) if (!this.forward({ skipReveal: true })) break;
    } else {
      const page = phaseKey(this.room());
      let target = this.index - 1;
      while (target >= 0 && this.history[target].page === page) target--;
      if (target >= 0 && this.history[target].data) {
        const previousPage = this.history[target].page;
        while (target > 0 && this.history[target - 1].data && this.history[target - 1].page === previousPage) target--;
        this.restore(target);
      }
    }
  }

  chooseView(playerId) {
    this.assertTest();
    if (playerId !== 'judge' && !this.room().roster.players.some(player => player.id === playerId)) throw new RoomError('该选手尚未入座');
    this.view = playerId;
    this.entry.snapshotKey = null;
  }

  chooseAnimal(playerId, animalKey) {
    this.assertTest();
    const room = this.room();
    if (room.meta?.phase !== 'draw') throw new RoomError('仅随机结果展示阶段可以重选动物', 409);
    if (!room.roster.players.some(player => player.id === playerId)) throw new RoomError('该选手不存在');
    if (!isAnimalKey(animalKey)) throw new RoomError('请选择有效动物');
    const before = this.entry.engine.serialize(), previousPlan = this.pendingPlan, wasPaused = this.entry.paused;
    try {
      // Test-only navigation may choose any drawn animal. The isolated demo has
      // no browser action for it, so the edited record is restored through the
      // state interface; the executor re-derives the projection afterwards.
      const saved = this.entry.engine.serialize(), raw = saved.rooms[this.entry.roomId];
      const previous = raw.current.records.draft.picks[playerId];
      const otherId = Object.keys(raw.current.records.draft.picks).find(id => id !== playerId && raw.current.records.draft.picks[id] === animalKey);
      if (otherId) raw.current.records.draft.picks[otherId] = previous;
      raw.current.records.draft.picks[playerId] = animalKey;
      if (previous !== animalKey && raw.current.records.draft.drawConfirmations) {
        delete raw.current.records.draft.drawConfirmations[playerId];
        if (otherId) delete raw.current.records.draft.drawConfirmations[otherId];
      }
      raw.meta.revision = raw.meta.revision + 1;
      this.entry.engine.restore(saved);
      this.entry.controller.invalidated(this.entry.roomId);
      const updated = this.room();
      if (updated.current.records.draft.godAnimalKey === animalKey) {
        const available = ANIMAL_KEYS.filter(key => !Object.values(updated.current.records.draft.picks).includes(key));
        this.entry.controller.act(updated.id, this.entry.session.token, { type: 'choose_god_role', animalKey: this.entry.controller.choose(available) });
      }
      this.pendingPlan = null;
      this.prepare();
      this.save(`${room.roster.players.find(player => player.id === playerId).number} 号选手改选${roleName(animalKey)}`);
      this.entry.paused = true;
    } catch (error) {
      this.entry.engine.restore(before);
      this.entry.controller.invalidated(this.entry.roomId);
      this.pendingPlan = previousPlan;
      this.entry.paused = wasPaused;
      this.entry.snapshotKey = null;
      throw error;
    }
  }

  snapshot() {
    const canNext = this.room().meta?.phase !== 'finished';
    const canPrevious = this.entry.mode === 'test' && this.index > 0 && !!this.history[this.index - 1]?.data;
    return { view: this.viewer(), viewLabel: this.entry.mode === 'auto' ? '辅助裁判' : this.viewer() === 'judge' ? '裁判' : '选手',
      viewerRole: this.entry.mode === 'auto' ? 'assistant' : this.viewer() === 'judge' ? 'judge' : 'player', stepIndex: this.offset + this.index,
      previousLabel: canPrevious ? this.history[this.index].label : '',
      nextLabel: this.index + 1 < this.history.length ? this.history[this.index + 1].label : this.label(),
      canPrevious, canNext,
      canPreviousPage: this.history.slice(0, this.index).some(item => item.data && item.page !== phaseKey(this.room())),
      canNextPage: canNext, canChooseAnimals: this.entry.mode === 'test' && this.room().meta?.phase === 'draw',
      drawRemainingMs: this.room().meta?.phase === 'draw' ? Math.max(0, this.revealUntil - this.now()) : 0 };
  }
}
