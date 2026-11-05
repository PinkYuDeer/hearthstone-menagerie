import { randomInt, randomUUID } from 'node:crypto';
import { TournamentError } from "#server/engine/tournament.mjs";
import { DemoController, DemoTournamentEngine } from "./demo.mjs";
import { DemoGuideController } from "./demo-guide.mjs";
import { DemoObserverController } from "./demo-observer.mjs";
import { demoAutomation, guideLesson, runDemoAutomation } from "./demo-lessons.mjs";
import { projectRoom, roomViewer, canSubmitSkillEvidence, canViewAttachment } from "#server/engine/visibility.mjs";
import { projectFormalDemoCompanion, applyFormalDemoCompanion } from "#server/engine/formal/formal-demo-adapter.mjs";
import { DEMO_MANUAL_FACT_ACTIONS } from "#server/engine/formal/formal-demo-manual-facts.mjs";

const PLAYER_ACTIONS = new Set(['move_seat', 'rename', 'leave',
  'refresh_animal', 'confirm_draw_animal', 'confirm_pick_animal',
  'request_skill', 'withdraw_skill', 'pick', 'ban', 'stage_draft',
  'acknowledge_skill_collaboration', 'complete_skill_collaboration', 'reply_skill',
  'record_skill_battle', 'report_skunk_damage', 'record_combat', 'remove_skill_battle', 'remove_combat_report',
  'submit_postgame_combat_check', 'declare_hawk_armor',
  'submit_settlement_fact', 'revise_settlement_fact', 'withdraw_settlement_fact',
  'record_elimination', 'undo_elimination', 'move_elimination', 'rank']);

// Demonstrations are kept outside the live engine and SQLite. Work advances only
// when the owning browser polls, so abandoned rooms consume no timers or writes.
export class DemoRooms {
  constructor({ maxRooms = 24, idleMs = 30 * 60 * 1000, now = Date.now, random = randomInt,
    maxObserverHistory = 768, maxObserverHistoryBytes = 16 * 1024 * 1024, onGraduate = null, formalCompanionDemo = false } = {}) {
    this.rooms = new Map();
    Object.assign(this, { maxRooms, idleMs, now, random, maxObserverHistory, maxObserverHistoryBytes, onGraduate, formalCompanionDemo });
  }

  create({ accountId = null } = {}) {
    this.prune();
    if (this.rooms.size >= this.maxRooms) throw new TournamentError('演示房间暂时已满，请稍后再试', 429);
    const engine = new DemoTournamentEngine({}, { refreshAnimalEnabled: true,
      demoAnimalRefreshEnabled: true, demoAnimalRefreshNow: this.now });
    const session = engine.createSession({ name: '演示裁判', role: 'judge' });
    const room = engine.createRoom(session.token, { title: '动物园大乱斗 · 演示房间', plannedRounds: 3 });
    const entry = { engine, session, controller: new DemoController(engine), roomId: room.id, touchedAt: this.now(), nextAt: 0, filling: false, paused: false, waiting: false, lastAction: '', message: '', seatDelay: null, error: '' };
    entry.accountId = accountId;
    entry.graduation = null;
    entry.attachments = new Map();
    engine.attachmentResolver = (current, actor, skill, ids) => ids.map(id => {
      const item = entry.attachments.get(id);
      if (!item || item.metadata.requestId !== skill.id) throw new TournamentError('截图不存在或不属于本次技能申请');
      const viewer = roomViewer(engine, current, actor);
      if (!viewer.isJudge && item.metadata.uploadedBy.playerId !== viewer.playerId) throw new TournamentError('只能使用自己上传的截图', 403);
      return structuredClone(item.metadata);
    });
    entry.guide = new DemoGuideController(entry.controller, { now: this.now, random: this.random });
    entry.mode = null;
    entry.taught = new Set();
    this.rooms.set(room.id, entry);
    return { session, room: this.snapshot(entry) };
  }

  prune() {
    const cutoff = this.now() - this.idleMs;
    for (const [id, entry] of this.rooms) if (entry.touchedAt < cutoff) this.rooms.delete(id);
  }

