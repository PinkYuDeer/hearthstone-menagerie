(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const phaseLabels = { waiting: '等待开局', hero_selection: '英雄选择', recruit: '招募阶段', recruitment: '招募阶段', combat: '战斗阶段', complete: '本局结束', ended: '本局结束', postgame: '赛后结算' };
  const statusLabels = { waiting_for_game: '等待游戏开始', identity_pending: '正在确认本局身份', collecting: '正在记录本局', review_required: '需要核对本局记录', completed: '本局记录已完成' };
  const outcomeLabels = { win: '胜利', won: '胜利', victory: '胜利', loss: '战败', lose: '战败', lost: '战败', defeat: '战败', draw: '平局', tie: '平局' };
  let claimed = false;
  let refreshing = false;
  let lastFingerprint = '';
  let requestNumber = 0;
  let pendingRefresh = Promise.resolve();
  let transientNotice = false;
  let reviewRoomId = '';
  let reviewParticipants = [];
  let reviewBusy = false;
  let reviewCompletedRoom = '';
  const reviewDrafts = new Map();
  const battleDrafts = new Map();
  let reviewBattles = [];
  let incompleteSignature = '';
  let selectedRoomId = new URLSearchParams(location.search).get('roomId') || '';
  let historySignature = '';
  let currentRoom = null;
  let assigningSimulationAnimals = false;

  function text(element, value) { element.textContent = value == null ? '' : String(value); }
  function node(tag, className, value) { const element = document.createElement(tag); if (className) element.className = className; if (value != null) text(element, value); return element; }
  function notice(message, error = false) { const element = byId('notice'); text(element, message); element.hidden = !message; element.classList.toggle('error', error); }
  function connection(label, state) { text(byId('connection-label'), label); byId('connection-signal').className = `signal ${state}`; }
  function finite(value) { return value !== null && value !== '' && value !== undefined && Number.isFinite(Number(value)); }
  function time(value) { const date = new Date(value); return value && Number.isFinite(date.getTime()) ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Shanghai' }) : '等待首次更新'; }
  function friendlyError(error) {
    if (error.name === 'AbortError') return '连接超时，请检查连接后重试。';
    const labels = { pairing_expired: '配对码不存在或已过期，请在伴侣中重新获取。', pairing_already_approved: '此配对码已完成配对，请回到伴侣检查连接。', device_revoked: '此设备的授权已撤销，请重新获取配对码。', test_room_retired: '这个测试房已结束，请准备新的测试房。', name_required: '请填写测试显示名。', invalid_name: '请检查测试显示名后重试。' };
    if (labels[error.message]) return labels[error.message];
    return /[\u3400-\u9fff]/u.test(error.message || '') ? error.message : '暂时无法连接测试房，请稍后重试。';
  }

  async function request(path, body) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store', headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) { const error = new Error(payload.message || payload.error?.message || (typeof payload.error === 'string' ? payload.error : '') || '测试房暂时无法响应，请稍后重试。'); error.status = response.status; throw error; }
      return payload;
    } finally { clearTimeout(timeout); }
  }

  function setClaimed(value) {
    claimed = value;
    byId('claim-section').hidden = value;
    byId('room-content').hidden = !value;
    byId('pair-code').disabled = !value;
    byId('pair-form').querySelector('button').disabled = !value;
    text(byId('pair-help'), value ? '仅供旧版伴侣：在旧版伴侣中获取配对码，并在这里确认。新版伴侣登录后自动连接。' : '先打开本机测试观测页。新版伴侣登录后自动连接；旧版伴侣可在这里输入配对码。');
  }

  function renderParticipants(participants, playerId, seating = false) {
    const host = byId('participants'), opened = new Set();
    let focused;
    const visit = (element, restore = false) => {
      for (const child of element.children) {
        const key = child.getAttribute?.('data-disclosure-key');
        if (key) {
          if (restore) {
            child.open = opened.has(key);
            if (key === focused) child.children[0]?.focus?.({ preventScroll: true });
          } else {
            if (child.open) opened.add(key);
            if (child.contains?.(document.activeElement)) focused = key;
          }
        }
        visit(child, restore);
      }
    };
    visit(host); host.replaceChildren();
    text(byId('participant-count'), participants.length ? `${participants.length} 个席位 · ${participants.filter(p => p.managed).length} 席托管` : '等待席位信息');
    if (!participants.length) { host.append(node('p', 'empty-line', '尚未收到席位信息。')); return; }
    for (const participant of participants) {
      const mine = participant.playerId === playerId;
      const card = node('article', `participant${mine ? ' mine' : ''}${participant.eliminated ? ' eliminated' : ''}`);
      const top = node('div', 'participant-top');
      top.append(node('span', '', finite(participant.seat) ? `席位 ${participant.seat}` : '席位待确认'), node('span', participant.managed ? 'managed' : '', mine ? '你' : participant.managed ? '托管' : '玩家'));
      card.append(top, node('h3', '', participant.displayName || '等待玩家信息'), node('p', 'participant-animal', seating ? '待分配动物' : participant.animalName || '动物待确认'));
      if (participant.fullBattleTag) card.append(node('p', 'participant-game-name', participant.fullBattleTag));
      const data = node('div', 'participant-data');
      for (const [label, value] of [['生命', participant.health], ['护甲', participant.armor], ['名次', participant.rank]]) {
        const item = node('span', '', `${label} `); item.append(node('strong', '', finite(value) ? value : '—')); data.append(item);
      }
      if (participant.eliminated) data.append(node('span', '', participant.eliminationStatus === 'observed_rank_pending' ? '已淘汰 · 名次待确认' : '已淘汰'));
      card.append(data); host.append(card);
      if (!seating && globalThis.ZooPlayerLoadout)
        card.append(globalThis.ZooPlayerLoadout.render(participant, { showUnknown: true }));
    }
    visit(host, true);
  }

  function renderIssues(issues, status) {
    const host = byId('issues'); host.replaceChildren();
    text(byId('issue-count'), issues.length ? `${issues.length} 项待核对` : status === 'completed' ? '本局记录已完成' : '随游戏进度更新');
    if (!issues.length) {
      host.append(node('p', 'empty-line', status === 'completed' ? '本局已完成，当前没有待核对项。' : '当前没有服务器标记的缺失项。新的游戏证据到达后会继续核对。'));
      return;
    }
    for (const issue of issues) {
      const row = node('div', 'issue-item'); row.append(node('span', 'issue-symbol', '·'));
      const body = node('div');
      body.append(node('h3', '', typeof issue === 'string' ? issue : issue.title || issue.message || issue.label || '本局记录需要核对'));
      if (typeof issue === 'object' && issue !== null) {
        const detail = issue.description || issue.detail || issue.hint;
        if (detail) body.append(node('p', '', detail));
      }
      row.append(body); host.append(row);
    }
  }

  function renderBattles(battles) {
    const host = byId('battles'); host.replaceChildren();
    if (!battles.length) { host.append(node('p', 'empty-line', '还没有收到战斗记录。进入游戏后，记录会在这里逐条出现。')); return; }
    for (const battle of [...battles].sort((a, b) => Number(b.gameRound || 0) - Number(a.gameRound || 0))) {
      const row = node('article', 'battle');
      const round = node('div', 'battle-round', finite(battle.gameRound) ? battle.gameRound : '—'); round.append(node('span', '', '回合'));
      const detail = node('div'); detail.append(node('p', 'battle-opponent', battle.opponentName ? `对阵 ${battle.opponentName}` : '对手待确认'));
      const verified = Boolean(battle.evidenceFactId);
      const battleStatus = { review_required: '需要核对', rejected: '此项未采纳', pending: '等待确认', confirmed: '已确认', effective: '已确认', complete: '已完成' }[battle.status];
      detail.append(node('p', 'battle-note', [verified ? '已收到战斗证据' : '战斗证据待确认', battleStatus].filter(Boolean).join(' · ')));
      const outcome = node('div', 'battle-outcome', outcomeLabels[battle.outcome] || '结果待确认');
      const hasScore = verified && finite(battle.skillDelta), hasBase = verified && finite(battle.baseDelta);
      const score = hasScore ? battle.skillDelta : hasBase ? battle.baseDelta : null;
      const delta = node('div', 'battle-delta', score !== null ? `${Number(score) > 0 ? '+' : ''}${Number(score)}` : '—');
      delta.append(node('span', '', hasScore ? '结算变化' : hasBase ? '基础判定' : '等待计分确认'));
      if (battle.skillSummary) detail.append(node('p', 'battle-note', battle.skillSummary));
      row.append(round, detail, outcome, delta); host.append(row);
    }
  }

  function renderReview(room, participants) {
    const available = room.status !== 'completed' && reviewCompletedRoom !== room.roomId && (room.canReview === true || room.canReview === undefined && (room.phase === 'complete' || room.status === 'review_required'));
    byId('review-section').hidden = !available;
    if (!available) return;
    const changedRoom = reviewRoomId !== room.roomId;
    if (changedRoom) { reviewRoomId = room.roomId; reviewDrafts.clear(); battleDrafts.clear(); incompleteSignature = ''; byId('accept-incomplete').checked = false; }
    reviewParticipants = participants;
    const host = byId('review-rows');
    const sameRows = !changedRoom && host.children.length === participants.length && participants.every((participant, index) => host.children[index].dataset.playerId === participant.playerId);
    if (!sameRows) host.replaceChildren();
    participants.forEach((participant, index) => {
      let draft = reviewDrafts.get(participant.playerId);
      if (!draft) { draft = { rank: '', gameRound: '', rankEdited: false, roundEdited: false }; reviewDrafts.set(participant.playerId, draft); }
      if (!draft.rankEdited) draft.rank = Number.isInteger(participant.rank) && participant.rank >= 1 && participant.rank <= 8 ? String(participant.rank) : '';
      if (!draft.roundEdited) draft.gameRound = Number.isInteger(participant.eliminationRound) && participant.eliminationRound >= 1 ? String(participant.eliminationRound) : '';
      if (sameRows) {
        const row = host.children[index];
        text(row.querySelector('strong'), participant.displayName || '等待玩家信息');
        row.querySelector('select').value = draft.rank;
        row.querySelector('input').value = draft.gameRound;
        return;
      }
      const row = node('div', 'review-row'); row.dataset.playerId = participant.playerId;
      const identity = node('div', 'review-player');
      identity.append(node('strong', '', participant.displayName || '等待玩家信息'), node('p', '', [finite(participant.seat) ? `席位 ${participant.seat}` : '', participant.animalName, participant.managed ? '托管席位' : '你的席位'].filter(Boolean).join(' · ')));
      const rankCell = node('div'); const rankId = `review-rank-${index}`;
      const rankLabel = node('label', '', '最终名次'); rankLabel.htmlFor = rankId;
      const select = node('select'); select.id = rankId; select.required = true;
      const placeholder = node('option', '', '请选择名次'); placeholder.value = ''; select.append(placeholder);
      for (let rank = 1; rank <= 8; rank++) { const option = node('option', '', `第 ${rank} 名`); option.value = String(rank); select.append(option); }
      select.value = draft.rank;
      select.addEventListener('change', () => { draft.rank = select.value; draft.rankEdited = true; select.removeAttribute('aria-invalid'); });
      rankCell.append(rankLabel, select);
      const roundCell = node('div'); const roundId = `review-round-${index}`;
      const roundLabel = node('label', '', '淘汰回合（可空）'); roundLabel.htmlFor = roundId;
      const input = node('input'); input.id = roundId; input.type = 'number'; input.min = '1'; input.step = '1'; input.inputMode = 'numeric'; input.placeholder = '尚未确认'; input.value = draft.gameRound;
      input.addEventListener('input', () => { draft.gameRound = input.value; draft.roundEdited = true; input.removeAttribute('aria-invalid'); });
      roundCell.append(roundLabel, input); row.append(identity, rankCell, roundCell); host.append(row);
    });
    const validSeats = participants.length === 8 && participants.every(participant => participant.playerId) && new Set(participants.map(participant => participant.playerId)).size === 8;
    byId('review-submit').disabled = reviewBusy || !validSeats;
    byId('review-fields').disabled = reviewBusy;
    byId('review-battle-fields').disabled = reviewBusy;
    renderReviewBattles(room, participants);
    if (!validSeats) text(byId('review-feedback'), '正在等待八席完整信息，暂时无法确认结算。');
  }

  function normalizeOutcome(outcome) {
    if (['win', 'won', 'victory'].includes(outcome)) return 'win';
    if (['loss', 'lose', 'lost', 'defeat'].includes(outcome)) return 'loss';
    if (['tie', 'draw'].includes(outcome)) return 'tie';
    return 'unknown';
  }

  function updateIncompleteAcceptance() {
    const missing = reviewBattles.filter(battle => !battleDrafts.get(String(battle.gameRound))?.confirmed).map(battle => String(battle.gameRound));
    const signature = missing.join('|');
    if (signature !== incompleteSignature) byId('accept-incomplete').checked = false;
    incompleteSignature = signature;
    byId('incomplete-label').hidden = missing.length === 0;
    byId('accept-incomplete').required = missing.length > 0;
  }

  function renderReviewBattles(room, participants) {
    reviewBattles = Array.isArray(room.battles) ? [...room.battles].sort((a, b) => Number(a.gameRound) - Number(b.gameRound)) : [];
    const opponents = participants.filter(participant => participant.playerId !== room.playerId);
    const host = byId('review-battle-rows');
    const signature = JSON.stringify([reviewBattles.map(battle => [battle.gameRound, battle.status === 'effective']), opponents.map(opponent => [opponent.playerId, opponent.displayName])]);
    const sameRows = host.dataset.signature === signature;
    if (!sameRows) { host.replaceChildren(); host.dataset.signature = signature; }
    if (!reviewBattles.length && !sameRows) host.append(node('p', 'empty-line', '尚无可核对的战斗记录。这里会保留真实收到的战斗，不补造结果。'));
    reviewBattles.forEach((battle, index) => {
      const key = String(battle.gameRound);
      let draft = battleDrafts.get(key);
      const locked = battle.status === 'effective';
      if (!draft) { draft = { opponentId: '', outcome: 'unknown', confirmed: false, edited: false }; battleDrafts.set(key, draft); }
      if (locked || !draft.edited) {
        draft.opponentId = opponents.some(opponent => opponent.playerId === battle.opponentId) ? battle.opponentId : '';
        draft.outcome = normalizeOutcome(battle.outcome);
        draft.confirmed = locked;
      }
      draft.locked = locked;
      let row = sameRows ? host.children[index] : null;
      if (!row) {
        row = node('div', `review-battle-row${locked ? ' confirmed-record' : ''}`); row.dataset.gameRound = key;
        const round = node('div', 'review-battle-round'); round.append(node('strong', '', `第 ${battle.gameRound} 回合`), node('p', 'review-battle-base', ''));
        const opponentCell = node('div'); const opponentId = `review-opponent-${index}`;
        const opponentLabel = node('label', '', '对手'); opponentLabel.htmlFor = opponentId;
        const opponentSelect = node('select'); opponentSelect.id = opponentId; opponentSelect.className = 'review-opponent';
        const unknownOpponent = node('option', '', '对手待确认'); unknownOpponent.value = ''; opponentSelect.append(unknownOpponent);
        for (const opponent of opponents) { const option = node('option', '', [opponent.displayName || '等待识别的对手', finite(opponent.seat) ? `席位 ${opponent.seat}` : ''].filter(Boolean).join(' · ')); option.value = opponent.playerId; opponentSelect.append(option); }
        opponentCell.append(opponentLabel, opponentSelect);
        const outcomeCell = node('div'); const outcomeId = `review-outcome-${index}`;
        const outcomeLabel = node('label', '', '战斗结果'); outcomeLabel.htmlFor = outcomeId;
        const outcomeSelect = node('select'); outcomeSelect.id = outcomeId; outcomeSelect.className = 'review-outcome';
        for (const [value, label] of [['unknown', '未知 · 不计'], ['win', '胜利'], ['loss', '战败'], ['tie', '平局']]) { const option = node('option', '', label); option.value = value; outcomeSelect.append(option); }
        outcomeCell.append(outcomeLabel, outcomeSelect);
        const checkLabel = node('label', 'review-check'); const check = node('input'); check.type = 'checkbox'; check.className = 'review-battle-confirm'; checkLabel.append(check, node('span', '', locked ? '已生效' : '确认此战'));
        const edit = () => {
          draft.opponentId = opponentSelect.value; draft.outcome = outcomeSelect.value; draft.edited = true;
          draft.confirmed = false; check.checked = false; check.disabled = !draft.opponentId || draft.outcome === 'unknown';
          opponentSelect.removeAttribute('aria-invalid'); outcomeSelect.removeAttribute('aria-invalid'); updateIncompleteAcceptance();
        };
        opponentSelect.addEventListener('change', edit); outcomeSelect.addEventListener('change', edit);
        check.addEventListener('change', () => { draft.confirmed = check.checked; draft.edited = true; updateIncompleteAcceptance(); });
        row.append(round, opponentCell, outcomeCell, checkLabel); host.append(row);
      }
      const opponentSelect = row.querySelector('.review-opponent'); const outcomeSelect = row.querySelector('.review-outcome'); const check = row.querySelector('.review-battle-confirm');
      opponentSelect.value = draft.opponentId; opponentSelect.disabled = locked;
      outcomeSelect.value = draft.outcome; outcomeSelect.disabled = locked;
      check.checked = draft.confirmed; check.disabled = locked || !draft.opponentId || draft.outcome === 'unknown';
      text(row.querySelector('.review-battle-base'), finite(battle.baseDelta) ? `基础变化 ${Number(battle.baseDelta) > 0 ? '+' : ''}${Number(battle.baseDelta)}` : locked ? '已按规则生效' : '等待核对');
    });
    updateIncompleteAcceptance();
  }

  function render(room) {
    currentRoom = room;
    const fingerprint = JSON.stringify(room);
    if (fingerprint === lastFingerprint) return;
    lastFingerprint = fingerprint;
    const participants = Array.isArray(room.participants) ? room.participants : [];
    const me = participants.find(p => p.playerId === room.playerId);
    let historySelect = byId('test-history');
    if (!historySelect) {
      const label = node('label', 'field-help', '查看测试记录 ');
      historySelect = node('select'); historySelect.id = 'test-history';
      historySelect.addEventListener('change', () => { selectedRoomId = historySelect.value; lastFingerprint = ''; void refresh(); });
      label.append(historySelect); byId('room-description').after(label);
    }
    const history = Array.isArray(room.history) ? room.history : [];
    const signature = JSON.stringify(history);
    if (signature !== historySignature) {
      historySignature = signature; historySelect.replaceChildren();
      const follow = node('option', '', '自动跟随当前对局'); follow.value = ''; historySelect.append(follow);
      history.forEach((item, index) => {
        const option = node('option', '', `${item.displayName || '测试记录'}${item.simulation ? ' · 日志模拟' : ''} · ${item.canReview ? '待局后核对' : item.completed ? '已完成' : item.retired ? '历史记录' : '当前对局'} · ${history.length - index}`);
        option.value = item.roomId; historySelect.append(option);
      });
    }
    historySelect.value = selectedRoomId;
    const viewMode = room.viewMode || (selectedRoomId ? 'record' : 'follow');
    const viewState = room.viewState || (room.simulation?.setupState === 'seating' ? 'simulation_seating'
      : room.simulation?.setupState === 'ready' && !room.gameSessionId ? 'simulation_ready' : room.collectorPresence?.state);
    const waiting = viewMode === 'follow' && viewState === 'waiting_game';
    const syncing = viewMode === 'follow' && viewState === 'syncing_game';
    const outsideRecord = waiting || syncing;
    const simulationSeating = viewState === 'simulation_seating';
    const simulationReady = viewState === 'simulation_ready';
    const preparingSimulation = simulationSeating || simulationReady;
    const canAssignSimulationAnimals = simulationSeating && room.canAssignSimulationAnimals === true;
    byId('simulation-setup').hidden = !preparingSimulation;
    byId('assign-simulation-animals').hidden = !canAssignSimulationAnimals;
    byId('assign-simulation-animals').disabled = assigningSimulationAnimals || !canAssignSimulationAnimals;
    byId('skill-card').hidden = simulationSeating;
    text(byId('simulation-help'), simulationSeating ? '8 位玩家已入座，动物尚未分配。先为八席分配猫头鹰，Windows 伴侣收到确认后会自动播放日志模拟。' : simulationReady ? '八席均已分配猫头鹰，真实技能已就绪。Windows 伴侣收到确认后会自动开始回放。' : '');
    text(byId('room-title'), outsideRecord ? '实战测试房' : `${room.roomTitle || '实战测试房'}${room.simulation ? ' · 日志模拟' : ''}`);
    text(byId('room-status'), simulationSeating ? '模拟入座 · 等待分配动物' : simulationReady ? '动物已分配 · 等待回放开始' : waiting ? '等待游戏开始' : syncing ? '正在同步新对局' : statusLabels[room.status] || '状态更新中');
    text(byId('room-description'), simulationSeating ? '这一轮日志模拟从八席入座开始。完成动物分配后，伴侣才会允许播放。' : simulationReady ? '动物分配已完成，等待伴侣开始回放；本轮模拟还没有进入游戏。' : outsideRecord ? `${waiting ? '正在等待下一局开始。' : '已检测到新对局，等待对应日志与房间同步。'}上一局记录已保留，可从“查看测试记录”中选择查看；新局开始后自动切换。` : viewMode === 'record' ? '正在查看所选历史记录。切回“自动跟随当前对局”可查看伴侣当前状态。' : room.status === 'waiting_for_game' ? '房间已准备好。登录伴侣后会自动等待游戏；每局开始时自动准备对应测试房。' : room.status === 'completed' ? '这一局已经记录完毕。下一局开始时会自动准备新的测试房，旧记录继续保留。' : '本局信息随真实游戏记录更新。下一局会自动切换测试房，缺少的记录保留为待确认。');
    text(byId('my-name'), outsideRecord ? '我的席位' : me?.displayName || '我的席位');
    text(byId('my-animal-mark'), outsideRecord || simulationSeating ? '席' : '鸮');
    text(byId('my-animal'), simulationSeating ? '待分配动物' : outsideRecord ? '等待新对局确认身份' : `${room.animalName || me?.animalName || '动物待确认'} · 本次测试身份`);
    text(byId('current-round'), simulationSeating ? '等待分配动物' : simulationReady ? '等待回放开始' : waiting ? '等待开局' : syncing ? '等待新局日志' : room.phase === 'hero_selection' ? '选择英雄中' : finite(room.gameRound) && Number(room.gameRound) > 0 ? `第 ${room.gameRound} 回合` : '等待日志确认');
    text(byId('game-phase'), simulationSeating ? '八席已入座' : outsideRecord || simulationReady ? phaseLabels.waiting : phaseLabels[room.phase] || '状态更新中');
    const devices = Array.isArray(room.pairedDevices) ? room.pairedDevices : [];
    const connected = devices.filter(device => device.status === 'connected');
    const device = connected[0] || devices.find(device => device.status === 'paired')
      || devices.find(device => device.status === 'stale') || devices.find(device => device.status === 'unknown')
      || devices.find(device => device.status === 'closed') || devices[0];
    const deviceLabel = room.deviceStatusAvailable === false ? '伴侣状态暂时不可用'
      : connected.length ? `已连接${connected.length > 1 ? ` · ${connected.length} 台` : ''}`
      : { paired: '旧版设备已配对 · 等待采集', stale: '伴侣连接已中断 · 等待重连', closed: '本局采集已结束',
        revoked: '设备授权已撤销 · 请重新登录', expired: '设备授权已过期 · 请重新登录', unknown: '伴侣连接状态待确认' }[device?.status] || '等待伴侣登录';
    text(byId('device-summary'), `${deviceLabel}${device?.deviceName && room.deviceStatusAvailable !== false ? ` · ${device.deviceName}` : ''}`);
    text(byId('last-updated'), time(outsideRecord ? room.collectorPresence?.observedAt || room.updatedAt : room.updatedAt || room.connectedAt));
    text(byId('skill-summary'), outsideRecord ? '等待新对局开始后自动记录猫头鹰技能。' : room.skillSummary || '以第 6 回合为边界，核对战斗结果与技能积分。');
    renderParticipants(participants, room.playerId, simulationSeating);
    renderIssues(!preparingSimulation && Array.isArray(room.issues) ? room.issues : [], room.status);
    renderBattles(!preparingSimulation && Array.isArray(room.battles) ? room.battles : []);
    if (outsideRecord || preparingSimulation) byId('review-section').hidden = true;
    else renderReview(room, participants);
    for (const id of ['record-evidence', 'record-battles']) byId(id).hidden = outsideRecord || preparingSimulation;
    byId('record-participants').hidden = outsideRecord;
  }

  async function refresh(manual = false) {
    if (refreshing) return pendingRefresh;
    refreshing = true;
    let finishRefresh;
    pendingRefresh = new Promise(resolve => { finishRefresh = resolve; });
    const sequence = ++requestNumber;
    const requestedRoomId = selectedRoomId;
    const button = byId('refresh-button'); button.disabled = true;
    try {
      const room = await request('/api/live-test/current' + (requestedRoomId ? '?roomId=' + encodeURIComponent(requestedRoomId) : ''));
      if (sequence !== requestNumber || requestedRoomId !== selectedRoomId) return;
      setClaimed(true); render(room); connection('测试房已连接 · 自动同步中', 'connected');
      if (transientNotice) { notice(''); transientNotice = false; }
      if (manual) notice('状态已刷新。当前游戏进度由真实记录确认。');
    } catch (error) {
      if (requestedRoomId !== selectedRoomId) return;
      if (error.status === 401) { setClaimed(false); lastFingerprint = ''; connection('等待开始测试', ''); }
      else { connection(claimed ? '连接暂断 · 显示最近记录' : '测试房暂时无法连接', 'stale'); if (manual || !claimed) { notice(friendlyError(error), true); transientNotice = true; } }
    } finally {
      refreshing = false; button.disabled = false; finishRefresh();
      if (requestedRoomId !== selectedRoomId) void refresh();
    }
  }

  async function action(form, path, body, message) {
    const button = form.querySelector('button'); button.disabled = true;
    transientNotice = false;
    notice('正在处理…');
    try { await request(path, body); notice(message); await pendingRefresh; await refresh(); }
    catch (error) { notice(friendlyError(error), true); }
    finally { button.disabled = !claimed && form.id === 'pair-form'; }
  }

  byId('claim-form').addEventListener('submit', event => { event.preventDefault(); const name = byId('test-name').value.trim(); if (!name) { byId('test-name').focus(); return; } void action(event.currentTarget, '/api/live-test/claim', { name }, '测试观测已打开。伴侣登录后会自动连接并等待游戏。'); });
  byId('pair-form').addEventListener('submit', event => { event.preventDefault(); const userCode = byId('pair-code').value.trim().toUpperCase(); if (!userCode || !claimed) return; void action(event.currentTarget, '/api/live-test/pair', { userCode }, '配对已确认。请回到伴侣，勾选日志授权并点击“开始采集”。'); });
  byId('review-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (reviewBusy || byId('review-section').hidden || reviewCompletedRoom === reviewRoomId) return;
    const feedback = byId('review-feedback'); feedback.classList.remove('error');
    const rankings = reviewParticipants.map(participant => { const draft = reviewDrafts.get(participant.playerId); return { playerId: participant.playerId, rank: Number(draft?.rank || 0), gameRound: draft?.gameRound ? Number(draft.gameRound) : null }; });
    if (rankings.length !== 8 || new Set(rankings.map(item => item.playerId)).size !== 8) { text(feedback, '请等待八席信息完整后再确认。'); feedback.classList.add('error'); return; }
    const ranks = new Set();
    for (let index = 0; index < rankings.length; index++) {
      const item = rankings[index]; const row = byId('review-rows').children[index];
      if (!Number.isInteger(item.rank) || item.rank < 1 || item.rank > 8 || ranks.has(item.rank)) { text(feedback, '请为八席选择 1–8 名，每个名次只能使用一次。'); feedback.classList.add('error'); row.querySelector('select').setAttribute('aria-invalid', 'true'); row.querySelector('select').focus(); return; }
      if (item.gameRound !== null && (!Number.isInteger(item.gameRound) || item.gameRound < 1)) { text(feedback, '淘汰回合请填写正整数，不确定时可以留空。'); feedback.classList.add('error'); row.querySelector('input').setAttribute('aria-invalid', 'true'); row.querySelector('input').focus(); return; }
      ranks.add(item.rank);
    }
    const battles = reviewBattles.map(battle => { const draft = battleDrafts.get(String(battle.gameRound)); return { gameRound: battle.gameRound, opponentId: draft?.opponentId || null, outcome: draft?.outcome || 'unknown', confirmed: draft?.confirmed === true }; });
    for (let index = 0; index < battles.length; index++) {
      const battle = battles[index];
      if (battle.confirmed && (!battle.opponentId || battle.outcome === 'unknown')) { text(feedback, '确认战斗前，请先选择对手及明确的胜负或平局。'); feedback.classList.add('error'); byId('review-battle-rows').children[index].querySelector('select').focus(); return; }
    }
    const acceptIncomplete = byId('accept-incomplete').checked;
    if (battles.some(battle => !battle.confirmed) && !acceptIncomplete) { text(feedback, '仍有未确认的战斗。请核对缺失记录，并明确同意本次不计入技能后再结算。'); feedback.classList.add('error'); byId('accept-incomplete').focus(); return; }
    reviewBusy = true; byId('review-fields').disabled = true; byId('review-battle-fields').disabled = true; byId('review-submit').disabled = true; text(feedback, '正在核对本局并提交结算…');
    try {
      const result = await request('/api/live-test/review', { roomId: reviewRoomId, rankings, battles, acceptIncomplete });
      if (result.status === 'completed') reviewCompletedRoom = reviewRoomId;
      notice('局后确认已提交，正在同步结算结果。');
      await pendingRefresh; await refresh();
      if (reviewCompletedRoom === reviewRoomId) byId('review-section').hidden = true;
    } catch (error) { text(feedback, friendlyError(error)); feedback.classList.add('error'); await pendingRefresh; await refresh(); }
    finally { reviewBusy = false; byId('review-fields').disabled = false; byId('review-battle-fields').disabled = false; byId('review-submit').disabled = reviewParticipants.length !== 8; }
  });
  byId('refresh-button').addEventListener('click', () => void refresh(true));
  byId('assign-simulation-animals').addEventListener('click', async event => {
    const button = event.currentTarget;
    if (assigningSimulationAnimals || button.hidden || currentRoom?.canAssignSimulationAnimals !== true) return;
    const roomId = currentRoom.roomId;
    assigningSimulationAnimals = true; button.disabled = true;
    try {
      await request('/api/live-test/simulation/assign-owls', { roomId });
      notice('8 位玩家已分配猫头鹰。伴侣收到确认后会自动开始回放。');
      await pendingRefresh; await refresh();
    } catch (error) { notice(friendlyError(error), true); }
    finally {
      assigningSimulationAnimals = false;
      button.disabled = button.hidden || currentRoom?.roomId !== roomId || currentRoom?.canAssignSimulationAnimals !== true;
    }
  });
  byId('reset-button').addEventListener('click', async event => {
    const button = event.currentTarget; button.disabled = true;
    try { await request('/api/live-test/reset', {}); selectedRoomId = ''; lastFingerprint = ''; notice('新的测试房已准备好。之前的证据仍然保留。'); await pendingRefresh; await refresh(); }
    catch (error) { notice(friendlyError(error), true); }
    finally { button.disabled = false; }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
  setInterval(() => { if (!document.hidden && claimed) void refresh(); }, 3000);
  setClaimed(false);
  const pairingCode = new URLSearchParams(location.search).get('code');
  if (pairingCode) byId('pair-code').value = pairingCode.slice(0, 30).toUpperCase();
  void refresh();
})();
