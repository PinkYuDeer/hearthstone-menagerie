'use strict';

// The guide previews a bot's controls without ever replacing the visitor's
// session. Submissions use the private demo endpoint and its current step key.
window.ZooDemoGuide = class ZooDemoGuide {
  constructor({ onNext, onAuto }) {
    this.onNext = onNext;
    this.onAuto = onAuto;
    this.key = '';
    this.timers = [];
    this.autoTimer = null;
    this.drawGateTimer = null;
    this.refreshGateTimer = null;
    this.seatFocusRoom = null;
    this.highlight = null;
    this.pending = false;
    this.autoReviewNotices = new Set();
    this.noticeTimer = null;
    this.noticeVisible = false;
    this.panel = document.createElement('aside');
    this.panel.className = 'demo-guide';
    this.panel.setAttribute('aria-label', '赛事演示引导');
    this.panel.setAttribute('aria-live', 'polite');
    this.panel.hidden = true;
    this.dialog = document.createElement('dialog');
    this.dialog.className = 'skill-dialog demo-player-dialog';
    this.dialog.setAttribute('aria-labelledby', 'demo-player-title');
    document.body.append(this.panel, this.dialog);
    for (const surface of [this.panel, this.dialog]) surface.addEventListener('click', event => {
      const observerStep = event.target.closest('[data-demo-observer-step]');
      const observerPage = event.target.closest('[data-demo-observer-page]');
      const observerPause = event.target.closest('[data-demo-observer-pause]');
      if (event.target.closest('[data-demo-observer-toggle]')) {
        this.observerCollapsed = !this.observerCollapsed;
        this.syncObserver(this.room);
      }
      if (observerStep) void this.observerAction(() => this.env.observerStep(Number(observerStep.dataset.demoObserverStep)));
      if (observerPage) void this.observerAction(() => this.env.observerPage(Number(observerPage.dataset.demoObserverPage)));
      if (observerPause) void this.observerAction(() => this.room.demo.paused ? this.env.resume() : this.env.pause());
      if (event.target.closest('[data-demo-next]')) { if (this.automation && !this.automation.manual) void this.auto(this.automation.key); else void this.next(); }
      if (event.target.closest('[data-demo-fill]')) void this.fill();
      if (event.target.closest('[data-demo-skill-center]')) this.goToSkillCenter();
      if (event.target.closest('[data-demo-draft-confirm]')) this.goToDraftConfirmation();
      if (event.target.closest('[data-demo-refresh-control]')) this.goToRefreshControl();
      if (event.target.closest('[data-demo-pick-ready]')) this.goToCrowdReady();
      if (event.target.closest('[data-demo-resume]')) void this.env.resume();
      if (event.target.closest('[data-demo-pause-guide]')) void this.env.pause();
      if (event.target.closest('[data-demo-exit]')) void this.env.exit();
      if (event.target.closest('[data-demo-restart]')) void this.env.restart();
    });
    this.panel.addEventListener('change', event => {
      if (event.target.matches('[data-demo-observer-view]')) void this.observerAction(() => this.env.observerView(event.target.value));
      if (event.target.matches('[data-demo-observer-pick]')) void this.observerAction(() => this.env.observerPick(event.target.dataset.demoObserverPick, event.target.value));
    });
    // Escape pauses the preview rather than silently moving to another animal.
    this.dialog.addEventListener('cancel', event => { event.preventDefault(); });
  }

  later(callback, delay) { this.timers.push(setTimeout(callback, delay)); }
  clearTimers() { for (const timer of this.timers) clearTimeout(timer); this.timers = []; clearTimeout(this.autoTimer); this.autoTimer = null; clearTimeout(this.drawGateTimer); this.drawGateTimer = null; clearTimeout(this.refreshGateTimer); this.refreshGateTimer = null; }
  scheduleAuto(key, delay) { clearTimeout(this.autoTimer); this.autoTimer = setTimeout(() => { this.autoTimer = null; void this.auto(key); }, delay); }
  setPanel(markup) {
    if (this.panelMarkup === markup) return;
    const scroll = this.panel.scrollTop;
    this.panel.innerHTML = markup;
    this.panelMarkup = markup;
    this.panel.scrollTop = scroll;
  }
  escape(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
  tutorialVersionLabel(mode) {
    const version = this.room?.demo?.tutorialVersion || globalThis.ZooAccount?.account?.tutorialVersions?.[mode] || globalThis.ZooTutorialVersions?.TUTORIAL_VERSIONS?.[mode] || 1;
    return `V${version}`;
  }
  role(key) { return this.env.roles.find(role => role.id === key); }
  name(id) { return this.room.players.find(player => player.id === id)?.name || '上帝'; }
  phaseFor(animalKey) {
    if (['elephant', 'turtle', 'bear', 'panda', 'hedgehog'].includes(animalKey)) return '被动技能';
    const stages = this.env.skillStages(animalKey);
    return stages.includes('pre') ? '赛前技能' : stages.includes('during') ? '赛中技能' : '赛后技能';
  }

  sync(room, env) {
    this.env = env;
    this.room = room;
    let guide = room?.demo?.guide;
    const mode = room?.demo?.mode, automation = room?.demo?.automation;
    // Observer modes only render their controls. The backend owns their clock,
    // so polling cannot scroll the page, open consoles or simulate clicks.
    if (mode === 'auto' || mode === 'test') { this.syncObserver(room); return; }
    this.panel.classList.remove('demo-observer');
    this.automation = automation;
    // Completion has no backend guide or automation. Keep its final panel
    // visible before the normal null-guide branch clears the active lesson.
    if (room?.demo && room.phase === 'finished') {
      this.clear();
      if (mode === 'test') return;
      this.panel.hidden = false;
      this.panel.classList.remove('demo-guide-left');
      this.panel.classList.remove('demo-guide-overview');
      const graduation=room.demo.graduation;
      const certified=graduation?.id===(mode==='judge'?'judge_tutorial':'player_tutorial')&&!!graduation.earnedAt;
      const title=certified?graduation.title:mode==='judge'?'裁判教程已完成':'选手教程已完成';
      const reward=graduation?.refreshCoinReward;
      const rewardCopy=reward?.amount===5?`<br><strong>${reward.replayed?'新手毕业礼已领取':'新手毕业礼：获得 5 枚刷新币'}</strong>，账户现有 ${this.escape(reward.balance)} 枚。`:'';
      const copy=(certified?mode==='judge'?'毕业认证已保存，现在可以选择裁判身份。':'毕业认证已保存，前往大厅开启你的战局。':graduation?.pending?this.escape(graduation.message):'本次教程结束，可进入大厅或重新回顾。')+rewardCopy;
      this.setPanel(`<p class="eyebrow muted">${certified?'毕业认证':'教程完成'} · ${this.tutorialVersionLabel(mode)}</p><h3>${this.escape(title)}</h3><p class="demo-guide-copy">${copy}</p><div class="demo-guide-finish-actions"><button type="button" class="button gold small" data-demo-exit>进入大厅</button>${certified?'<a class="button outline small" href="/profile#achievements">查看成就</a>':''}<button type="button" class="button outline small" data-demo-restart>重新回顾</button></div>`);
      return;
    }
    if (mode === null) { this.clear(); return; }
    if (!guide && automation) guide = { key: automation.key, kind: automation.kind === 'judge' ? 'review' : automation.kind === 'stage' ? 'stage' : automation.payload?.type === 'choose_god_role' ? 'god' : 'player', step: 'operate', playerId: automation.playerId, number: room.players.find(player => player.id === automation.playerId)?.number, animalKey: automation.animalKey, requestId: automation.payload?.requestId, reportId: automation.payload?.reportId, payload: automation.payload?.payload || automation.payload, actionType: automation.payload?.type, waiting: automation.manual && automation.kind !== 'bot', detailed: !!automation.manual };
    // Pausing disables backend automation and can leave both projections null.
    // Keep a resume page before the missing-guide branch clears the lesson.
    if (room?.demo?.paused) { this.showPaused(guide); return; }
    if (!guide) { this.clear(); return; }
    this.panel.classList.toggle('demo-guide-attention', ['player', 'judge'].includes(mode) && guide.kind === 'orientation' && guide.step === 'start' && !room.demo.paused);
    this.panel.classList.toggle('demo-guide-draw', room.phase === 'draw');
    // Let all eight draw animations finish before moving the camera to God.
    const playerDrawGate = mode === 'player' && guide.kind === 'orientation' && guide.step === 'draw';
    if (room.phase === 'draw' && !room.demo.paused && env.drawIsRolling() && !playerDrawGate) {
      this.clear();
      if (mode === 'player') {
        this.panel.hidden = false;
        this.panel.classList.remove('demo-guide-left');
        this.setPanel(this.playerRoomSetupMarkup());
      }
      this.later(() => this.sync(this.room, this.env), Math.max(100, env.drawRemaining?.() || 650));
      return;
    }
    const changed = this.key !== guide.key;
    const continuingDraft = changed && (guide.manualDraft || guide.manualPick) && guide.kind === 'draft' && guide.step === 'operate'
      && (this.guide?.manualDraft || this.guide?.manualPick) && this.guide.kind === 'draft' && this.guide.playerId === guide.playerId;
    const automaticChanged = this.automationKey !== automation?.key;
    this.automationKey = automation?.key;
    this.guide = guide;
    if (changed) {
      this.clearTimers();
      this.clearTargetLesson();
      this.skillCenterKey = null;
      this.key = guide.key;
      this.pending = false;
      if (this.dialog.open) this.dialog.close();
      this.env.closePlayer?.();
      this.preview = null;
    }
    const entered = changed || this.wasPaused;
    this.wasPaused = false;
    if (mode === 'judge' && automation?.kind === 'judge' && !automation.manual && automation.fast && !this.autoReviewNotices.has(room.id)) {
      this.autoReviewNotices.add(room.id);
      let shown = false;
      try { shown = sessionStorage.getItem('zoo_demo_auto_review_notice') === room.id; } catch {}
      if (!shown) {
        try { sessionStorage.setItem('zoo_demo_auto_review_notice', room.id); } catch {}
        this.firstAutoReviewKey = automation.key;
        this.noticeVisible = true;
        clearTimeout(this.noticeTimer);
        this.noticeTimer = setTimeout(() => {
          this.noticeVisible = false;
          if (this.guide && this.room?.id === room.id && !this.room.demo.paused) this.setPanel(this.markup(this.guide));
        }, 6500);
      }
    }
    this.panel.hidden = mode === 'test';
    this.panel.classList.toggle('demo-guide-overview', guide.kind === 'draft' || guide.kind === 'orientation' && guide.step === 'round-three');
    this.setPanel(this.markup(guide));
    // Restore the same target's highlight after pause without moving the camera.
    this.focus(guide, changed && !continuingDraft);
    if (playerDrawGate && env.drawIsRolling() && !this.drawGateTimer) {
      this.drawGateTimer = setTimeout(() => {
        this.drawGateTimer = null;
        if (this.guide?.key === guide.key && !this.room?.demo?.paused) this.sync(this.room, this.env);
      }, Math.max(100, env.drawRemaining?.() || 650));
    }
    if (guide.kind === 'refresh' && this.refreshPracticeWaiting(guide) && !this.refreshGateTimer) {
      this.refreshGateTimer = setTimeout(() => {
        this.refreshGateTimer = null;
        if (this.guide?.key === guide.key && !this.room?.demo?.paused) this.sync(this.room, this.env);
      }, Math.max(1, guide.payload.revealUntil - Date.now() - (Number(room.demo.refreshCoins?.clockOffsetMs) || 0)));
    }
    const needsConsole = !['record_elimination', 'acknowledge_skill_collaboration'].includes(guide.actionType);
    if (guide.kind === 'player' && guide.step === 'operate' && needsConsole && !automation?.silent && (!mode || mode === 'auto')) {
      if (entered || !this.dialog.open && !this.preview?.dialog.open) this.openPlayer(guide);
    } else {
      if (this.dialog.open) this.dialog.close();
      this.env.closePlayer?.();
      this.preview = null;
    }
    if (mode) {
      if ((entered || automaticChanged) && automation && !automation.manual && !room.demo.paused) {
        const delay = this.playerReady() || ['orientation', 'elimination', 'settlement'].includes(guide.kind) ? 3500 : this.firstAutoReviewKey === automation.key ? 3200 : automation.fast ? this.preview?.dialog.open ? 650 : 280 : guide.kind === 'player' && guide.step === 'operate' && (this.dialog.open || this.preview?.dialog.open) ? 1100 + this.fields(guide.payload || {}).length * 380 : 1100;
        this.scheduleAuto(automation.key, delay);
      }
    } else if (entered && !guide.detailed && guide.kind !== 'god' && (guide.kind !== 'review' || !guide.waiting)) this.later(() => void this.next(), guide.step === 'operate' ? 3200 : 2000);
    if (entered && guide.kind === 'draft' && mode !== 'player' && !automation?.silent) this.previewDraft(guide);
    if (entered && guide.kind === 'god' && guide.step !== 'progress' && (mode !== 'judge' || guide.step === 'operate')) {
      this.later(() => {
        const select = document.querySelector('#god-role-form select[name="animalKey"]');
        if (select && this.guide?.key === guide.key) { select.value = String(guide.payload?.animalKey || guide.animalKey); select.classList.add('demo-filled'); }
      }, 850);
    }
    if (this.targetSkillLesson()) this.playerSkillOpened(document.querySelector('#skill-dialog[open] #skill-form'));
  }

  syncObserver(room) {
    if (this.guide || this.automation) this.clear();
    if (this.observerRoomId !== room.id) { this.pending = false; this.observerError = ''; this.observerRoomId = room.id; }
    this.guide = null;
    this.automation = null;
    this.clearTimers();
    this.panel.hidden = false;
    for (const name of ['demo-guide-attention', 'demo-guide-draw', 'demo-guide-left', 'demo-guide-overview']) this.panel.classList.remove(name);
    this.panel.classList.add('demo-observer');
    this.panel.classList.toggle('demo-observer-collapsed', !!this.observerCollapsed);
    this.setPanel(this.observerMarkup());
  }

  pausedMarkup() {
    return '<p class="eyebrow muted">教程暂停</p><h3>演示已暂停</h3><p class="demo-guide-copy">已停留在当前步骤。恢复后从这里继续。</p><button type="button" class="button gold small" data-demo-resume>恢复演示</button>';
  }

  showPaused(guide) {
    this.clearTimers();
    this.clearTargetLesson();
    clearTimeout(this.noticeTimer);
    this.noticeTimer = null;
    this.noticeVisible = false;
    if (guide) {
      if (this.key !== guide.key) { this.key = guide.key; this.pending = false; this.skillCenterKey = null; }
      this.guide = guide;
    }
    this.panel.hidden = false;
    this.panel.classList.remove('demo-guide-attention');
    this.setPanel(this.pausedMarkup());
    if (this.dialog.open) this.dialog.close();
    this.env.closePlayer?.();
    this.preview = null;
    this.removeHighlight();
    this.wasPaused = true;
  }

  observerMarkup() {
    const { mode, observer = {}, paused } = this.room.demo;
    const testing = mode === 'test', finished = this.room.phase === 'finished';
    const toggle = `<button type="button" class="button outline small" data-demo-observer-toggle aria-expanded="${!this.observerCollapsed}">${this.observerCollapsed ? '展开控制台' : '收起'}</button>`;
    if (this.observerCollapsed) return `<div class="demo-observer-heading"><span>${testing ? '测试视角' : '自动演示'}</span>${toggle}</div>`;
    const disabled = this.pending ? ' disabled' : '';
    const phase = ({ lobby: '选手入座', draw: '首局身份随机', ban: '先选再禁', pick: '一起选择', pregame: '赛前技能', playing: '游戏进行', postgame: '局后技能', settlement: '积分结算', finished: '比赛结束' })[this.room.phase] || '比赛流程';
    let html = `<div class="demo-observer-heading"><p class="eyebrow muted">${testing ? '测试视角' : '自动演示'}</p>${toggle}</div><h3>${paused && !finished ? '演示已暂停' : this.escape(phase)}</h3>`;
    if (paused && !finished) html += '<p class="demo-guide-copy">已停留在当前步骤。恢复后从这里继续。</p>';
    if (testing) {
      const view = observer.view || 'judge';
      html += `<label class="demo-observer-view">观察视角<select data-demo-observer-view${disabled}><option value="judge"${view === 'judge' ? ' selected' : ''}>裁判视角</option>${this.room.players.map(player => `<option value="${this.escape(player.id)}"${view === player.id ? ' selected' : ''}>${player.number ? `${player.number} 号 · ` : ''}${this.escape(player.name)}</option>`).join('')}</select></label>`;
      const button = (attr, direction, label, available) => `<button type="button" class="button outline small" ${attr}="${direction}"${this.pending || !available ? ' disabled' : ''}>${label}</button>`;
      html += `<div class="demo-observer-controls"><div class="demo-observer-pages">${button('data-demo-observer-page', -1, '上一页', observer.canPreviousPage)}<button type="button" class="button gold small" data-demo-observer-pause${this.pending || finished ? ' disabled' : ''}>${paused ? '自动演示' : '暂停'}</button>${button('data-demo-observer-page', 1, '下一页', !finished)}</div><div class="demo-observer-steps">${button('data-demo-observer-step', -1, `上一步 · ${this.escape(observer.previousLabel || '暂无操作')}`, observer.canPrevious)}${button('data-demo-observer-step', 1, `下一步 · ${this.escape(observer.nextLabel || '暂无操作')}`, !finished)}</div></div>`;
      if (observer.canChooseAnimals) {
        html += `<fieldset class="demo-observer-picks"${disabled}><legend>调整随机动物</legend>${this.room.players.map(player => {
          const pick = this.room.current?.picks?.[player.id], animalKey = pick?.animalKey || pick;
          return `<label><span>${player.number ? `${player.number} 号 · ` : ''}${this.escape(player.name)}</span><select data-demo-observer-pick="${this.escape(player.id)}"${disabled}><option value="" disabled${animalKey ? '' : ' selected'}>选择动物</option>${this.env.roles.map(role => `<option value="${Number(role.id)}"${Number(role.id) === animalKey ? ' selected' : ''}>${this.escape(role.name)}</option>`).join('')}</select></label>`;
        }).join('')}</fieldset>`;
      }
    } else {
      html += '<p class="demo-guide-copy">辅助裁判视角 · 每局动物随机产生</p>';
      if (!finished) html += `<button type="button" class="button gold small" data-demo-observer-pause${disabled}>${paused ? '恢复演示' : '暂停'}</button>`;
    }
    if (finished) html += '<p class="demo-guide-copy">本次演示结束。</p><div class="demo-guide-finish-actions"><button type="button" class="button gold small" data-demo-exit>进入大厅</button><button type="button" class="button outline small" data-demo-restart>重新回顾</button></div>';
    if (this.observerError) html += `<p class="demo-observer-error" role="alert">${this.escape(this.observerError)}</p>`;
    return html;
  }

  async observerAction(operation) {
    if (this.pending || !['auto', 'test'].includes(this.room?.demo?.mode)) return;
    this.pending = true;
    this.observerError = '';
    this.setPanel(this.observerMarkup());
    try { await operation(); }
    catch (error) { this.observerError = error.message || '操作未完成，请重试'; }
    finally {
      this.pending = false;
      if (['auto', 'test'].includes(this.room?.demo?.mode)) this.setPanel(this.observerMarkup());
    }
  }

  markup(guide) {
    const role = this.role(guide.animalKey), animal = this.escape(role?.name || '动物技能');
    const number = guide.number ? `${guide.number} 号 · ` : '';
    const secondRabbit = this.room.demo.mode === 'player' && guide.animalKey === 'rabbit' && guide.skillUseNumber === 2;
    let title, copy, button = '继续演示', waiting = !!guide.waiting;
    if (guide.kind === 'refresh') return this.refreshPracticeMarkup(guide);
    if (['orientation', 'receipt', 'elimination'].includes(guide.kind)) return this.milestoneMarkup(guide);
    if (this.quietProgress()) return this.firstPregameLesson() ? this.lessonProgressMarkup(guide) : this.participantProgressMarkup(guide);
    if (guide.kind !== 'settlement' && this.room.demo.mode && (this.room.demo.mode === 'auto' || this.automation && !this.automation.manual)) {
      const label = guide.actionType === 'record_elimination' ? '登记出局' : ['review', 'god'].includes(guide.kind) ? '裁判确认' : ['stage', 'progress'].includes(guide.kind) ? '继续流程' : '选手操作';
      return `<p class="eyebrow muted">${this.automation?.fast ? '已学过的流程 · 快速进行' : '流程演示'}</p><h3>${label}</h3><p class="demo-guide-copy">${guide.playerId ? this.escape(this.name(guide.playerId))+' · ' : ''}${this.escape(role?.name || ({ draw: '抽签', ban: '选角与禁用', pick: '选择动物', pregame: '赛前准备', playing: '游戏进行', postgame: '局后技能', settlement: '积分结算' })[this.room.phase] || '')}</p><ol class="demo-guide-journey">${['选手操作', '裁判确认', '继续'].map(text => `<li class="${text === label || text === '继续' && label === '继续流程' ? 'current' : ''}">${text}</li>`).join('')}</ol><button type="button" class="button outline small" data-demo-pause-guide>暂停演示</button>`;
    }
    if (guide.kind === 'settlement') {
      const adjustmentOpen = !!document.querySelector(`.adjust-form[data-player="${guide.playerId}"]`);
      const review = guide.step === 'adjustment-review';
      title = guide.step === 'overview' ? '第二局结算 · 先看积分' : guide.step === 'skill-details' ? '第二局结算 · 查看技能发动详情' : guide.step === 'details' ? '结算 · 检查积分明细' : review ? '修正已保存 · 核对本局积分' : adjustmentOpen ? '裁判修正 · 登记违规扣分' : '裁判修正 · 展开编辑';
      copy = guide.step === 'overview' ? '第二局结束，先在上方查看本局积分与累计成绩。点击“前往技能详情”，再到下方的“本局技能公开记录”，逐个查看动物技能的目标、回合与裁定。'
        : guide.step === 'skill-details' ? '下方的“本局技能公开记录”展示每个动物本局的技能发动详情，包括选择的目标、申报回合和裁定结果。可以逐项查看；点击“我已知晓”后，再进入第三局。'
        : guide.step === 'details' ? '首局结束，展开分数详情，查看名次积分、技能加减分与裁判修正。每一条都有记录和来源，本局积分也会计入总积分榜。'
        : review ? `「${this.escape(this.name(guide.playerId))}」的“违规一次”修正已保存为 -3 分。核对该行更新后的“本局积分”；总积分榜也已同步更新。确认无误后，再前往确认结算，保存本局成绩。`
        : !adjustmentOpen ? '先点击积分明细右上角高亮的“裁判修正”，展开修正列，再练习登记一次违规。'
        : `本次练习为「${this.escape(this.name(guide.playerId))}」登记一次违规：在裁判修正中填写 -3，说明填写“违规一次”，再点击该行的“保存”。填写的是累计修正值：两次违规填 -6；重复保存不会再次扣分。`;
      if (['details', 'skill-details'].includes(guide.step)) copy += ' 下方“本局补充事实明细”使用正式控件，选手可补充真实击杀、实际扣血和扣甲。待核对内容仅本人和裁判可见；更正后重新核对，确认后公开并保留历史。事实补充与核对本身不改变积分，影响技能时仍须完成对应领域登记。';
      button = guide.step === 'overview' ? '前往技能详情' : guide.step === 'skill-details' ? '我已知晓' : review ? '我已知晓，前往确认结算' : guide.step === 'details' ? ['player', 'auto'].includes(this.room.demo.mode) ? '明细已查看，继续' : '明细已核对，练习修正' : adjustmentOpen ? '请在高亮表单中保存修正' : '请点击高亮的裁判修正';
      waiting = guide.step === 'adjustment';
    } else if (guide.kind === 'god') {
      title = '上帝共生 · 先选择借用动物';
      copy = `上帝借用未禁用的动物技能；除臭鼬外，不可与选手重复。本次演示借用「${animal}」。首局第 8 回合开始时自动绑定完整八人排名末位，包含已淘汰选手，第 9 回合起生效。`;
      button = '确认演示中的借用选择';
      if (this.room.demo.mode === 'judge') {
        const introduction = guide.step === 'intro';
        title = introduction ? '上帝共生 · 借用与共生' : '上帝共生 · 确认借用臭鼬';
        copy = introduction ? '抽签结束后，上帝需要选择借用的动物。第一局第 8 回合开始时，服务器自动与完整八人排名的最后一名共生，包含已淘汰选手；之后每局赛前与累计总积分最后一名共生。首局借用技能从第 9 回合起生效。'
          : '本次演示借用臭鼬。选单已为你选择臭鼬，点击黄色闪烁的“确认借用技能”。正式比赛中可自行选择可借用的动物。';
        waiting = !introduction;
        button = introduction ? '我已知晓' : '请点击高亮的确认借用技能';
      }
    } else if (guide.kind === 'stage') {
      const settlement = guide.actionType === 'confirm_settlement', final = this.room.roundNumber >= this.room.plannedRounds;
      title = settlement ? final ? '最终确认 · 揭晓胜利者' : '确认本局积分，进入下一局' : this.room.demo.mode === 'test' ? '由你切换到下一阶段' : '确认进度，继续比赛';
      copy = settlement ? `检查积分明细与裁判修正后，点击高亮的“${final ? '确认结算，揭晓胜利者' : '确认结算，进入下一局'}”。${final ? '本次比赛将保存总积分并公布排名。' : '本局成绩将保存，随后进入下一局选角。'}` : '核对当前阶段已经完成，再点击页面中的确认按钮继续。相同阶段的操作学过一次后，会快速自动完成。';
      waiting = true;
      button = '点击高亮的阶段确认按钮';
    } else if (guide.kind === 'draft') {
      const handoff = this.room.current.banOrder?.indexOf(guide.playerId) === this.room.current.banOrder?.length - 1
        ? '进入其余五人的选角' : '交给下一位选手';
      title = guide.actionType === 'stage_draft' ? '第二局起 · 先选再禁' : '其余选手一起选择';
      const draftInput = '<span class="draft-pointer-hint">电脑左键禁用动物，右键选择。</span><span class="draft-touch-hint">点击卡片左下角“禁用”按钮禁用，点击其他空白区域选择。</span>';
      copy = guide.actionType === 'stage_draft' ? '第八名先选一禁一，第七名选一禁二，第六名选一禁三。'+draftInput+'选齐后确认。接下来模拟一次选择与禁用。' : '剩余五名选手从可用动物中同时选择。选中动物后还需点击“准备就绪”，裁判再确认进入赛前准备。';
      if (this.room.demo.mode !== 'player') copy += ` 本次选择「${this.escape(this.role(guide.payload?.animalKey)?.name)}」${guide.payload?.roles?.length ? '，禁用「' + guide.payload.roles.map(id => this.escape(this.role(id)?.name)).join('、') + '」' : ''}。`;
      button = '模拟选择并确认';
      if (this.room.demo.mode === 'player') {
        const ownTurn = !this.room.demo.viewerPlayerId || guide.playerId === this.room.demo.viewerPlayerId;
        waiting = ownTurn;
        button = ownTurn ? '在高亮位置选择并确认' : '我已知晓';
        if (!ownTurn) copy = '其他选手正在选择与禁用，完成后会轮到下一人。你的选择需要手动完成，轮到时会高亮提示。';
        else if (guide.actionType === 'stage_draft') {
          const count = Math.max(1, (this.room.current.banOrder?.indexOf(guide.playerId) ?? -1) + 1);
          if (guide.step === 'intro') {
            copy = '第八名先选一禁一，第七名选一禁二，第六名选一禁三。现在切换到累计积分第八名的视角练习。'+draftInput+`本次由你手动选择一个动物，并禁用 ${count} 个其他动物，确认后${handoff}。`;
            button = '我已知晓';
            waiting = false;
          } else copy = `请手动选择一个动物，并禁用 ${count} 个其他动物。`+draftInput+'选齐后会引导你确认。';
        } else if (guide.manualPick) {
          const priority = guide.selectionPractice === 'shared-priority';
          const roleName = this.escape(this.role(guide.targetAnimalKey)?.name || '该动物');
          title = priority ? '众选 · 排名较低者优先' : guide.selectionPractice === 'shared-first' ? '众选 · 先体验第一名选择' : '轮到你选择动物';
          copy = priority
            ? `现在切换到累计积分第五名的视角。第一名「${this.escape(this.name(guide.sourcePlayerId))}」刚选择了「${roleName}」。众选中，排名较低的选手有优先选择权：请手动选择高亮的「${roleName}」，体验同一动物如何按排名分配。`
            : guide.selectionPractice === 'shared-first'
              ? '现在切换到累计积分第一名的视角。其余五名选手一起选择动物；请手动选择一个可用动物并准备就绪，接着再体验第五名的优先选择权。'
              : '从可用动物中手动选择一个。其他选手会自动完成自己的选择。';
          if (guide.step === 'intro') {
            button = '我已知晓';
            waiting = false;
          } else if (guide.step === 'ready') {
            title = '众选 · 手动准备就绪';
            copy = '刚才只是临时选择动物，可以翻面查看技能或继续改选。决定后，点击上方“等待确认”进度条右侧的“准备就绪”。准备后仍可取消；更换动物或被优先选手抢选时，也会取消就绪。';
          } else copy += priority ? '点击卡片上的“选择”；如果先选了其他动物，仍可改为这个动物。选好后还需准备就绪。' : '点击卡片上的“选择”暂选动物，查看技能后再准备就绪。';
        }
      }
      if (this.draftReady(guide)) copy = `动物选择与禁用已选齐。点击“前往确认”找到黄色闪烁的“确认选择与禁用”按钮，再点击它锁定本次选择并${handoff}。确认前仍可调整。`;
    } else if (guide.kind === 'progress') {
      title = '看上方的进度提示';
      copy = guide.playerId ? `「${this.escape(this.name(guide.playerId))}」的${animal}当前状态已同步。这里显示仍在等待谁发动、谁确认，以及何时可以进入下一阶段。` : '借用动物已确认。身份揭晓后，由你点击确认，进入赛前准备。';
      button = '了解了，继续';
      if (this.room.demo.mode === 'player' && guide.actionType === 'request_skill') {
        copy = '你的技能已提交并确认。进度条显示仍在等待谁发动或确认；等待它走满后，才可以开始游戏。后续会静默同步其他玩家的操作。';
        button = '了解了，等待其他玩家';
      }
    } else if (guide.kind === 'review') {
      const request = this.room.current.skills.find(item => item.id === guide.requestId);
      const automatic = request?.automatic && request?.status === 'approved' && request?.automaticReason !== 'entry_execution';
      title = `${number}裁判确认`;
      copy = guide.actionType === 'bind_god' ? '真实房间在首局第 8 回合开始时，由服务器根据完整八人排名自动绑定最后一名作为共生者，包含已淘汰选手，无需主动确认。缺少可靠证据时才由裁判补录。本演示没有真实采集，请在高亮的正式选单中选择完整八人末位，再补录共生；技能仍从第 9 回合起生效。'
        : guide.actionType === 'set_elimination_round' ? '补录这名选手实际出局的回合，用来核对共生能力的生效时间。'
        : guide.reportId ? '选手已登记战斗事实。核对作用人、回合和结果后，点击高亮的确认按钮。'
        : automatic ? '这项技能只影响结算，系统已自动确认。裁判仍可在这里查看选手的选择。' : request?.status === 'pending' ? '请在高亮的裁判确认区核对选手的选择，再点击确认收到；相关模拟选手会自动确认通知。' : request?.autoAccepted && !request.collaboration?.completedAt ? '这项技能无需裁判确认，申报后已直接通知全场（包括裁判）。全部确认收到后提醒自动消失；也可以点击“确认全部已知晓”。' : request?.collaboration?.autoCompleteOnAcknowledgement ? request.collaboration.completedAt ? '相关选手已全部确认收到，通知已自动完成。' : '相关选手已收到通知。在协作台查看确认名单，全部确认收到后自动完成。' : '相关选手已收到通知。技能实际生效后，点击确认完成。';
      waiting = request?.status === 'pending' || !!guide.waiting;
      button = waiting ? '等待你在确认区处理' : '查看进度';
      if (this.room.demo.mode === 'judge' && guide.animalKey === 'viper' && guide.step === 'viper-live') {
        title = '蝮蛇 · 留心指定回合的实时名次';
        copy = '蝮蛇的回合与名次声明会自动收录。真实房间有完整回合开始榜位时会自动补全中毒目标；待登记区选手仅看本人，裁判可看全员。缺少可靠证据时仍需手动确认。本演示没有真实采集，请留心声明回合开始时的场上名次，再按实际情况填写中毒选手。';
        waiting = false;
        button = '我已知晓';
      } else if (this.room.demo.mode === 'judge' && guide.actionType === 'confirm_viper_target') {
        title = '蝮蛇 · 按实际情况填写中毒对象';
        copy = `核对第 ${Number(request?.payload?.gameRound || 0)} 回合开始时的场上第 ${Number(request?.payload?.targetRank || 0)} 名。点击高亮的“确认毒液目标”，在选单中选择当时实际对应的选手并确认。本演示不接收真实采集；真实房间缺少完整榜位时也保留此手动确认流程。可信血量、护甲、入血和击杀会自动登记，未知与冲突由裁判核对。`;
        waiting = true;
      } else if (this.judgePregameLesson() && guide.animalKey === 'deer' && guide.step === 'automatic') {
        title = '小鹿 · 技能自动确认';
        copy = '小鹿已提交技能选择。此类技能只影响积分结算，系统会自动确认，裁判无需再次点击批准。你仍可在裁判确认台查看目标与申报内容。';
        waiting = false;
        button = '我已知晓';
      } else if (this.judgePregameLesson() && guide.animalKey === 'pangolin') {
        const introduction = guide.step === 'intro';
        title = introduction ? '穿山甲 · 自动通知全场' : '穿山甲 · 等待全场确认收到';
        copy = introduction ? '穿山甲进入对局自动申报并立即生效，无需裁判确认：系统已直接通知全场（包括裁判），前两回合其他选手不能上怪。相关选手确认收到后，你的提醒自动消失；也可以点击“确认全部已知晓”结束提醒。'
          : guide.waiting ? '相关选手正在确认收到，可以在此查看确认名单；全部收到后，提醒自动消失，赛前准备进度同步更新。'
          : '相关选手已全部确认收到，通知已自动完成。';
        waiting = !introduction && !!guide.waiting;
        button = introduction ? '查看确认名单' : waiting ? '等待选手确认收到' : '我已知晓';
      }
    } else {
      title = `${number}${animal} · ${secondRabbit ? '第二次发动' : guide.step === 'operate' && guide.actionType === 'request_skill' ? '发动技能' : this.phaseFor(guide.animalKey)}`;
      const passive = this.phaseFor(guide.animalKey) === '被动技能';
      copy = guide.step === 'operate' ? this.room.demo.mode === 'player' ? '点击高亮的“发起技能”，在正式技能表单中选择目标或回合，再提交。裁判会自动确认，申请状态在原位置同步。' : '打开该选手的技能页面，填写目标或回合。提交后回到裁判确认位置。' : secondRabbit ? '在战斗阶段提前申报：真实房间按伴侣回合校验，默认下一回合，也可选择更后回合；教程使用独立模拟回合。接下来填写第二次的声明回合。' : this.escape(guide.detailed ? role?.rules || role?.brief : role?.brief || role?.rules);
      if (guide.step !== 'operate') {
        const stage = { pregame: 'pre', playing: 'during', postgame: 'post' }[this.room.phase];
        const available = this.env.skillStages(guide.animalKey).includes(stage) && !passive;
        const executing = this.room.phase === 'playing' && this.room.current.skills.find(request => request.playerId === guide.playerId && request.actorType !== 'god' && request.status === 'approved' && request.collaboration?.mode === 'two_step' && !request.collaboration.completedAt);
        copy += executing ? executing.collaboration.autoCompleteOnAcknowledgement ? ' 已通知相关选手。在协作台查看等待确认和已确认名单，全部确认收到后自动完成。' : ' 赛前已确认收到并通知选手。现在请裁判在技能实际生效后，确认执行完成。' : passive ? ' 无需发起申请，进入对局后自动生效。' : !available ? ` 本阶段先认识技能，等到${this.phaseFor(guide.animalKey).replace('技能', '')}时再演示发动。` : this.room.demo.mode === 'player' ? ' 接下来前往该角色的技能协作台。' : ' 接下来打开该选手的操作台演示发动。';
        button = executing ? executing.collaboration.autoCompleteOnAcknowledgement ? '查看通知确认情况' : '查看裁判执行确认' : available ? this.room.demo.mode === 'player' ? '前往技能协作台' : '打开模拟选手操作台' : '继续介绍';
      }
    }
    const current = guide.kind === 'review' ? 1 : guide.kind === 'progress' ? 2 : 0;
    const journey = ['god', 'settlement'].includes(guide.kind) ? '' : `<ol class="demo-guide-journey">${['选手操作', '裁判确认', '进度提示'].map((label, index) => `<li class="${index === current ? 'current' : index < current ? 'done' : ''}"><span>${index + 1}</span>${label}</li>`).join('')}</ol>`;
    const operation = guide.kind === 'player' && guide.step === 'operate';
    const goToSkill = operation && this.activeSkillLesson() && this.skillCenterKey !== guide.key ? '<button type="button" class="button gold small" data-demo-skill-center>前往技能协作台</button>' : '';
    const draftConfirm = this.draftReady(guide) ? '<button type="button" class="button gold small" data-demo-draft-confirm>前往确认</button>' : '';
    const crowdReady = this.room.demo.mode === 'player' && guide.kind === 'draft' && guide.manualPick && guide.step === 'ready' ? '<button type="button" class="button gold small" data-demo-pick-ready>前往准备就绪</button>' : '';
    const note = guide.kind === 'settlement' ? '核对本局积分后，裁判确认结算并继续比赛。' : secondRabbit ? '裁判会自动确认，其他选手会在 2 秒内陆续随机确认收到。' : this.room.demo.mode === 'player' ? '裁判确认会自动进行，同类操作只引导一次。' : '学过的流程会快速自动进行。';
    const timing = this.firstPregameLesson() && guide.kind === 'player' && guide.step === 'intro' ? `<p class="demo-guide-copy">${this.pregameTimingCopy(guide.animalKey)}</p>` : '';
    const perspective = secondRabbit ? `<p class="demo-guide-copy">兔子每局有两次发动机会。第一次在第 ${Number(guide.previousEffectiveRound)} 回合生效，本次的声明回合至少填第 ${Number(guide.previousEffectiveRound)} 回合，技能在它的下一回合生效。</p>` : this.activeSkillLesson() && guide.animalKey === 'rabbit' ? '<p class="demo-guide-copy">现在切换到 2 号选手（兔子）的视角，学习局中技能。表单里的“声明回合”填你申报时所在的游戏回合，教程中填 1–8 之间任一回合即可，技能在下一回合生效。</p>' : '';
    const nativeGod = guide.kind === 'god' && this.room.demo.mode === 'judge' && guide.step === 'operate';
    const nativeDraft = this.room.demo.mode === 'player' && guide.kind === 'draft' && (guide.actionType === 'stage_draft' || guide.manualPick)
      && ['operate', 'ready'].includes(guide.step) && (!this.room.demo.viewerPlayerId || guide.playerId === this.room.demo.viewerPlayerId);
    const nativeViper = this.room.demo.mode === 'judge' && guide.actionType === 'confirm_viper_target';
    return `<p class="eyebrow muted">${guide.detailed ? '一步一步认识比赛' : '当前操作引导'}</p><h3>${title}</h3>${timing}${perspective}<p class="demo-guide-copy">${copy}</p>${journey}${goToSkill}${draftConfirm || crowdReady || (operation || nativeGod || nativeDraft || nativeViper ? '' : `<button type="button" class="button ${waiting ? 'outline' : 'gold'} small" data-demo-next ${waiting || this.pending ? 'disabled' : ''}>${button}</button>`)}<p class="demo-guide-note">${note}</p>`;
  }

  playerReady() { return this.room?.demo?.mode === 'player' && this.room.phase === 'pregame' && this.room.roundNumber === 1 && this.guide?.kind === 'orientation' && this.guide.step === 'pregame-ready'; }
  judgePregameLesson() { return this.room?.demo?.mode === 'judge' && this.room.phase === 'pregame' && this.room.roundNumber === 1; }

  activeSkillLesson() { return this.room?.demo?.mode === 'player' && this.room.roundNumber === 1 && this.guide?.kind === 'player' && this.guide.step === 'operate' && this.guide.number === 2 && this.env.skillStages(this.guide.animalKey).includes('during') && this.automation?.manual; }

  targetSkillLesson() { return this.room?.demo?.mode === 'player' && this.room.phase === 'pregame' && this.room.roundNumber === 1 && this.guide?.kind === 'player' && this.guide.step === 'operate' && this.guide.number === 1 && this.env.skillStages(this.guide.animalKey).includes('pre'); }

  goToSkillCenter() {
    if (!this.activeSkillLesson() || this.room.demo.paused) return;
    this.skillCenterKey = this.guide.key;
    this.setPanel(this.markup(this.guide));
    this.focus(this.guide, true);
  }

  goToRefreshControl() {
    if (this.guide?.kind !== 'refresh' || this.room?.demo?.paused || this.pending || this.refreshPracticeWaiting(this.guide)) return;
    const button = this.target(this.guide);
    if (!button || button.disabled) return;
    this.focus(this.guide, false);
    button.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
    button.focus?.({ preventScroll: true });
  }

  goToCrowdReady() {
    if (this.room?.demo?.mode !== 'player' || this.guide?.kind !== 'draft' || !this.guide.manualPick || this.guide.step !== 'ready' || this.room.demo.paused || this.pending) return;
    const button = this.target(this.guide);
    if (!button || button.disabled) return;
    this.focus(this.guide, false);
    button.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
    button.focus?.({ preventScroll: true });
  }

  draftReady(guide = this.guide) {
    if (this.room?.demo?.mode !== 'player' || this.room.phase !== 'ban' || guide?.kind !== 'draft' || guide.actionType !== 'stage_draft' || !['intro', 'operate'].includes(guide.step)) return false;
    if (this.room.demo.viewerPlayerId && guide.playerId !== this.room.demo.viewerPlayerId) return false;
    const current = this.room.current, playerId = guide.playerId;
    const index = current.banOrder?.indexOf(playerId) ?? -1;
    return index >= 0 && current.draftTurnId === playerId && !current.banConfirmed?.[playerId]
      && !!current.picks?.[playerId] && current.bans?.[playerId]?.length === index + 1;
  }

  goToDraftConfirmation() {
    if (!this.draftReady() || this.room.demo.paused || this.pending) return;
    const button = this.target(this.guide);
    if (!button || button.disabled) return;
    this.focus(this.guide, false);
    button.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
    button.focus?.({ preventScroll: true });
  }

  clearTargetLesson() {
    this.targetLesson?.random.classList.remove('demo-skill-control');
    this.targetLesson?.submit.classList.remove('demo-skill-control');
    this.targetLesson?.help.remove();
    this.targetLesson = null;
  }

  playerSkillOpened(form) {
    // The rabbit lesson practises a second use in a later round: its declaration round starts at the first use's effect round.
    const previous = Number(this.guide?.previousEffectiveRound);
    if (this.room?.demo?.mode === 'player' && this.guide?.skillUseNumber === 2 && previous && form?.id === 'skill-form' && form.elements.gameRound) {
      form.elements.gameRound.min = String(previous);
      if (Number(form.elements.gameRound.value) < previous) form.elements.gameRound.value = '';
    }
    if (!this.targetSkillLesson() || this.room.demo.paused || form?.id !== 'skill-form' || form.dataset.effectiveRole !== this.guide.animalKey || form.dataset.actorType !== 'player') return;
    if (this.targetLesson?.form === form) return;
    const select = form.querySelector('select[name="targetId"]');
    const random = select?.closest('.player-select-control')?.querySelector('[data-action="random-player"]'), submit = form.querySelector('button[type="submit"]'), body = form.querySelector('.dialog-body');
    if (!random || !submit || !body) return;
    this.clearTargetLesson();
    body.insertAdjacentHTML('afterbegin', '<div class="demo-target-guidance" data-demo-target-guidance role="status"><strong>选择技能目标</strong><p>技能目标通常可以自己在下拉表单抉择对谁发动，不过本次随机一个就可以。</p><p data-demo-target-status>点击黄色闪烁的“随机”按钮。</p></div>');
    const help = form.querySelector('[data-demo-target-guidance]');
    this.targetLesson = { form, select, random, submit, help, key: this.guide.key };
    random.classList.add('demo-skill-control');
    form.closest('dialog')?.addEventListener('close', () => { if (this.targetLesson?.form === form) this.clearTargetLesson(); }, { once: true });
  }

  playerTargetChosen(select) {
    const lesson = this.targetLesson;
    if (!this.targetSkillLesson() || this.room.demo.paused || !lesson || lesson.select !== select || lesson.key !== this.guide.key || !select.value) return;
    lesson.random.classList.remove('demo-skill-control');
    lesson.submit.classList.add('demo-skill-control');
    lesson.help.querySelector('[data-demo-target-status]').textContent = '目标已选择，点击黄色闪烁的“提交技能申请”，等待裁判确认。';
    const dialogBounds = lesson.form.closest('dialog')?.getBoundingClientRect(), buttonBounds = lesson.submit.getBoundingClientRect();
    if (dialogBounds && (buttonBounds.bottom > dialogBounds.bottom || buttonBounds.top < dialogBounds.top)) {
      lesson.submit.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' });
    }
  }

  firstPregameLesson() { return this.room?.demo?.mode === 'player' && this.room.phase === 'pregame' && this.room.roundNumber === 1 && this.guide?.number >= 1 && this.guide.number <= 4 && ['player', 'review', 'progress'].includes(this.guide.kind); }

  pregameTimingCopy(animalKey) {
    const timing = this.phaseFor(animalKey);
    return timing === '赛前技能' ? '这是赛前发动的技能，需要选手操作、裁判确认。' : `这是${timing.replace('赛中', '局中')}，此时无需发动。`;
  }

  lessonProgressMarkup(guide) {
    const role = this.role(guide.animalKey);
    const status = guide.kind === 'review' ? '技能已提交，等待裁判确认与相关选手确认收到。' : guide.kind === 'player' && guide.step === 'operate' ? '模拟选手正在完成技能操作，随后由裁判自动确认。' : guide.actionType === 'request_skill' ? '技能状态已同步，接下来继续认识其他类型的技能。' : '当前阶段无需发动，接下来继续认识其他类型的技能。';
    return `<p class="eyebrow muted">四类技能讲解 · ${guide.number} / 4</p><h3>${guide.number} 号 · ${this.escape(role?.name || '动物技能')} · ${this.phaseFor(guide.animalKey)}</h3><p class="demo-guide-copy">${this.pregameTimingCopy(guide.animalKey)}</p><p class="demo-guide-copy">${status}</p><button type="button" class="button outline small" data-demo-pause-guide>暂停演示</button>`;
  }

  quietProgress() { return !!this.automation?.silent || ['judge', 'player'].includes(this.room?.demo?.mode) && !this.automation?.manual && !this.playerReady() && !['orientation', 'receipt', 'elimination', 'refresh'].includes(this.guide?.kind); }

  refreshPracticeWaiting(guide) { return guide.kind === 'refresh' && guide.step === 'ready' && Date.now() + (Number(this.room?.demo?.refreshCoins?.clockOffsetMs) || 0) < Number(guide.payload?.revealUntil); }

  refreshPracticeMarkup(guide) {
    const ready = guide.step === 'ready', revealing = this.refreshPracticeWaiting(guide);
    const animal = this.escape(this.role(guide.animalKey)?.name || '随机动物');
    const title = ready ? '刷新后，确认准备就绪' : '首局抽签 · 练习刷新动物';
    const copy = ready ? '新动物会直接在你的席位揭晓，所有人可见。揭晓后，点击就绪人数右侧的“准备就绪”。进入赛前准备前仍可取消准备。' : '点击角色区右上角的“刷新动物”，在确认弹窗中完成一次刷新。正式比赛消耗 1 枚刷新币，每局最多刷新 5 次。';
    const status = revealing ? '正在席位上揭晓小鹿…' : ready ? `当前动物：${animal}` : `本次抽到${animal}，试着刷新为小鹿。`;
    return `<p class="eyebrow muted">选手教程 · 模拟练习</p><h3>${title}</h3><p class="demo-guide-copy">${copy}</p><p class="demo-guide-copy" role="status"><strong>${status}</strong></p><button type="button" class="button gold small" data-demo-refresh-control ${this.pending || revealing ? 'disabled' : ''}>${ready ? '前往手动准备' : '前往刷新动物'}</button><p class="demo-guide-note"><strong>本次模拟不扣除账户刷新币。</strong><br>首次完成选手教程，赠送 5 枚刷新币。</p>`;
  }

  selectionPreviewCopy() {
    return ['入座后先显示房间成员、伴侣连接与炉石组队名单（房主、已加入、正在加入；未识别 # 编号时显示游戏内名字，裁判另见双人分数），进入酒馆对局后切换为对局实时信息。英雄候选显示在所属选手栏位右侧，至少展示 10 秒后再显示已选结果；饰品、黑暗之赐、英雄任务等候选始终优先放在本行右上方的半透明毛玻璃浮层中；空间不足时叠加并换行，原信息保持可见。饰品与黑暗之赐候选至少展示 5 秒后再显示结果。选择面板也会展示芬利的英雄技能与大帝的任务奖励候选，同样至少展示 5 秒后再显示结果。结果展示 5 秒后收起，栏位保留。', '点击候选卡上的“查看英雄技能”或“查看详情”可展开说明；也可以用键盘聚焦后按 Enter 展开。选手选择自己的英雄后，才可看到其他选手已选的英雄、生命与护甲；选择之前只显示本人的游戏信息。英雄已选择时，接入伴侣和补全座位均在右侧显示已观测的技能；鼠标悬浮或键盘聚焦技能可查看详情。锁定英雄会标明锁定，并按实际可选数量显示；状态未知时不推断是否解锁礼遇。同生命加护甲时按已观测的游戏内榜位排列。实际选择仍需回到炉石游戏内完成，网页只显示已观测的候选与确认结果。同步时保留卡片与展开状态。', '悬停或聚焦选手英雄可查看战斗记录。随从类型同时保留已知回合的开战观测与游戏摘要；游戏摘要会注明观测时间和所属回合未定，混编不显示数量。摘要来源不一致时显示待核对，不用于技能自动计分。', this.room.demo.mode === 'judge' ? '裁判按各人的栏位核对已验证选手的候选与选择结果；已连接但候选尚未到达的选手显示等待状态。其他选手只能查看本人候选。铸币上限也只向本人和裁判显示，可靠的本人终局值自动用于成就判定；缺证时在完赛登记中核对。当前教学使用独立模拟数据，不扣除真实账户资产。' : '你的饰品、黑暗之赐等候选显示在自己的栏位，只向本人和裁判展示。铸币上限显示在本人栏位，可靠终局值自动用于成就判定，其他选手看不到具体上限。当前教学使用独立模拟数据，不扣除真实账户资产。'];
  }

  milestoneMarkup(guide) {
    let title, copy, note = '', button = '我已知晓', waiting = !!guide.waiting;
    const judge = this.room.demo.mode === 'judge';
    if (guide.kind === 'receipt') {
      title = '确认收到 · 停止声音提醒';
      copy = '穿山甲的赛前效果无需裁判确认，申报后已直接通知全场。你是 1 号小鹿，也会受到影响。阅读要求后点击高亮的“确认收到”，即可停止声音和视觉提醒；其他选手会静默确认。';
      note = '若浏览器尚未允许声音，先点击页面中的“开启声音提醒”。';
      button = null;
    } else if (guide.kind === 'elimination') {
      const live = !!document.querySelector('.formal-roster');
      title = live ? '登记出局 · 看实时信息区域' : '登记出局 · 看角色卡区域';
      copy = live ? '伴侣确认的出局会自动登记。缺少记录时，在实时信息中点击“登记出局”，按实际顺序补齐；也可在下方名次表核对和调整。接下来演示一次补录。'
        : this.room.demo.mode === 'player' ? '自己出局时，在自己的角色卡上点击“登记出局”，按实际顺序记录名次；裁判也可以代为登记。真实伴侣房间会自动登记可信出局和最终名次，缺证据时才补录。接下来演示一次手动补录。' : '选手出局后，在角色卡上点击“登记出局”，按实际出局顺序记录名次。选手可登记自己，裁判可代为登记。';
      note = live ? '每位选手右侧直接显示英雄技能与饰品效果；黑暗之赐显示最近观测到的场上词条。效果变化会淡入淡出。后续出局依次记录，直到名次齐全。' : '后续出局会依次记录，直到八人的名次齐全。';
    } else if (judge && guide.step === 'pregame-progress') {
      title = '赛前准备 · 先看进度区域';
      copy = ['这里显示赛前技能还有多少人未完成，以及正在等待选手发动、裁判确认或相关选手确认收到。进度全部完成后，再由裁判确认开局。', '开局后主进度会依次显示“匹配中”“正在连接对局”“等待英雄选择”；房间首位选手的伴侣提供可信进度后，全房玩家与裁判同步看到。英雄候选到达后，在同一区域查看真实选择卡。', ...this.selectionPreviewCopy()];
      note = '此时可以继续拉炉石房间，但不要开始游戏。';
    } else if (judge && guide.step === 'pregame-players') {
      title = '选手区域 · 留意等待状态';
      copy = ['选手卡上的“等待发动”表示选手还需要提交技能选择；“待裁判确认”表示已经申报，正在等待你处理。', '有些技能会自动确认，有些需要提醒其他选手配合。接下来分别看小鹿与穿山甲的例子。'];
    } else if (judge && guide.step === 'crowd-ready') {
      title = '众选 · 引导选手选择并准备';
      copy = ['其余五名选手先选择动物，可以翻面查看技能、临时改选。决定后，需点击“等待确认”进度条右侧的“准备就绪”。进度按就绪人数计算，选中动物还不算完成。', '请提醒大家完成选择并准备。更换动物或被优先选手抢选会取消就绪；全员就绪后再进入赛前准备。如仍有人未准备，你可以核对提示后强制下一步。'];
      note = '接下来模拟选手会依次选择动物并准备就绪。';
    } else if (guide.step === 'pregame-ready') {
      title = '赛前技能全部确认完成';
      copy = '上方进度条已走满。此时应该已经在炉石中拉完所有玩家，裁判确认开局后，就可以开始游戏了。';
      note = '点击“我已知晓”，由演示裁判确认开局，进入游戏进行阶段。';
    } else if (guide.step === 'playing-start') {
      title = '匹配与选英雄 · 留意实时进度';
      copy = ['赛前准备完成后可开始炉石对局。留意高亮进度：<strong>匹配中</strong>、<strong>正在连接对局</strong>、<strong>等待英雄选择</strong>；房间首位选手的伴侣提供可信信号后，全房同步看到。候选到达时展开卡牌，实际选择在炉石内完成。', '对局期间仍可能发动局中技能，或受到其他选手技能的影响，请继续留意网站的技能记录与通知。需要补录或核对时，直接在页面的“本局信息登记”区域操作。', ...this.selectionPreviewCopy(), '兔子在生效轮招募开始计算能否升本，饰品选择结束后固定阵容、手牌和反弹者的酒馆本数；同轮开战核对实际升本或未升本。默认无法升本时在本局信息登记查看证据，裁判可直接复核，无需上传截图。已达最高本数时会明确说明本轮无法继续升本。', '狐狸在生效轮招募开始绑定实际对位并通知，开战检查最多 6 个随从，违规一次扣 3 分；再下一招募开始结束。狮子从第 10 回合起声明，下一回合招募开始时，按完整真实榜自动确定仍存活者中的末位。缺采集时，裁判可在狮子技能卡补充八人真实榜位和生命。榜单更正须复核，换对象后重新通知；实际裁决完成仍须独立确认。孔雀在所选回合开战时核对种族数量。可靠日志已证明执行时自动通过，违规扣分可由裁判复核。', judge ? '缺少首次采集事实时，裁判在本局信息登记展开“裁判补齐实际事实”，填写实际开战随从数、完整招募升本或冻结资源。战斗类先补每次实际触发，再核对页面所列完整回合范围；没有触发也须明确完整核对。苍鹰初甲另行提交批准，主动黑赐按实际次数、第三次回合和真实终点核对。已确认项可展开更正，新事实或声明变化后重新核对。首局确实在第9回合共生生效前结束且缺终局采集时，先补八人真实名次和七人的真实淘汰回合，再在名次表上方明确核对提前终局；旧确认在名次、终点或实际事实更正后失效。反甲旧登记缺回合时，裁判可在原伤害卡片更正或撤回，再核对完整范围。本局信息登记中的“开战执行证据冲突”使用正式复核表单：狐狸填实际开战随从数；穿山甲按完整开战阵容中是否有随从判断，开战前已卖掉的随从不计入。反射后要求有随从却空场时，可在“穿山甲无法上怪例外”核对实际能力并填写说明；空场本身不算例外。目标或初甲差异先点“打开原技能修改控件”，修正后再确认当前登记并留下说明。迟到战斗证据复核也使用正式控件：核对原登记后选择保留或撤销，并填写实际证据说明。孔雀当前配对与双侧计数已完整时，可选择“采用当前可靠证据，替换旧登记”，无需重填数量。狐狸旧目标更正时撤销原绑定，系统按可靠新配对重新通知。完整终局名次与淘汰回合自动登记，蝮蛇只用指定轮完整初始榜定位。熊猫同轮先后未证明时保留待裁定；可信排序更正由裁判在结算证据复核中按当前证据处理。锦鲤仍由本人局后决定发动，服务器掷两骰并锁定，刷新与重试不会重掷。' : '本局信息登记只向你显示本人的执行冲突，裁判会核对真实执行并保存说明。穿山甲以战斗开场阵容为准；通知收到与裁判复核分别记录。迟到战斗证据复核仅由裁判处理，选手无需重复填写裁决。'];
      note = '点击“我已知晓”，继续学习局中技能。';
    } else if (guide.step === 'rabbit-receipts') {
      title = '技能已发出 · 留意确认情况';
      const request = this.room.current.skills.find(item => item.id === guide.requestId);
      copy = ['兔子的必升通知只在生效前一回合和生效回合提示，这两个回合内确认一次即可；更早或超时无需确认。当前演示使用独立的模拟回合。', request?.collaboration?.autoCompleteOnAcknowledgement === false ? '在技能协作台查看本次申请的确认情况：裁判已收到，相关选手还需要确认收到；生效轮同轮开战核对真实执行，可靠日志已证明时自动通过，缺失或冲突再由裁判核对。' : '在技能协作台查看本次申请的确认情况：已通知相关选手，名单分别显示等待确认与已确认的人；全部确认收到后自动完成。', '发动者已知晓自己的申报，无需再接收自己的通知。点击“我已知晓”后，其余选手会在 2 秒内陆续随机确认。'];
    } else if (guide.step === 'start') {
      title = `${judge ? '欢迎来到裁判教程' : '欢迎来到选手教程'} ${this.tutorialVersionLabel(this.room.demo.mode)}`;
      copy = judge ? '认识技能确认、赛程推进与积分结算。裁判无需入座，点击“开始教程”，先了解选手入座流程。' : '从入座开始，认识抽签、技能发动与第二局选角。点击“开始教程”，先看选手座位区域。';
      button = '开始教程';
    } else if (guide.step === 'seats') {
      title = '先看选手座位区域';
      copy = '选择一个空座位，点击“在此入座”。本次教程会为你随机生成一个临时战网 ID。';
      note = '入座后，再邀请其他模拟选手加入。';
      button = null;
    } else if (guide.step === 'fill') {
      title = this.room.demo.filling ? '模拟选手正在入座' : judge ? '邀请选手入座' : '你已入座，邀请其他选手';
      const visitor = this.room.players.find(player => player.id === this.room.demo.viewerPlayerId);
      copy = [this.room.demo.filling ? `已有 ${this.room.players.length} / 8 名选手入座，等待其他选手到齐。` : judge ? '裁判无需入座。点击高亮的“一键上人”，邀请八名模拟选手加入。' : `你已${visitor ? `以「${this.escape(visitor.name)}」` : ''}入座。点击高亮的“一键上人”，邀请其余模拟选手加入。`];
      if (this.room.demo.filling) copy.push('鼠标悬浮在已有选手的角色卡上，会提示点击复制战网 ID；手机直接点击角色卡即可复制，用于在炉石中组队拉房间。');
      note = judge ? '八人到齐后，由你确认开始抽签。' : '人齐后会停留在这里，等待裁判开始。';
      button = null;
    } else if (guide.step === 'room-setup') {
      title = this.room.demo.mode === 'player' ? '人已齐，等待裁判开始' : '人上齐了，通知选手拉炉石房间';
      copy = ['八名选手已入座，现在可以在炉石中邀请大家进入房间，<strong>但不要开始游戏！</strong>等待裁判开始抽签，再完成赛前技能与确认。'];
      if (this.room.demo.mode === 'player') copy.push('鼠标悬浮在已有选手的角色卡上，会提示点击复制战网 ID；手机直接点击角色卡即可复制，用于在炉石中组队拉房间。');
      note = '点击“我已知晓”，由演示裁判进入抽签。';
      if (judge) {
        copy = ['通知选手在炉石中拉齐房间，<strong>但不要开始游戏！</strong>点击黄色闪烁的“确认入座，随机动物与序号”开始抽签。'];
        note = '使用正式比赛的确认按钮推进流程。';
        button = null;
      }
    } else if (['draw', 'identities', 'identities-confirm'].includes(guide.step)) {
      title = '首局身份随机确定，每人拥有独特技能。';
      copy = this.drawIntroductionCopy();
      waiting = guide.step === 'draw' && this.env.drawIsRolling();
      note = waiting ? '正在揭晓八人的身份。抽签完成后，点击“我已知晓”再继续。' : '身份已全部揭晓。点击“我已知晓”，由演示裁判进入赛前准备。';
      if (judge && guide.step === 'identities') note = '点击“我已知晓”，再确认身份并进入赛前准备。';
      if (judge && guide.step === 'identities-confirm') {
        title = '确认身份，进入赛前准备';
        copy = '核对八名选手的动物身份与上帝借用选择。正式比赛中，选手可花费 1 枚刷新币刷新动物，最多 5 次；等待八人准备就绪，再进入赛前准备。若刷新得到上帝借用的动物，需要重新选择借用。';
        note = '进入赛前准备后，逐项核对技能申报与通知确认。';
        button = null;
      }
    } else {
      title = '第三局，以演示为主';
      copy = '比赛通常为 BO3，裁判也可以自定义局数。你已经学会主要操作了，第三局以流程演示为主；选手视角回到开局的小鹿选手，包括自己的动物选择、技能与确认都会静默完成，无需操作或处理通知。';
      note = '可以继续观察，也可以暂停查看页面。';
    }
    const fill = guide.kind === 'orientation' && guide.step === 'fill' && ['player', 'judge'].includes(this.room.demo.mode) ? `<button type="button" class="button gold small" data-demo-fill ${this.pending || this.room.demo.filling || this.room.players.length >= 8 ? 'disabled' : ''}>${this.room.demo.filling ? '正在上人…' : '一键上人'}</button>` : '';
    const nameNotice = guide.step === 'seats' && this.env.rememberedName ? `<p class="demo-temporary-name">已记住你的名字「${this.escape(this.env.rememberedName)}」。<strong>本次教程临时使用随机名。</strong></p>` : '';
    return `<p class="eyebrow muted">${guide.kind === 'receipt' ? '选手视角 · 收到通知' : '比赛流程引导'}</p><h3>${title}</h3>${(Array.isArray(copy) ? copy : [copy]).map(paragraph => `<p class="demo-guide-copy">${paragraph}</p>`).join('')}${nameNotice}${fill}${button ? `<button type="button" class="button gold small" data-demo-next ${this.pending || waiting ? 'disabled' : ''}>${button}</button>` : ''}${note ? `<p class="demo-guide-note">${note}</p>` : ''}`;
  }

  drawIntroductionCopy() {
    return ['每个人第一局的动物身份都是随机产生的。', '我们有多种多样的技能，不过主要分为四类，本次教程只对这四类中的典型进行讲解。', '此时依旧可以点击角色卡复制战网id，然后在炉石中组队拉房间，<strong>但不要开始游戏！</strong>等待裁判确认赛前技能。'];
  }

  playerRoomSetupMarkup() {
    return `<p class="eyebrow muted">选手视角 · 抽签</p><h3>首局身份随机确定，每人拥有独特技能。</h3>${this.drawIntroductionCopy().map(paragraph => `<p class="demo-guide-copy">${paragraph}</p>`).join('')}<p class="demo-guide-note">进度条走满后，会提示可以进入游戏。</p>`;
  }

  participantProgressMarkup(guide) {
    const playerView = this.room.demo.mode === 'player';
    if (playerView && this.room.phase === 'draw') return this.playerRoomSetupMarkup();
    const stages = { draw: '借用动物', ban: '选角与禁用', pick: '选择动物', pregame: '赛前申报', playing: '局中操作', postgame: '局后技能', settlement: '积分结算' };
    const stage = { pregame: 'pre', playing: 'during', postgame: 'post' }[this.room.phase];
    const skills = this.room.current.skills || [];
    const status = player => {
      if (player.id === guide.playerId) {
        if (this.automation?.kind === 'judge') return playerView ? '裁判确认中' : '自动确认';
        if (guide.kind === 'review') return '同步通知';
        if (guide.kind === 'progress') return '已同步';
        if (guide.step === 'intro') return '了解技能';
        return guide.actionType === 'record_elimination' ? '登记名次' : ['record_combat', 'record_skill_battle', 'report_skunk_damage'].includes(guide.actionType) ? '登记战斗' : '正在操作';
      }
      const requests = skills.filter(request => request.playerId === player.id && request.actorType !== 'god' && request.status !== 'rejected');
      if (requests.some(request => request.status === 'pending')) return '待确认';
      if (requests.some(request => request.status === 'approved')) return '已登记';
      const pick = this.room.current.picks?.[player.id], animalKey = pick?.animalKey || pick;
      return stage && !this.env.skillStages(animalKey).includes(stage) || ['elephant', 'turtle', 'bear', 'panda', 'hedgehog'].includes(animalKey) ? '无需申请' : '待操作';
    };
    const notice = this.noticeVisible ? '<p class="demo-auto-review-notice" role="status"><strong>同类确认开始自动完成</strong>这类确认已教学过，后续自动处理；遇到新的确认方式仍会停下来引导。</p>' : '';
    const quietRound = playerView && this.room.roundNumber >= 3;
    const title = quietRound ? '第三局 · 继续观察流程' : playerView && this.room.phase === 'pregame' ? '等待其他玩家完成赛前技能确认' : '选手操作进度';
    const copy = quietRound ? '保持你入座的选手视角。本局包括自己的动物选择、技能与确认都会静默完成，无需操作或处理通知。' : playerView ? this.room.phase === 'pregame' ? '可以继续在炉石里拉房，暂时不要开始游戏。进度全部完成后会提醒你。' : '其他选手正在操作，已介绍过的流程会静默完成。' : '模拟选手正在操作，新的裁判确认会在对应位置提示。';
    return `<p class="eyebrow muted">${playerView ? '选手' : '裁判'}视角 · ${this.escape(stages[this.room.phase] || '比赛流程')}</p><h3>${title}</h3><p class="demo-guide-copy">${copy}</p>${notice}<ol class="demo-player-progress" aria-label="本阶段选手操作进度">${[...this.room.players].sort((a, b) => (a.number ?? a.seat) - (b.number ?? b.seat)).map(player => {
      const pick = this.room.current.picks?.[player.id], role = this.role(pick?.animalKey || pick), active = player.id === guide.playerId;
      return `<li class="${active ? 'current' : ''}"${active ? ' aria-current="step"' : ''}><span class="demo-progress-number">${player.number ?? player.seat}</span><span class="demo-progress-player"><strong title="${this.escape(player.name)}">${this.escape(player.name)}</strong><small>${this.escape(role?.name || '选择动物')} · ${status(player)}</small></span></li>`;
    }).join('')}</ol><button type="button" class="button outline small" data-demo-pause-guide>暂停演示</button>`;
  }

  target(guide) {
    if (guide.kind === 'refresh') return document.querySelector(guide.step === 'ready' ? this.refreshPracticeWaiting(guide) ? `[data-arena-flip="lineup-${guide.playerId}"]` : '[data-action="confirm-draw-animal"]' : '#animal-refresh-form button[type="submit"]') || document.querySelector('[data-action="open-animal-refresh"]');
    if (this.playerReady()) return document.querySelector('.stage-progress-group, .elimination-progress, .draw-progress, .ban-progress');
    if (guide.kind === 'orientation') {
      if (guide.step === 'crowd-ready') return document.querySelector('.crowd-pick-progress') || document.querySelector('.draft-pick-phase');
      if (this.judgePregameLesson() && guide.step === 'pregame-progress') return document.querySelector('.stage-progress-group, .elimination-progress, .draw-progress, .ban-progress');
      if (this.judgePregameLesson() && guide.step === 'pregame-players') return document.querySelector('.playing-lineup');
      if (guide.step === 'playing-start') return document.querySelector('.elimination-progress');
      if (guide.step === 'rabbit-receipts') return document.getElementById(`skill-request-${guide.requestId}`) || document.querySelector('.skill-center');
      if (['player', 'judge'].includes(this.room.demo.mode) && guide.step === 'fill') return this.room.demo.filling
        ? this.room.demo.mode === 'judge' ? document.querySelector('.seat-phase') || document.querySelector('.seat-grid') : null : this.panel.querySelector('[data-demo-fill]');
      if (this.room.demo.mode === 'judge' && guide.step === 'room-setup') return document.querySelector('.seat-phase [data-action="draw"]') || document.querySelector('[data-action="draw"]');
      if (this.room.demo.mode === 'judge' && guide.step === 'identities-confirm') return document.querySelector('.draw-phase [data-action="advance"]') || document.querySelector('[data-action="advance"]');
      if (this.room.demo.mode === 'player' && guide.step === 'room-setup') return null;
      if (['start', 'draw'].includes(guide.step)) return null;
      return document.querySelector(['seats', 'room-setup'].includes(guide.step) ? '.seat-phase' : guide.step === 'identities' ? '.draw-phase' : '.draft-stage-phase, .draft-pick-phase')
        || (['seats', 'room-setup'].includes(guide.step) ? document.querySelector('.seat-grid') : null);
    }
    if (guide.kind === 'receipt') return document.querySelector(`.collaboration-alert [data-action="acknowledge-collaboration"][data-request="${guide.requestId}"]`)
      || document.getElementById(`skill-request-${guide.requestId}`)?.querySelector('[data-action="acknowledge-collaboration"]')
      || document.querySelector('.collaboration-alert [data-action="acknowledge-collaboration"]');
    if (guide.kind === 'elimination') return document.querySelector('.formal-roster [data-action="record-roster-elimination"]') || document.querySelector('.formal-roster') || document.querySelector('.playing-lineup [data-elimination-player]') || document.querySelector('.playing-lineup');
    if (guide.kind === 'settlement') return guide.step === 'overview' ? document.querySelector('.phase-panel') || document.querySelector('.settlement-table') : guide.step === 'skill-details' ? document.querySelector('.public-skill-center') || document.querySelector('.skill-center') : guide.step === 'adjustment' ? document.querySelector(`.adjust-form[data-player="${guide.playerId}"]`) || document.querySelector('[data-action="toggle-settlement-adjustments"]')
      : guide.step === 'adjustment-review' ? document.querySelector(`[data-settlement-player="${guide.playerId}"] ~ .score-total .score-total-value`) || document.querySelector('.settlement-table')
      : document.querySelector('.settlement-table .score-trace') || document.querySelector('.settlement-table');
    if (guide.kind === 'god') return this.room.demo.mode === 'judge' && guide.step === 'operate' ? document.querySelector('#god-role-form [data-submit]') || document.querySelector('#god-role-form button[type="submit"]')
      : document.querySelector('#god-role-form')?.closest('.god-panel') || document.getElementById('god-role-form');
    if (this.room.demo.mode === 'player' && guide.playerId && (guide.kind === 'review' || guide.kind === 'player' && guide.step === 'operate')) {
      if (this.activeSkillLesson() && this.skillCenterKey !== guide.key) return document.querySelector(`[data-arena-flip="lineup-${guide.playerId}"]`) || document.querySelector(`.formal-roster-player[data-player="${guide.playerId}"]`) || document.querySelector('.skill-center');
      const controls = guide.kind === 'review' ? document.getElementById(`skill-request-${guide.requestId}`) || document.querySelector('.skill-center')
        : guide.actionType === 'report_skunk_damage' ? document.querySelector('.skunk-damage-form')
        : guide.actionType === 'record_skill_battle' ? document.querySelector('.skill-battle-form')
        : guide.actionType === 'record_combat' ? document.querySelector('.player-combat-form')
        : document.querySelector('.skill-center [data-action="open-skill"]') || document.querySelector('[data-action="open-skill"]');
      if (controls) return controls;
    }
    if (this.room.demo.mode === 'judge' && guide.actionType === 'confirm_viper_target') return document.querySelector(`[data-action="confirm-viper-target"][data-request="${guide.requestId}"]`)
      || document.getElementById(`skill-request-${guide.requestId}`);
    if (guide.kind === 'review') return document.getElementById(`skill-request-${guide.requestId}`)
      || document.getElementById(`combat-report-${guide.reportId}`) || document.getElementById(`skill-battle-report-${guide.reportId}`)
      || (guide.reportId ? document.querySelector(`[data-report="${guide.reportId}"]`)?.closest('article') : null)
      || (guide.actionType === 'bind_god' ? document.getElementById('god-bind-form') : null)
      || (guide.actionType === 'set_elimination_round' ? document.querySelector('.elimination-timing-form') : null)
      || document.querySelector('#pregame-review, .skill-center, .combat-panel');
    if (guide.kind === 'stage') return document.querySelector(`[data-action="${guide.actionType}"]`);
    if (guide.kind === 'draft' && guide.manualPick && guide.step === 'ready') return document.querySelector('.crowd-pick-progress [data-action="confirm-pick-animal"]') || document.querySelector('.crowd-pick-progress');
    if (guide.kind === 'draft' && guide.manualPick && guide.selectionPractice === 'shared-priority') return document.querySelector(`[data-arena-flip="draft-${guide.targetAnimalKey}"]`)
      || document.querySelector('.draft-stage-phase, .draft-pick-phase');
    if (guide.kind === 'draft') return this.draftReady(guide) ? document.querySelector('.draft-stage-phase .phase-actions [data-action="confirm-stage-draft"]')
      || document.querySelector('.draft-stage-phase [data-action="confirm-stage-draft"]') : document.querySelector('.draft-stage-phase, .draft-pick-phase') || document.querySelector(`[data-arena-flip="draft-${guide.payload?.animalKey}"]`);
    if (guide.kind === 'progress') return document.querySelector('.stage-progress-group, .elimination-progress, .draw-progress, .ban-progress');
    return document.querySelector(`[data-arena-flip="lineup-${guide.playerId}"]`) || document.querySelector(`.formal-roster-player[data-player="${guide.playerId}"]`) || document.querySelector('.round-flow');
  }

  removeHighlight() { this.highlight?.classList.remove('demo-spotlight'); this.highlight = null; }
  focus(guide, entered) {
    // Keep the camera and guide position steady while the simulated players
    // work. A new manual referee lesson will scroll to its real control.
    if (this.quietProgress()) { this.removeHighlight(); return; }
    const fixedLobby = guide.kind === 'orientation' && (this.room.demo.mode === 'player' && ['start', 'seats', 'fill', 'room-setup', 'draw'].includes(guide.step) || this.room.demo.mode === 'judge' && ['start', 'fill'].includes(guide.step));
    const target = this.target(guide);
    const settlementTop = this.room.demo.mode === 'player' && this.room.roundNumber === 2 && guide.kind === 'settlement' && guide.step === 'overview';
    if (settlementTop && entered) window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    // The editing column is local UI state: opening it keeps the backend step
    // key. Move once to the newly exposed form, without scrolling on polls or
    // replacing a referee's partially entered correction.
    const adjustmentFocus = guide.kind === 'settlement' && guide.step === 'adjustment'
      ? `${guide.key}:${document.querySelector(`.adjust-form[data-player="${guide.playerId}"]`) ? 'edit' : 'open'}` : null;
    const adjustmentChanged = !!adjustmentFocus && this.adjustmentFocus !== adjustmentFocus;
    this.adjustmentFocus = adjustmentFocus;
    if (this.highlight !== target) { this.removeHighlight(); this.highlight = target; }
    // Rendering may refresh a control's classes while retaining its DOM node.
    target?.classList.add('demo-spotlight');
    const seatedFocus = fixedLobby && ['seats', 'fill', 'room-setup'].includes(guide.step);
    const judgeFilling = this.room.demo.mode === 'judge' && guide.kind === 'orientation' && guide.step === 'fill' && this.room.demo.filling;
    if (target && judgeFilling && this.judgeFillFocusRoom !== this.room.id) {
      this.judgeFillFocusRoom = this.room.id;
      target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
    } else if (target && !settlementTop && (entered || adjustmentChanged) && (!seatedFocus || this.seatFocusRoom !== this.room.id)) {
      if (seatedFocus) this.seatFocusRoom = this.room.id;
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const rect = target.getBoundingClientRect();
      const judgeConfirmation = this.room.demo.mode === 'judge' && (guide.kind === 'god' && guide.step === 'operate'
        || guide.kind === 'orientation' && guide.step === 'identities-confirm'
        || guide.kind === 'stage' && guide.actionType === 'confirm_settlement');
      const settlementControl = guide.kind === 'settlement' && ['adjustment', 'adjustment-review'].includes(guide.step);
      const overview = guide.kind === 'draft' || guide.kind === 'orientation' || guide.kind === 'settlement' && ['overview', 'skill-details'].includes(guide.step);
      if (settlementControl || judgeConfirmation || rect.top == null || rect.top < 80 || rect.bottom > innerHeight - 80) target.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth', block: overview || judgeConfirmation || settlementControl ? 'start' : 'center', inline: 'center' });
    }
    const control = target?.querySelector('button:not(:disabled), select') || target;
    const rect = control?.getBoundingClientRect();
    this.panel.classList.toggle('demo-guide-left', !fixedLobby && this.room.demo.mode !== 'auto' && !!rect && rect.left > innerWidth * .48);
  }

  previewDraft(guide) {
    const flash = (animalKey, banned) => {
      if (this.guide?.key !== guide.key || this.room.demo.paused) return;
      const card = document.querySelector(`[data-arena-flip="draft-${animalKey}"]`);
      const button = card?.querySelector('[data-role]');
      card?.classList.add(banned ? 'demo-draft-ban' : 'demo-draft-pick');
      button?.classList.add('demo-simulated-click');
    };
    const fast = this.automation?.fast;
    this.later(() => flash(guide.payload?.animalKey, false), fast ? 40 : 300);
    (guide.payload?.roles || []).forEach((id, index) => this.later(() => flash(id, true), fast ? 80 + index * 40 : 650 + index * 220));
  }

  fields(payload) {
    const rows = [];
    const ids = key => {
      const values = key === 'targetIds' ? payload[key] || [] : [payload[key]];
      values.filter(Boolean).forEach((id, index) => rows.push({ label: ({ targetId: '选择目标', targetIds: `选择目标 ${index + 1}`, opponentId: '这回合的对手', killerId: '击杀者', victimId: '被击杀者' })[key], value: id, options: this.room.players.map(player => ({ value: player.id, label: player.name })) }));
    };
    ['targetId', 'targetIds', 'opponentId', 'killerId', 'victimId'].forEach(ids);
    (payload.predictions || []).forEach(item => rows.push({label: `${this.name(item.playerId)} · 预测名次`, value: item.rank, options: Array.from({length:8}, (_, i) => ({value:i+1,label:`第 ${i+1} 名`}))}));
    for (const key of ['gameRound', 'effectiveRound', 'targetRank']) if (payload[key] != null) rows.push({ label: ({ gameRound: '申报回合', effectiveRound: '生效回合', targetRank: '指定名次' })[key], value: payload[key] });
    (payload.gameRounds || []).forEach((value, index) => rows.push({ label: `声明回合 ${index + 1}`, value }));
    if (payload.tribes?.length) rows.push({ label: '声明种族', value: payload.tribes.join('、') });
    for (const key of ['selfCount', 'opponentCount', 'damage', 'outcome']) if (payload[key] != null) rows.push({ label: ({ selfCount: '自己的种族随从数', opponentCount: '对手的种族随从数', damage: '本次伤害', outcome: '战斗结果' })[key], value: ({ win: '胜利', loss: '失败', tie: '平局' })[payload[key]] || payload[key] });
    (payload.entries || []).forEach((entry, index) => {
      rows.push({ label: `反甲作用人 ${index + 1}`, value: entry.killerId, options: this.room.players.map(player => ({ value: player.id, label: player.name })) });
      if (entry.gameRound) rows.push({ label: '触发回合', value: entry.gameRound });
      if (entry.damage) rows.push({ label: '造成的伤害', value: entry.damage });
    });
    return rows;
  }

  openPlayer(guide) {
    if (this.room.demo.mode === 'auto' && this.env.openPlayer) {
      this.preview = this.env.openPlayer(guide);
      if (!this.preview) return;
      const preview = this.preview;
      const fast = this.automation?.fast;
      this.preview.fields.forEach((field, index) => this.later(() => {
        if (this.key === guide.key && !this.room.demo.paused && this.preview === preview) preview.fill(field);
      }, fast ? 50 + index * 60 : 450 + index * 380));
      return;
    }
    const role = this.role(guide.animalKey), fields = this.fields(guide.payload || {}), report = ['record_skill_battle', 'report_skunk_damage', 'record_combat'].includes(guide.actionType);
    this.dialog.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow muted">临时选手操作台 · 模拟视角</p><h2 id="demo-player-title">${guide.number ? guide.number + ' 号 ' : ''}${this.escape(this.name(guide.playerId))}</h2></div><span class="tag gold-tag">演示操作</span></div><div class="dialog-body"><h3>${this.escape(role?.name || '动物技能')} · ${this.escape(role?.skill || (report ? '登记战斗' : '发动技能'))}</h3><p class="skill-rule">${this.escape(role?.brief || role?.rules)}</p><div class="demo-player-fields">${fields.map((field, index) => `<label><span>${this.escape(field.label)}</span>${field.options ? `<select disabled data-demo-field="${index}"><option value="">正在随机选择…</option>${field.options.map(option => `<option value="${this.escape(option.value)}">${this.escape(option.label)}</option>`).join('')}</select>` : `<input readonly data-demo-field="${index}" value="" placeholder="正在填写…">`}</label>`).join('') || '<p class="demo-no-fields">本次技能直接发起，无需填写目标。</p>'}</div><p class="field-help" data-demo-player-status>模拟选手正在填写选择…</p></div><div class="dialog-actions"><button type="button" class="button outline" data-demo-pause>暂停演示</button><button type="button" class="button gold" data-demo-next disabled>${report ? '提交演示登记' : '提交演示申请'}</button></div>`;
    this.dialog.querySelector('[data-demo-pause]').addEventListener('click', () => this.env.pause());
    this.dialog.showModal();
    fields.forEach((field, index) => this.later(() => {
      if (this.key !== guide.key || this.room?.demo?.paused) return;
      const element = this.dialog.querySelector(`[data-demo-field="${index}"]`);
      if (element) { element.value = String(field.value); element.classList.add('demo-filled'); }
    }, 450 + index * 380));
    this.later(() => {
      if (this.key !== guide.key) return;
      this.dialog.querySelector('[data-demo-next]').disabled = false;
      this.dialog.querySelector('[data-demo-player-status]').textContent = '选择已填好。提交后，申请会出现在裁判确认区。';
    }, 850 + fields.length * 380);
  }

  async fill() {
    if (this.pending || this.room?.demo?.paused || this.room?.demo?.filling || this.room?.players.length >= 8 || !['player', 'judge'].includes(this.room?.demo?.mode) || this.room.demo.mode === 'player' && !this.room.players.length || this.guide?.kind !== 'orientation' || this.guide.step !== 'fill') return;
    const key = this.key;
    this.pending = true;
    this.setPanel(this.markup(this.guide));
    try { await this.env.fill(); }
    finally {
      if (this.key === key) {
        this.pending = false;
        this.sync(this.room, this.env);
      }
    }
  }

  async next() {
    if (this.guide?.kind === 'refresh') return; // This lesson uses the real room controls.
    if (!this.guide || this.pending || this.room?.demo?.paused || (this.guide.kind === 'refresh' ? this.refreshPracticeWaiting(this.guide) : this.guide.waiting)) return;
    if (this.room?.demo?.mode === 'player' && this.guide.kind === 'orientation' && this.guide.step === 'draw' && this.env.drawIsRolling()) return;
    const key = this.key;
    this.clearTimers();
    this.pending = true;
    this.panel.querySelector('[data-demo-next]')?.setAttribute('disabled', '');
    this.dialog.querySelector('[data-demo-next]')?.setAttribute('disabled', '');
    try { await this.onNext(key); }
    finally {
      if (this.key === key) {
        this.pending = false;
        this.panelMarkup = null;
        this.sync(this.room, this.env);
        if (!this.room?.demo?.paused && !this.guide?.waiting) this.dialog.querySelector('[data-demo-next]')?.removeAttribute('disabled');
      }
    }
  }

  async auto(key) {
    if (this.pending || this.room?.demo?.paused || this.automation?.key !== key || this.automation.manual) return;
    this.pending = true;
    const operation = this.automation, action = operation.payload?.type;
    const names = { complete_skill_collaboration: 'complete-skill-collaboration', confirm_viper_target: 'confirm-viper-target', resolve_skill_battle: 'approve-skill-battle', resolve_skunk_damage: 'approve-skunk-report', resolve_combat_report: 'approve-combat-report' };
    const selector = this.room.demo.mode === 'player' && this.guide?.kind === 'player' && this.guide.step === 'operate' ? '[data-action="open-skill"]' : action ? `[data-action="${names[action] || action}"]` : '[data-demo-next]';
    const button = this.automation.silent ? null : this.preview?.dialog.open ? this.preview.dialog.querySelector('button[type="submit"]') : this.dialog.open ? this.dialog.querySelector('[data-demo-next]') : this.highlight?.matches?.(selector) ? this.highlight : this.highlight?.querySelector(selector) || document.querySelector(selector)
      || (['bind_god', 'set_elimination_round'].includes(action) ? this.highlight?.querySelector('button[type="submit"]') : null);
    button?.classList.add('demo-simulated-click');
    try {
      if (button) await new Promise(resolve => setTimeout(resolve, 180));
      if (this.automation?.key === key && !this.room?.demo?.paused) await this.onAuto?.(key);
    }
    finally {
      button?.classList.remove('demo-simulated-click');
      this.pending = false;
      if (this.automation?.key === key && !this.room?.demo?.paused) this.scheduleAuto(key, 700);
    }
  }

  clear() {
    this.clearTimers();
    this.clearTargetLesson();
    this.skillCenterKey = null;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = null;
    this.noticeVisible = false;
    this.firstAutoReviewKey = null;
    this.key = '';
    this.guide = null;
    this.seatFocusRoom = null;
    this.pending = false;
    this.wasPaused = false;
    this.automationKey = null;
    this.panel.hidden = true;
    this.panel.classList.remove('demo-guide-attention');
    this.panel.classList.remove('demo-guide-draw');
    if (this.dialog.open) this.dialog.close();
    this.env?.closePlayer?.();
    this.preview = null;
    this.removeHighlight();
  }
};