  owned(id, token, accountId) {
    this.prune();
    const entry = this.rooms.get(id);
    if (!entry) throw new TournamentError('演示房间已结束，请重新创建', 404);
    if (!token || token !== entry.session.token) throw new TournamentError('只有当前演示页可以操作此房间', 403);
    if (accountId !== undefined && accountId !== entry.accountId) throw new TournamentError('演示房间属于另一个账户，请重新开始教程', 403);
    entry.touchedAt = this.now();
    return entry;
  }

  attachmentContext(id, token, requestId) {
    const entry = this.owned(id, token);
    if (entry.mode !== 'test') throw new TournamentError('截图上传仅供测试视角使用', 403);
    const room = entry.engine.getPrivateRoom(id);
    const viewer = roomViewer(entry.engine, room, entry.engine.session(entry.observer.actorToken()));
    const skill = room.current.skills.find(item => item.id === requestId);
    if (!skill) throw new TournamentError('当前局的技能申请不存在', 404);
    if (!canSubmitSkillEvidence(skill, viewer)) throw new TournamentError('当前观察身份不能提交本次技能截图', 403);
    return { entry, viewer };
  }

  uploadAttachment(id, token, requestId, name, mimeType, buffer) {
    const { entry, viewer } = this.attachmentContext(id, token, requestId);
    const all = [...this.rooms.values()].flatMap(item => [...item.attachments.values()]);
    if (all.reduce((sum, item) => sum + item.buffer.length, 0) + buffer.length > 32 * 1024 * 1024) throw new TournamentError('演示截图暂存空间已满，请结束旧演示后重试', 429);
    const items = [...entry.attachments.values()];
    if (items.reduce((sum, item) => sum + item.buffer.length, 0) + buffer.length > 8 * 1024 * 1024 || items.filter(item => item.metadata.requestId === requestId).length >= 16) throw new TournamentError('本次演示截图已达到暂存上限', 409);
    const actor = entry.engine.session(entry.observer.actorToken());
    const attachmentId = randomUUID();
    const metadata = { id: attachmentId, requestId, name, mimeType, size: buffer.length,
      url: `/api/demo/rooms/${id}/attachments/${attachmentId}`,
      uploadedBy: { name: actor.name, role: viewer.isJudge ? 'judge' : 'player', ...(viewer.isJudge ? {} : { playerId: viewer.playerId }) } };
    entry.attachments.set(attachmentId, { metadata, buffer });
    return { ...structuredClone(metadata), url: `${metadata.url}?token=${encodeURIComponent(token)}` };
  }

  readAttachment(id, token, attachmentId) {
    const entry = this.owned(id, token), item = entry.attachments.get(attachmentId);
    if (!item) throw new TournamentError('截图不存在', 404);
    const room = entry.engine.getPrivateRoom(id);
    const viewer = roomViewer(entry.engine, room, entry.engine.session(entry.observer.actorToken()));
    if (!canViewAttachment(room, item.metadata, viewer)) throw new TournamentError('当前观察身份不能查看本次技能截图', 403);
    return item;
  }

  snapshot(entry) {
    const room = entry.engine.getPrivateRoom(entry.roomId);
    if (!entry.graduation?.earnedAt && entry.accountId && this.onGraduate && ['player', 'judge'].includes(entry.mode)
        && entry.certificationMode === entry.mode && room.phase === 'finished' && room.rounds.length >= 3) {
      entry.graduation = this.onGraduate(entry.accountId, entry.mode);
    }
    const observer = entry.observer?.snapshot();
    const guide = observer ? null : entry.guide.peek(entry.roomId), automation = observer ? null : demoAutomation(entry, room);
    if (entry.mode === 'player') {
      // The visitor keeps number one while the real refresh changes their
      // animal. Introductions do not take over that player's seat.
      const openingPlayer = room.roundNumber === 1 && ['draw', 'pregame'].includes(room.phase)
        ? room.players.find(player => player.number === 1)?.id : null;
      if (openingPlayer) entry.openingPlayerId ??= openingPlayer;
      // Round two practices the eighth-place draft and the first/fifth-place
      // shared picks. Round three returns to the visitor's original seat.
      const draftPractice = room.roundNumber === 2 && guide?.kind === 'draft' && (guide.manualDraft || guide.manualPick);
      const fixedPlayer = room.roundNumber >= 3 ? entry.openingPlayerId : room.roundNumber === 2
        ? draftPractice ? guide.playerId : entry.viewerPlayerId || entry.openingPlayerId : openingPlayer;
      const practice = guide?.kind === 'player' && guide.step === 'operate' || ['draft', 'receipt'].includes(guide?.kind);
      const candidate = fixedPlayer || (automation?.manual && practice ? guide.playerId
        : automation?.manual && automation.kind === 'bot' ? automation.playerId : null);
      if (candidate && entry.controller.botToken(room, candidate)) entry.viewerPlayerId = candidate;
      if (!entry.viewerPlayerId) entry.viewerPlayerId = [...room.players].sort((a, b) => (a.number ?? a.seat) - (b.number ?? b.seat))[0]?.id ?? null;
    }
    if (observer) entry.viewerPlayerId = observer.view === 'judge' ? null : observer.view;
    const actor = observer ? entry.mode === 'auto' ? entry.observerSession : entry.engine.sessions[entry.observer.actorToken()]
      : entry.mode === 'player' ? entry.engine.sessions[entry.controller.botToken(room, entry.viewerPlayerId)] : entry.session;
    const snapshotKey = `${room.revision}:${entry.mode}:${actor?.token || ''}`;
    if (entry.snapshotKey !== snapshotKey) {
      entry.projected = projectRoom(entry.engine.getRoom(entry.roomId), { ...roomViewer(entry.engine, room, actor), token: entry.session.token });
      entry.snapshotKey = snapshotKey;
    }
    const viewerPlayerId = entry.mode === 'player' || observer ? entry.viewerPlayerId : null;
    const animalRefresh = viewerPlayerId ? entry.engine.animalRefreshAvailability(room, viewerPlayerId) : null;
    if (entry.mode === 'player' && room.roundNumber === 1 && animalRefresh?.available
        && room.current.animalRefreshes?.some(receipt => receipt.playerId === viewerPlayerId)) {
      animalRefresh.available = false;
      animalRefresh.reason = '本次教程仅模拟一次刷新，请前往手动准备教学。';
    }
    const formal = this.formalCompanionDemo ? {
      formalCompanion: projectFormalDemoCompanion({ room, state: entry.formalCompanionState, mode: entry.mode,
        matchmakingStart: entry.engine.demoMatchmakingStarts.get(room.id), now: this.now(),
        viewer: roomViewer(entry.engine, room, actor) }),
      settings: { ...entry.projected.settings, automaticReferee: true },
    } : {};
    return { ...entry.projected, ...formal, ...(animalRefresh ? { animalRefresh } : {}), demo: { mode: entry.mode,
      refreshCoins: { balance: viewerPlayerId ? entry.engine.demoRefreshBalance(room, viewerPlayerId) : 2,
        simulated: true, clockOffsetMs: entry.engine.demoAnimalRefreshClockOffset },
      graduation: entry.graduation, viewerPlayerId, filling: entry.filling, paused: entry.paused, waiting: entry.waiting, lastAction: entry.lastAction, message: entry.message, nextInMs: Math.max(0, entry.nextAt - this.now()), ...(!observer && entry.guide.nextReceiptDelay(entry.roomId) != null ? { confirmingRecipients: true } : {}), error: entry.error, guide, automation, ...(observer ? { observer } : {}) } };
  }

  seatDelay(entry, seated) {
    const base = 400 - Math.min(7, seated) * 250 / 7;
    const candidate = Math.round(base * (0.9 + this.random(201) / 1000));
    const delay = entry.seatDelay == null ? candidate : Math.min(candidate, entry.seatDelay - 12);
    entry.seatDelay = Math.max(120, delay);
    return entry.seatDelay;
  }

  read(id, token, accountId) {
    const entry = this.owned(id, token, accountId);
    this.tick(entry);
    return { room: this.snapshot(entry) };
  }

  companion(id, token, payload, accountId) {
    const entry = this.owned(id, token, accountId);
    if (!this.formalCompanionDemo) throw new TournamentError('当前演示未启用正式记录面板', 404);
    this.snapshot(entry); // Resolve the same current viewer used by the page.
    const room = entry.engine.getPrivateRoom(id);
    const actor = entry.observer ? entry.mode === 'auto' ? entry.observerSession : entry.engine.sessions[entry.observer.actorToken()]
      : entry.mode === 'player' ? entry.engine.sessions[entry.controller.botToken(room, entry.viewerPlayerId)] : entry.session;
    if (['ingest_lion_review', 'ingest_combat_evidence_review'].includes(payload?.type)) {
      // Lion review changes a simulated binding and its recipients. Use the
      // ordinary domain transaction inside this room's isolated engine; a
      // local receipt must never hide an unresolved mechanical target.
      if (!['judge', 'test'].includes(entry.mode) || !roomViewer(entry.engine, room, actor).isJudge)
        throw new TournamentError('仅演示裁判或测试视角的当前裁判可复核狮子证据', 403);
      const action = { ...payload, type: payload.type === 'ingest_lion_review' ? 'review_ingest_lion' : 'review_ingest_combat_evidence' };
      if (entry.observer) entry.observer.manual(action);
      else {
        entry.engine.action(id, actor.token, action);
        entry.lastAction = payload.type === 'ingest_lion_review' ? '裁判复核狮子生效榜' : '裁判复核真实战斗证据';
        entry.snapshotKey = null;
      }
      return { room: this.snapshot(entry) };
    }
    const result = applyFormalDemoCompanion({ room, state: entry.formalCompanionState,
      viewer: roomViewer(entry.engine, room, actor), payload, mode: entry.mode });
    entry.formalCompanionState = result.state;
    return { room: this.snapshot(entry) };
  }

  tick(entry) {
    if (entry.observer) { entry.observer.tick(); return; }
    if (!entry.mode) return;
    const room = entry.engine.getPrivateRoom(entry.roomId);
    try {
      if (!entry.paused && room.phase === 'draw' && room.roundNumber === 1
          && room.players.every(player => Date.parse(entry.engine.animalRefreshAvailability(room, player.id).opensAt) <= entry.engine.animalRefreshNow())) {
        // Bots use the ordinary readiness action. The visitor's seat remains
        // manual, including after polling, reconnecting or canceling readiness.
        for (let count = 0; count < 8; count++) {
          const current = entry.engine.getPrivateRoom(entry.roomId);
          const plan = entry.controller.drawReadyPlan(current, { excludePlayerId: entry.mode === 'player' ? entry.openingPlayerId : null });
          if (!plan) break;
          entry.controller.applyPlan(entry.roomId, entry.session.token, plan);
        }
      }
      // Rebuild the mandatory manual turn even while the bot clock is waiting.
      // Reloading the page must not expose an automatic substitute for teaching.
      if (entry.guide.manualDraftPlayer(room) || entry.guide.peek(room.id)?.kind === 'refresh'
          || entry.mode === 'player' && room.roundNumber === 2 && room.phase === 'pick') entry.guide.sync(entry.roomId, entry.session.token);
      if (entry.paused || entry.waiting || this.now() < entry.nextAt) return;
      if (entry.filling && room.phase === 'lobby') {
        entry.controller.fillSeat(entry.roomId, entry.session.token);
        entry.filling = entry.engine.getPrivateRoom(entry.roomId).players.length < 8;
        entry.lastAction = '随机选手入座';
        entry.message = entry.filling ? '选手陆续入座中' : '等待手动开始抽签';
        entry.nextAt = this.now() + this.seatDelay(entry, entry.engine.getPrivateRoom(entry.roomId).players.length);
        if (!entry.filling) entry.guide.sync(entry.roomId, entry.session.token);
      } else if (room.phase !== 'lobby') {
        entry.filling = false;
        const guide = entry.guide.sync(entry.roomId, entry.session.token);
        if (guide) {
          const result = entry.guide.tick(entry.roomId, entry.session.token);
          if (result.changed) entry.lastAction = '模拟选手确认收到通知';
          entry.waiting = !result.more;
          entry.message = '跟随引导，逐位认识技能与确认流程';
          entry.error = '';
          entry.nextAt = this.now() + (result.nextInMs ?? 650);
          return;
        }
        entry.waiting = true;
        entry.message = '按所选视角继续演示';
      } else {
        entry.nextAt = this.now() + 650;
      }
      entry.error = '';
    } catch (error) {
      // Expose recoverable demo errors to the operator instead of silently
      // forcing a transition or swallowing a validation failure.
      entry.error = error.message;
      entry.paused = true;
    }
  }

  action(id, token, payload, accountId) {
    const entry = this.owned(id, token, accountId);
    if (payload?.type === 'demo_close') { this.rooms.delete(id); return { deleted: true, roomId: id }; }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new TournamentError('演示操作无效');
    if (payload.type === 'revise_skunk_damage') {
      const room = entry.engine.getPrivateRoom(id), actor = entry.observer
        ? entry.engine.sessions[entry.observer.actorToken()] : entry.session;
      if (!['judge', 'test'].includes(entry.mode) || !roomViewer(entry.engine, room, actor).isJudge)
        throw new TournamentError('只有当前模拟裁判可以更正反甲登记', 403);
    }
    if (DEMO_MANUAL_FACT_ACTIONS.has(payload.type)) {
      if (payload.revision !== entry.engine.getPrivateRoom(id).revision) throw new TournamentError('模拟事实版本已更新，请刷新后核对', 409);
      return this.companion(id, token, payload, accountId);
    }
    if (['review_formal_upgrade_affordability', 'review_formal_execution_penalty', 'review_formal_fox_penalty'].includes(payload.type))
      return this.companion(id, token, { ...payload, type: payload.type === 'review_formal_upgrade_affordability' ? 'upgrade_review' : 'execution_penalty_review' }, accountId);
    if (['review_formal_execution_evidence', 'review_formal_target_conflict'].includes(payload.type))
      return this.companion(id, token, { ...payload, type: payload.type === 'review_formal_execution_evidence' ? 'execution_evidence_review' : 'target_conflict_review' }, accountId);
    if (['review_ingest_combat', 'review_ingest_battle', 'review_ingest_rule', 'review_ingest_settlement', 'review_ingest_lion', 'review_ingest_combat_evidence'].includes(payload.type))
      return this.companion(id, token, { ...payload, type: { review_ingest_combat: 'ingest_combat_review', review_ingest_battle: 'ingest_battle_review', review_ingest_rule: 'ingest_rule_review', review_ingest_settlement: 'ingest_settlement_review', review_ingest_lion: 'ingest_lion_review', review_ingest_combat_evidence: 'ingest_combat_evidence_review' }[payload.type] }, accountId);
    if (payload.type === 'record_ingest_pangolin_exception')
      return this.companion(id, token, { ...payload, type: 'pangolin_exception' }, accountId);
    if (payload.type === 'demo_mode') {
      if (!['judge', 'player', 'test', 'auto'].includes(payload.mode)) throw new TournamentError('请选择一种演示视角');
      if (entry.mode && entry.engine.getPrivateRoom(id).phase !== 'lobby') throw new TournamentError('重新演示后可以选择其他视角', 409);
      if (entry.accountId && entry.mode && entry.mode !== payload.mode) throw new TournamentError('教程视角已固定，请重新创建演示房间切换视角', 409);
      entry.mode = payload.mode;
      entry.certificationMode ??= payload.mode;
      entry.controller.mode = payload.mode;
      if (['auto', 'test'].includes(payload.mode)) {
        entry.observer = new DemoObserverController(entry, { now: this.now, random: () => this.random(1000000) / 1000000,
          maxHistory: this.maxObserverHistory, maxHistoryBytes: this.maxObserverHistoryBytes });
        return { room: this.snapshot(entry) };
      }
      entry.observer = null;
      if (payload.mode === 'judge') {
        entry.filling = false;
        entry.paused = false;
        entry.error = '';
        delete entry.engine.demoOpeningPlayerId;
      } else if (entry.openingPlayerId && entry.controller.botToken(entry.engine.getPrivateRoom(id), entry.openingPlayerId)) {
        entry.engine.demoOpeningPlayerId = entry.openingPlayerId;
      }
      entry.engine.tutorialExamples = true;
      entry.controller.preferUnseen = true;
      entry.guide.mode = payload.mode;
      entry.guide.teachSettlement = ['judge', 'player', 'auto'].includes(payload.mode);
      entry.taught.clear();
      entry.guide.sync(id, token);
      entry.message = payload.mode === 'player' ? '点击“开始教程”，认识选手比赛流程' : '点击“开始教程”，认识裁判确认流程';
      entry.waiting = false;
    } else if (!entry.mode) throw new TournamentError('请先选择演示视角', 409);
    else if (entry.observer) {
      const observer = entry.observer;
      if (payload.type === 'demo_pause') entry.paused = true;
      else if (payload.type === 'demo_resume') {
        entry.paused = false;
        entry.error = '';
        entry.nextAt = this.now();
      } else if (payload.type === 'demo_observer_step') observer.navigate('step', payload.direction);
      else if (payload.type === 'demo_observer_page') observer.navigate('page', payload.direction);
      else if (payload.type === 'demo_observer_view') observer.chooseView(payload.playerId);
      else if (payload.type === 'demo_observer_pick') observer.chooseAnimal(payload.playerId, Number(payload.roleId));
      else {
        const result = observer.manual(payload);
        if (result.deleted) { this.rooms.delete(id); return { deleted: true, roomId: id }; }
      }
    } else if (payload.type === 'demo_auto') {
      entry.guide.sync(id, token);
      const automation = demoAutomation(entry, entry.engine.getPrivateRoom(id));
      if (!automation || automation.manual || payload.automationKey !== automation.key) throw new TournamentError('模拟步骤已变化，请查看当前提示', 409);
      let result;
      try { result = runDemoAutomation(entry, automation); }
      catch (error) { entry.paused = true; entry.error = error.message; return { room: this.snapshot(entry) }; }
      if (automation.lesson) entry.taught.add(automation.lesson);
      if (result.changed) entry.lastAction = result.action || automation.payload?.type || '模拟操作';
      entry.guide.sync(id, token);
      entry.waiting = false;
      entry.nextAt = this.now() + 180;
    } else if (payload.type === 'demo_fill') {
      if (entry.engine.getPrivateRoom(id).phase !== 'lobby') throw new TournamentError('仅入座阶段可以一键上人', 409);
      if (['player', 'judge'].includes(entry.mode)) {
        const guide = entry.guide.sync(id, token);
        if (entry.mode === 'judge' && (guide?.kind !== 'orientation' || guide.step !== 'fill')) {
          throw new TournamentError('请先点击“开始教程”，再为八名选手一键上人', 409);
        }
        if (entry.mode === 'player' && (guide?.kind !== 'orientation' || guide.step !== 'fill' || !entry.controller.botToken(entry.engine.getPrivateRoom(id), entry.openingPlayerId))) {
          throw new TournamentError('请先点击“在此入座”，再为其他选手一键上人', 409);
        }
        if (entry.filling) throw new TournamentError('选手正在入座，请等待八人到齐', 409);
        entry.taught.add(guideLesson(guide, entry.engine.getPrivateRoom(id)));
      }
      entry.filling = true;
      entry.waiting = false;
      entry.paused = false;
      entry.error = '';
      entry.seatDelay = null;
      entry.nextAt = this.now() + this.seatDelay(entry, entry.engine.getPrivateRoom(id).players.length);
    } else if (payload.type === 'demo_next') {
      if (entry.paused) throw new TournamentError('请先继续演示', 409);
      const guide = entry.guide.sync(id, token);
      if (!guide) {
        const automation = demoAutomation(entry, entry.engine.getPrivateRoom(id));
        if (automation?.manual && automation.kind === 'bot' && automation.key === payload.guideKey) {
          const result = runDemoAutomation(entry, automation);
          if (automation.lesson) entry.taught.add(automation.lesson);
          if (result.changed) entry.lastAction = result.action;
          entry.guide.sync(id, token);
          entry.waiting = false;
          entry.nextAt = this.now() + 180;
          return { room: this.snapshot(entry) };
        }
      }
      if (!guide || payload.guideKey !== guide.key) throw new TournamentError('引导步骤已变化，请查看当前提示', 409);
      if (guide.kind === 'refresh') throw new TournamentError(guide.step === 'refresh'
        ? '请点击动物卡上的“刷新动物”，并在确认窗口中确认刷新'
        : '请点击动物卡上的“准备就绪”', 409);
      if (guide.waiting) throw new TournamentError(guide.kind === 'orientation' && guide.step === 'seats'
        ? '请先点击空座位的“在此入座”' : guide.kind === 'orientation' && guide.step === 'fill'
        ? '请先点击“一键上人”，等待其他选手入座' : guide.kind === 'orientation' && guide.step === 'room-setup'
        ? '请点击“确认入座，开始抽签”' : guide.kind === 'orientation' && guide.step === 'identities-confirm'
        ? '请点击“确认身份，进入赛前准备”' : guide.kind === 'refresh'
        ? '请等待模拟动物揭晓后，再点击“准备就绪”' : guide.kind === 'god'
        ? '请点击“确认借用技能”' : guide.manualDraft
        ? '请手动选择动物与禁用，再点击“确认选择与禁用”' : guide.manualPick
        ? guide.step === 'ready' ? '请点击“等待确认”进度条右侧的“准备就绪”' : '请在角色卡上手动选择动物，再确认准备就绪' : '请先在裁判确认区处理该申请', 409);
      const lesson = guideLesson(guide, entry.engine.getPrivateRoom(id));
      if (lesson) entry.taught.add(lesson);
      entry.guide.next(id, token);
      const current = entry.engine.getPrivateRoom(id);
      if (entry.mode === 'player' && current.roundNumber === 1 && current.phase === 'pregame') entry.guide.sync(id, token);
      entry.waiting = false;
      entry.nextAt = this.now() + Math.min(650, entry.guide.nextReceiptDelay(id) ?? 650);
    } else if (payload.type === 'demo_pause') entry.paused = true;
    else if (payload.type === 'demo_resume') {
      entry.paused = false;
      entry.waiting = false;
      entry.error = '';
      entry.nextAt = this.now();
    } else {
      if (entry.accountId && ['player', 'judge'].includes(entry.mode) && ['settle_match', 'add_overtime'].includes(payload.type)) {
        throw new TournamentError('请完成三局教程流程后获得毕业认证', 409);
      }
      const current = entry.engine.getPrivateRoom(id);
      if (!Number.isSafeInteger(payload.revision) || payload.revision < 0 || payload.revision > current.revision) throw new TournamentError('演示操作版本无效', 409);
      const guide = entry.guide.sync(id, token);
      if (guide?.kind === 'refresh' && !['refresh_animal', 'confirm_draw_animal'].includes(payload.type)) {
        throw new TournamentError('请先使用动物卡上的刷新和准备就绪按钮完成练习', 409);
      }
      if (guide?.kind === 'refresh' && guide.step === 'refresh' && payload.type === 'confirm_draw_animal') {
        throw new TournamentError('请先点击“刷新动物”，体验刷新为小鹿后再准备就绪', 409);
      }
      if (['refresh_animal', 'confirm_draw_animal'].includes(payload.type) && entry.paused) throw new TournamentError('请先继续演示', 409);
      if (entry.mode === 'player' && current.roundNumber === 1 && payload.type === 'refresh_animal'
          && current.current.animalRefreshes?.some(receipt => receipt.playerId === entry.viewerPlayerId && receipt.operationId !== payload.operationId)) {
        throw new TournamentError('本次教程仅模拟一次刷新，请前往手动准备教学。', 409);
      }
      if (entry.mode === 'player' && payload.type === 'join') {
        if (current.phase !== 'lobby' || guide?.kind !== 'orientation' || guide.step !== 'seats'
            || entry.openingPlayerId || entry.filling) throw new TournamentError('你已入座或教程步骤已变化，请查看当前提示', 409);
        if (payload.seat == null) throw new TournamentError('请选择 1–8 的空座位');
        const joined = entry.controller.fillSeat(id, token, payload.seat);
        entry.viewerPlayerId = entry.openingPlayerId = entry.engine.demoOpeningPlayerId = joined.playerId;
        entry.taught.add(guideLesson(guide, current));
        entry.lastAction = '你已使用临时随机战网 ID 入座';
        entry.message = '点击“一键上人”，等待其他选手入座';
        entry.waiting = false;
        entry.guide.sync(id, token);
        return { room: this.snapshot(entry) };
      }
      if (entry.mode === 'player' && current.roundNumber === 1 && current.phase === 'pregame' && payload.type === 'start_game') {
        throw new TournamentError('请先完成赛前准备，在教程中点击“我已知晓”再继续', 409);
      }
      const stageTransition = ['advance', 'start_game', 'finish_game', 'prepare_settlement', 'confirm_settlement'].includes(payload.type)
        || payload.type === 'draw' && current.phase === 'lobby';
      const playerOrientation = entry.mode === 'player' && guide?.kind === 'orientation'
        && ['start', 'seats', 'fill', 'room-setup', 'draw', 'pregame-ready'].includes(guide.step);
      const judgeOnboarding = entry.mode === 'judge' && current.phase === 'lobby' && guide?.kind === 'orientation'
        && ['start', 'fill'].includes(guide.step);
      if (entry.mode === 'judge' && current.roundNumber === 1 && current.phase === 'draw'
          && payload.type === 'choose_god_role' && (guide?.kind !== 'god' || guide.step !== 'operate')) {
        throw new TournamentError('请先阅读上帝共生介绍，再点击“确认借用技能”', 409);
      }
      if ((playerOrientation || judgeOnboarding) && (stageTransition || ['draw', 'choose_god_role'].includes(payload.type))) {
        throw new TournamentError('请先按当前教程提示确认，再继续演示', 409);
      }
      const orientationAction = guide?.kind === 'orientation' && guide.actionType === payload.type;
      if (guide && stageTransition && !orientationAction) throw new TournamentError('请先看完当前演示引导，再确认进入下一阶段', 409);
      // Bot activity can happen between reading the UI and clicking approval.
      // Rebase within this private, single-operator room; all phase/skill checks
      // still run in the ordinary engine. Live tournament actions stay strict.
      const planned = demoAutomation(entry, current);
      const playerAction = entry.mode === 'player' && PLAYER_ACTIONS.has(payload.type);
      const playerId = entry.viewerPlayerId;
      const actorToken = playerAction ? entry.controller.botToken(current, playerId) : token;
      if (!actorToken) throw new TournamentError('请等待演示选手入座', 409);
      if (playerAction && ['pick', 'stage_draft', 'ban', 'request_skill'].includes(payload.type) && payload.playerId && payload.playerId !== playerId) throw new TournamentError('请操作当前引导的选手', 403);
      if (playerAction && payload.type === 'request_skill' && current.roundNumber === 1 && current.phase === 'playing'
          && current.players.find(player => player.id === playerId)?.number === 2 && current.current.picks[playerId] === 9) {
        const uses = entry.guide.rabbitUses(current, playerId), round = Number(payload.payload?.effectiveRound);
        if (!uses.length && round > 9) throw new TournamentError('本次教程会练习两次发动，第一次请选择第 2–9 回合，留出后续回合');
        if (uses.length === 1 && round <= Number(uses[0].payload.effectiveRound)) throw new TournamentError(`第二次生效回合须晚于第一次的第 ${uses[0].payload.effectiveRound} 回合`);
      }
      const result = entry.engine.action(id, actorToken, { ...payload, revision: current.revision });
      if (result.deleted) { this.rooms.delete(id); return { deleted: true, roomId: id }; }
      const taughtAction = planned?.payload?.type === payload.type ? planned.lesson : null;
      if (taughtAction) entry.taught.add(taughtAction);
      if (orientationAction) entry.taught.add(guideLesson(guide, current));
      if (guide?.kind === 'god' && payload.type === 'choose_god_role') {
        entry.taught.add(guideLesson(guide, current));
        entry.guide.sync(id, token);
        entry.guide.progress(entry.guide.states.get(id), entry.engine.getPrivateRoom(id));
      }
      if (playerAction && guide?.kind === 'player' && guide.step === 'operate' && payload.type === 'request_skill') {
        entry.taught.add(guideLesson(guide, current));
        const request = entry.engine.getPrivateRoom(id).current.skills.findLast(item => item.actorType !== 'god' && item.playerId === playerId && item.status !== 'rejected');
        entry.guide.playerSubmitted(id, token, request.id);
      }
      if (guide?.kind === 'settlement' && guide.step === 'adjustment' && payload.type === 'adjust'
          && payload.playerId === guide.playerId && Number(payload.value) === -3 && String(payload.note || '').trim()) entry.taught.add('settlement:adjustment');
      if (guide?.kind === 'draft' && (payload.type === 'confirm_pick_animal' && guide.manualPick && payload.ready !== false
          && (!guide.targetRoleId || Number(payload.expectedRoleId) === guide.targetRoleId)
          || payload.type === 'pick' && !guide.manualPick && (!guide.targetRoleId || Number(payload.roleId) === guide.targetRoleId)
          || payload.type === 'stage_draft' && payload.confirmed === true)) {
        entry.taught.add(guide.manualDraft ? 'draft:ban-pick' : guideLesson(guide.manualPick ? { ...guide, step: 'operate' } : guide, current));
        if (guide.manualPick) entry.taught.add(guideLesson(guide, current));
      }
      entry.guide.sync(id, token);
      entry.nextAt = this.now() + 450 + this.random(1051);
      entry.waiting = false;
    }
    return { room: this.snapshot(entry) };
  }

  close() { this.rooms.clear(); }
}
