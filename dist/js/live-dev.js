(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const state = {
    data: null, selected: '', viewedPlayer: 'overview', playerScope: '', playerSignature: '', timer: 0, busy: false, captureBusy: false, captureGeneration: 0, renderSignature: '',
    captureDraft: null, captureSaved: [], captureRoom: null, captureSignature: '',
    feedKinds: new Set(), knownFeedKinds: new Set(), feedMode: 'all', feedSignature: '', feedObserver: '', observerSignature: '',
    openDamage: new Set(), hoveredDamage: new Set(), dismissedDamage: new Set(),
    streamSlots: null, lineupSignature: '', lineupScope: '', devEtag: '',
    rankings: { scope: '', request: 0, requestedKey: '', data: null, loading: false, error: '', rendered: '' },
  };
  const KIND_LABELS = {
    game_started: '对局开始', game_ended: '对局结束', session_interrupted: '会话中断', coverage_gap: '采集缺口',
    round_changed: '回合 / 阶段', combat_started: '开战', combat_pairing: '战斗对位', combat_result: '战斗结果',
    player_registered: '玩家注册', player_name_observed: '玩家名称', player_names_restored: '恢复玩家名称',
    identity_observed: '身份观测', perspective_changed: '视角变化', spectator_ended: '观战结束',
    player_snapshot: '玩家快照', player_changed: '玩家状态变化', tavern_upgraded: '升本', player_activity: '玩家操作',
    board_snapshot: '开战阵容', shop_snapshot: '商店快照', shop_action: '商店操作', recruitment_trace: '招募操作详情',
    recruitment_snapshot: '招募实时阵容', recruitment_counters: '招募累计计数', selection_snapshot: '选项快照', selection_opened: '选项打开',
    selection_updated: '选项变化', selection_resolved: '选项结算', selection_chosen: '选择提交',
    selection_picked: '选择结果', dark_gift_opportunity: '黑暗之赐机会',
    economy_snapshot: '资源观测', economy_changed: '资源变化', combat_start_protection: '开战保护证据',
    player_outcome: '出局 / 名次证据', combat_trace: '战斗攻击与死亡', game_build_observed: '游戏版本观测',
  };
  const text = (node, value) => { node.textContent = value == null ? '' : String(value); return node; };
  const positive = value => Number.isSafeInteger(value) && value > 0;
  const el = (tag, cls, value) => { const node = document.createElement(tag); if (cls) node.className = cls; if (value != null) text(node, value); return node; };
  const { entityCards, cardPortrait, cardKeywords, handLocked, shieldState, giftIds, createMotionObserver,
    motionObserver, motionControllers, portraitFailures } = globalThis.ZooCardRenderer;
  const safe = value => value == null || ['string', 'number', 'boolean'].includes(typeof value) ? String(value ?? '') : JSON.stringify(value);
  const time = value => {
    if (!value) return '未知';
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Shanghai' }) : '未知';
  };
  const phaseName = phase => ({ hero_selection: '选择英雄', recruit: '招募', combat: '战斗', complete: '已结束', unknown: '未知' })[phase] || phase || '未知';
  const displayName = stream => stream?.deviceName || stream?.observerPlayerId || '未命名观察者';
  const gameKey = stream => stream.gameUuid || `unassociated:${stream.captureId}:${stream.sessionId}`;
  const retainedStream = stream => ['waiting_game', 'syncing_game'].includes(state.data?.viewState ?? state.data?.collectorPresence?.state)
    && (!state.data?.collectorPresence?.captureId || state.data.collectorPresence.captureId === stream.captureId);
  const matchPlayers = stream => {
    const projected = (state.data?.matchPlayers || []).filter(player => player.gameKey === gameKey(stream));
    return projected.length ? projected : Object.values(stream.players || {});
  };
  const byRoundPlacement = (a, b) => (positive(a.placement) ? a.placement : 99) - (positive(b.placement) ? b.placement : 99)
    || (a.playerId ?? a.gamePlayerId ?? 0) - (b.playerId ?? b.gamePlayerId ?? 0);
  const identifiedPlayers = stream => matchPlayers(stream).filter(player => player.name || player.fullBattleTag || player.account
    || player.health != null || player.armor != null || player.heroCardId || player.heroEntityId || player.placement != null || player.playState);
  const viewedPlayerId = stream => state.viewedPlayer === 'overview' ? stream.localPlayerId : Number(state.viewedPlayer);
  const viewingAll = () => state.viewedPlayer === 'overview';
  const playerName = (stream, id) => {
    const player = matchPlayers(stream).find(player => player.playerId === id) || stream.players?.[id];
    return player?.fullBattleTag || player?.name || (id == null ? '玩家待确认' : `玩家 ${id}`);
  };
  const detailKinds = data => Array.isArray(data.detailEventKinds) ? data.detailEventKinds : [];
  const sameKinds = (a, b) => a.length === b.length && a.every(kind => b.includes(kind));
  function showError(message) { const node = $('error'); text(node, message); node.hidden = !message; }

  function disclosures(host) {
    const rows = [];
    const visit = node => { for (const child of node.children) {
      if (child.getAttribute('data-disclosure-key')) rows.push(child);
      visit(child);
    } };
    visit(host); return rows;
  }
  function keepDisclosures(host) {
    const rows = disclosures(host);
    return { opened: new Set(rows.filter(node => node.open).map(node => node.getAttribute('data-disclosure-key'))),
      focused: rows.findLast(node => node.contains(document.activeElement))?.getAttribute('data-disclosure-key') };
  }
  function restoreDisclosures(host, previous) {
    for (const node of disclosures(host)) {
      const key = node.getAttribute('data-disclosure-key');
      node.open = previous.opened.has(key);
      if (key === previous.focused) node.children[0]?.focus({ preventScroll: true });
    }
  }
  const evidenceKey = row => row.eventId ?? JSON.stringify([row.kind, row.sourceId, row.sequence, row.offset,
    row.gameRound, row.playerId ?? row.data?.playerId]);
  const hasField = (value, key) => value != null && Object.prototype.hasOwnProperty.call(value, key);
  const receives = (...kinds) => kinds.some(kind => state.data?.capturePlan?.eventKinds?.includes(kind));
  const sameSource = (row, stream) => (!row.captureId || row.captureId === stream.captureId)
    && (!row.sessionId || row.sessionId === stream.sessionId) && (!row.gameKey || row.gameKey === gameKey(stream));
  const rowPlayer = row => row.data?.playerId ?? row.data?.viewPlayerId ?? row.playerId;
  const currentObservation = (stream, row) => row && !row.historical
    && (row.gameRound ?? row.round ?? row.data?.round) === stream.gameRound;
  function observedRows(stream, key, playerId) {
    return (state.data?.[key] ?? stream[key] ?? []).filter(row => sameSource(row, stream)
      && (playerId == null || rowPlayer(row) === playerId || row.data?.players?.some(player => player.playerId === playerId)));
  }
  function currentPlayerObservation(stream, playerId) {
    if (retainedStream(stream) || !positive(stream.gameRound) || playerId == null) return false;
    const current = row => currentObservation(stream, row);
    return current(stream.lastRecruitment) && stream.lastRecruitment.viewPlayerId === playerId
      || current(stream.firstShops?.[stream.gameRound]) && (stream.firstShops[stream.gameRound].viewPlayerId
        ?? stream.firstShops[stream.gameRound].playerId ?? stream.localPlayerId) === playerId
      || current(stream.lastBoard) && [stream.lastBoard.localPlayerId, stream.lastBoard.opponentPlayerId].includes(playerId)
      || ['economySnapshots', 'combatStarts'].some(key => observedRows(stream, key, playerId).some(current));
  }
  // A subscription alone does not prove an event should already exist. Require
  // the relevant phase and a current observation of this player as well.
  function expectsRecruitment(stream, player, ...kinds) {
    return stream.phase === 'recruit' && receives(...kinds) && currentPlayerObservation(stream, player?.playerId);
  }
  const fieldVisible = (value, key, expected = false) => hasField(value, key) || expected;
  function compactFields(value, fields, expected = false) {
    return fields.filter(([key]) => fieldVisible(value, key, expected))
      .map(([key, label, format]) => `${label} ${format ? format(value?.[key]) : value?.[key] ?? '未知'}`).join(' · ');
  }
  const coverageGaps = row => (row.scopes ?? []).reduce((total, scope) => total + (scope.gapCount || 0), 0);

  function renderSummary(data) {
    const totals = data.totals || {};
    const cards = [['观察者', (data.streams || []).length], ['语义事件', totals.eventCount ?? (data.events || []).length], ['上传事件字节', totals.eventBytes ?? '0'], ['保留事件', data.events?.length ?? 0]];
    $('summary').replaceChildren(...cards.map(([label, value]) => {
      const node = el('article', 'metric'); node.append(el('div', 'label', label), el('div', 'value', safe(value))); return node;
    }));
  }

  const COVERAGE_STATUS = Object.freeze({ observed: '已观测字段', partial: '部分证据', unknown: '待观测', website: '网站/规则引擎', human: '人工核验' });
  const COVERAGE_OWNER = Object.freeze({ collector: '采集器', website: '网站状态', human: '人工证据' });
  function renderCoverage(data) {
    const rows = Array.isArray(data.coverageCatalog) ? data.coverageCatalog : [];
    const host = $('coverage-grid');
    if (!host) return;
    const previous = keepDisclosures(host);
    host.replaceChildren();
    const visible = rows.filter(row => row.evidenceCount > 0 || row.evidenceKinds?.length || row.observedFields?.length
      || row.websiteRecordCount > 0 || row.scopes?.length);
    text($('coverage-summary'), rows.length ? `已有证据 ${visible.length} / ${rows.length} 类` : '等待覆盖证据');
    for (const row of visible) {
      const card = el('article', `coverage-item coverage-${row.status || 'unknown'}`);
      card.setAttribute('data-coverage-id', row.id || 'unknown');
      card.setAttribute('data-coverage-status', row.status || 'unknown');
      const heading = el('div', 'coverage-heading');
      heading.append(el('h3', 'coverage-name', row.label || '未命名信息类型'), el('span', 'coverage-status', COVERAGE_STATUS[row.status] || '未知'));
      const owner = el('span', 'coverage-owner', COVERAGE_OWNER[row.owner] || '采集范围待确认');
      const evidence = el('div', 'coverage-evidence');
      const kinds = Array.isArray(row.evidenceKinds) ? row.evidenceKinds : [];
      if (kinds.length) for (const kind of kinds) evidence.append(el('span', 'coverage-kind', `${KIND_LABELS[kind] || kind} · ${kind}`));
      else evidence.append(el('span', 'coverage-kind muted', row.owner === 'website' ? '不由客户端事件证明' : row.owner === 'human' ? '等待人工证据' : '尚无可用事件证据'));
      card.append(heading, owner, evidence);
      if (row.observedFields?.length) card.append(el('p', 'coverage-fields', `已观测：${row.observedFields.join('、')}`));
      const gaps = coverageGaps(row);
      if (gaps) card.append(el('p', 'coverage-missing', `采集缺口 / 中断 ${gaps} 处`));
      const audit = el('details', 'event-details'); audit.setAttribute('data-disclosure-key', JSON.stringify([data.roomId, row.id]));
      audit.append(el('summary', '', '字段核验与来源'));
      if (row.detail || row.note) audit.append(el('p', 'coverage-detail', row.detail || row.note));
      if (row.unverifiedFields?.length) audit.append(el('p', 'coverage-missing', `待核验：${row.unverifiedFields.join('、')}`));
      audit.append(el('pre', 'event-evidence-json', JSON.stringify(row, null, 2))); card.append(audit);
      host.append(card);
    }
    if (rows.length) host.append(jsonDisclosure(`完整覆盖目录 · ${rows.length} 类`, rows, JSON.stringify([data.roomId, 'coverage-catalog'])));
    const observed = Array.isArray(data.observedKinds) ? data.observedKinds : [];
    text($('coverage-window'), observed.length ? `当前开发视图保留最近 ${data.retainedEventLimit || 50} 条事件 · 已出现 ${observed.length} 类：${observed.map(kind => KIND_LABELS[kind] || kind).join('、')}` : '当前开发视图尚未收到语义事件。');
    restoreDisclosures(host, previous);
  }

  function jsonDisclosure(label, value, key) {
    const details = el('details', 'event-details');
    details.setAttribute('data-disclosure-key', key);
    details.append(el('summary', '', label), el('pre', 'event-evidence-json', JSON.stringify(value, null, 2)));
    return details;
  }

  function renderWebsite(data) {
    const host = $('website-records'); if (!host) return;
    const previous = keepDisclosures(host);
    host.replaceChildren();
    const labels = { identity: '动物身份与游戏绑定', rounds: '网站局次与规则版本', ranking: '网站名次登记', economy: '人工申报的铸币上限', skills: '动物技能与效果生命周期',
      random: '随机、竞猜与质疑', scoring: '计分明细与跨局历史', review: '人工评价与证明', governance: '议事厅与资格', provenance: '通知与修订审计' };
    let total = 0;
    for (const [key, label] of Object.entries(labels)) {
      const rows = data.websiteFacts?.[key] ?? [];
      total += rows.length;
      if (!rows.length) continue;
      const block = el('details', 'website-category'); block.setAttribute('data-category', key);
      block.setAttribute('data-disclosure-key', JSON.stringify([data.roomId, key]));
      block.append(el('summary', '', `${label} · ${rows.length} 条`));
      for (const row of rows.slice(-100).reverse()) {
        const record = el('article', 'website-record');
        record.append(el('strong', '', `${row.type || key} · ${row.status || '状态待确认'}`),
          el('p', 'event-evidence-meta', `网站第 ${row.siteGameNumber ?? '—'} 局 · ${row.id || '无记录 ID'}`),
          jsonDisclosure('记录详情', row, JSON.stringify([data.roomId, key, row.id, row.type, row.siteGameNumber])));
        block.append(record);
      }
      if (rows.length > 100) block.append(el('p', 'panel-note', '此处显示最近 100 条记录。'));
      host.append(block);
    }
    if (!total) host.append(el('p', 'snapshot-empty', '当前测试房尚无网站业务记录。'));
    text($('website-count'), `${total} 条网站来源记录`);
    restoreDisclosures(host, previous);
  }

  function rankingScope(data = state.data) {
    return data?.roomId ? JSON.stringify([data.roomId, data.gameSessionId ?? null]) : '';
  }
  function rankingRequestKey() {
    const data = state.data;
    const revision = data?.revision ?? data?.lastCursor ?? JSON.stringify([data?.totals?.eventCount ?? null,
      (data?.streams ?? []).map(stream => [stream.captureId, stream.sessionId, stream.eventCount])]);
    return JSON.stringify([state.rankings.scope, revision]);
  }
  function renderRoundRankings() {
    const rankings = state.rankings, data = rankings.data;
    const roomId = data?.roomId ?? state.data?.roomId ?? '—';
    const sessionId = data?.gameSessionId ?? state.data?.gameSessionId ?? '—';
    text($('round-ranking-source'), `来源测试房 ${roomId} · 游戏会话 ${sessionId} · 首次绑定采集；此区域不随上方观察者切换。`);
    text($('round-ranking-status'), rankings.loading ? data ? '正在刷新榜位…' : '正在读取榜位…'
      : rankings.error ? '榜位读取失败' : data ? `${data.rounds.length} 个回合的最后观测` : '展开后读取');
    text($('round-ranking-error'), rankings.error);
    $('round-ranking-error').hidden = !rankings.error;
    const refreshButton = $('round-ranking-refresh');
    refreshButton.disabled = rankings.loading || !state.data?.roomId;
    text(refreshButton, rankings.error ? '重试读取榜位' : '刷新榜位');
    const signature = JSON.stringify([rankings.scope, data]);
    if (rankings.rendered === signature) return;
    rankings.rendered = signature;
    const host = $('round-ranking-records'), previous = keepDisclosures(host);
    host.replaceChildren();
    if (!data) return;
    if (!data.rounds.length) { host.append(el('p', 'snapshot-empty', '尚无每回合榜位记录。')); return; }
    const rankValue = value => positive(value) && value <= 8 ? String(value) : '—';
    for (const round of data.rounds.slice().sort((a, b) => (b.gameRound ?? 0) - (a.gameRound ?? 0))) {
      const section = el('section', 'round-ranking-round');
      section.append(el('h3', '', `第 ${positive(round.gameRound) ? round.gameRound : '—'} 回合`));
      const phases = el('div', 'round-ranking-phases');
      for (const phase of ['recruit', 'combat']) {
        const observation = round.phases?.[phase];
        const players = Array.isArray(observation?.players) ? observation.players.filter(player => player && typeof player === 'object').slice(0, 8).sort(byRoundPlacement) : [];
        const panel = el('section', 'round-ranking-phase');
        panel.setAttribute('data-game-round', round.gameRound ?? ''); panel.setAttribute('data-phase', phase);
        const heading = el('div', 'round-ranking-heading');
        const coverage = !observation ? '待观测' : observation.hasGap ? '部分榜位 · 存在缺口'
          : observation.coverage === 'complete' ? '8 人榜位齐全' : `部分榜位 · ${players.length} / 8 人`;
        heading.append(el('h4', '', phaseName(phase)), el('span', 'muted', coverage)); panel.append(heading);
        if (!players.length) panel.append(el('p', 'snapshot-empty', '尚无本阶段榜位观测；缺失不沿用。'));
        else {
          const scroll = el('div', 'round-ranking-table-scroll'), table = el('table', 'player-table round-ranking-table');
          table.append(el('caption', 'sr-only', `第 ${round.gameRound ?? '—'} 回合${phaseName(phase)}阶段最后观测`));
          const head = el('thead'), header = el('tr');
          for (const label of ['玩家', '当时榜位', '最终名次', '生命', '状态']) {
            const cell = el('th', '', label); cell.setAttribute('scope', 'col'); header.append(cell);
          }
          head.append(header); table.append(head);
          const body = el('tbody');
          for (const player of players) {
            const row = el('tr', 'round-ranking-player'); row.setAttribute('data-player-id', player.gamePlayerId ?? '');
            const name = el('td', 'round-ranking-name');
            name.append(el('span', '', typeof player.displayName === 'string' && player.displayName.trim() ? player.displayName : '—'),
              el('small', 'muted', `游戏玩家 ${positive(player.gamePlayerId) ? player.gamePlayerId : '—'}`));
            const finalRank = el('td', '', player.finalPlacementConflict ? '—' : rankValue(player.finalPlacement));
            if (player.finalPlacementConflict) finalRank.append(el('small', 'round-ranking-conflict', '名次证据冲突'));
            const healthKnown = typeof player.health === 'number' && Number.isFinite(player.health);
            const eliminated = player.eliminated === true || healthKnown && player.health <= 0;
            row.append(name, el('td', '', rankValue(player.placement)), finalRank,
              el('td', '', healthKnown ? player.health : '—'), el('td', eliminated ? 'life' : '', eliminated ? '已出局' : healthKnown ? '存活' : '—'));
            body.append(row);
          }
          table.append(body); scroll.append(table); panel.append(scroll);
          panel.append(jsonDisclosure('查看本阶段证据', { evidenceFactIds: observation.evidenceFactIds ?? [],
            players: players.map(player => ({ gamePlayerId: player.gamePlayerId, evidenceFactId: player.evidenceFactId,
              sequence: player.sequence, observedAt: player.observedAt })) }, JSON.stringify([rankings.scope, round.gameRound, phase])));
        }
        phases.append(panel);
      }
      section.append(phases); host.append(section);
    }
    restoreDisclosures(host, previous);
  }
  function syncRoundRankings(data) {
    const rankings = state.rankings, scope = rankingScope(data);
    if (rankings.scope !== scope) {
      rankings.scope = scope; rankings.request++; rankings.requestedKey = '';
      rankings.data = null; rankings.loading = false; rankings.error = '';
    }
    renderRoundRankings();
    if ($('round-rankings').open) refreshRoundRankings();
  }
  async function refreshRoundRankings(force = false) {
    const rankings = state.rankings;
    if (!$('round-rankings').open || !rankings.scope) return;
    const key = rankingRequestKey();
    if (rankings.requestedKey === key && (!force || rankings.loading)) return;
    const request = ++rankings.request, scope = rankings.scope;
    const roomId = state.data.roomId, sessionId = state.data.gameSessionId;
    rankings.requestedKey = key; rankings.loading = true; rankings.error = ''; renderRoundRankings();
    try {
      const response = await fetch('/api/live-test/rankings', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || '每回合榜位暂时无法读取');
      if (request !== rankings.request || scope !== rankingScope()) return;
      if (data.roomId !== roomId || sessionId && data.gameSessionId !== sessionId || !Array.isArray(data.rounds))
        throw new Error('榜位资料与当前测试房或对局不一致，请重试。');
      rankings.data = data;
    } catch (error) {
      if (request !== rankings.request || scope !== rankingScope()) return;
      rankings.error = error.message || '每回合榜位暂时无法读取';
    } finally {
      if (request === rankings.request && scope === rankingScope()) { rankings.loading = false; renderRoundRankings(); }
    }
  }

  function kindControl(kind, checked, onChange) {
    const label = el('label', 'kind-control');
    const input = el('input'); input.type = 'checkbox'; input.value = kind; input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    const copy = el('span', 'kind-copy'); copy.append(el('span', '', KIND_LABELS[kind] || kind), el('small', '', kind));
    label.append(input, copy); return label;
  }
  function captureDirty() { return state.captureDraft !== null && !sameKinds(state.captureDraft, state.captureSaved); }
  function updateCaptureActions() {
    const dirty = captureDirty();
    $('capture-save').disabled = !dirty || state.captureBusy;
    $('capture-reset').disabled = !dirty || state.captureBusy;
    $('capture-fields').disabled = state.captureBusy || !state.data?.capturePlan;
    text($('capture-status'), state.captureBusy ? '正在保存…' : dirty ? '有未保存的更改' : state.data?.capturePlan ? '已保存 · 伴侣下次同步生效' : '接收设置暂不可用');
  }
  function renderCapture(data, force = false) {
    const kinds = detailKinds(data);
    const enabled = (data.capturePlan?.eventKinds || []).filter(kind => kinds.includes(kind));
    const roomChanged = state.captureRoom !== data.roomId;
    if (!state.captureBusy && (roomChanged || state.captureDraft === null || !captureDirty())) state.captureDraft = [...enabled];
    state.captureSaved = enabled; state.captureRoom = data.roomId;
    const signature = JSON.stringify([kinds, state.captureDraft]);
    if (force || signature !== state.captureSignature) {
      state.captureSignature = signature;
      $('capture-kinds').replaceChildren(...kinds.map(kind => kindControl(kind, state.captureDraft?.includes(kind), checked => {
        state.captureDraft = state.captureDraft.filter(value => value !== kind);
        if (checked) state.captureDraft.push(kind);
        state.captureSignature = JSON.stringify([kinds, state.captureDraft]);
        updateCaptureActions();
      })));
    }
    const baseCount = (data.capturePlan?.eventKinds || []).filter(kind => !kinds.includes(kind)).length;
    text($('capture-base'), `基础裁判事件不可关闭${baseCount ? ` · ${baseCount} 种始终接收` : ''}`);
    updateCaptureActions();
  }
  async function saveCapture() {
    if (state.captureBusy || !captureDirty()) return;
    state.captureBusy = true; state.captureGeneration++; updateCaptureActions();
    try {
      const kinds = detailKinds(state.data);
      const response = await fetch('/api/live-test/capture-plan', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ eventKinds: state.captureDraft.filter(kind => kinds.includes(kind)) }),
        signal: AbortSignal.timeout(10000),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || '接收设置保存失败');
      state.data = { ...state.data, capturePlan: data.capturePlan, detailEventKinds: data.detailEventKinds };
      state.captureDraft = null; showError('');
    } catch (error) { showError(error.message || '接收设置保存失败，请重试'); }
    finally {
      state.captureBusy = false;
      renderCapture(state.data, true); renderStream(state.data); renderFeedFilters(state.data); renderFeed(state.data);
    }
  }

  function renderObservers(data) {
    const host = $('observers'); host.replaceChildren();
    const streams = data.streams || []; text($('observer-count'), `${streams.length} 个来源`);
    if (!streams.some(stream => stream.captureId === state.selected)) state.selected = streams[0]?.captureId || '';
    if (!streams.length) { host.append(el('p', 'empty', '等待伴侣发送第一条语义事件。')); renderViewPlayers(null); return; }
    for (const stream of streams) {
      const button = el('button', `observer${stream.captureId === state.selected ? ' selected' : ''}`); button.type = 'button';
      button.setAttribute('aria-pressed', String(stream.captureId === state.selected));
      button.append(el('span', 'name', displayName(stream)), el('span', 'count', `${stream.eventCount ?? 0} 条`));
      button.addEventListener('click', () => { state.selected = stream.captureId; render(state.data); }); host.append(button);
    }
    renderViewPlayers(streams.find(stream => stream.captureId === state.selected));
  }
  function renderViewPlayers(stream) {
    const host = $('view-players');
    if (!stream) { host.replaceChildren(); state.playerSignature = ''; text($('view-player-note'), '收到玩家信息后，可在这里切换。'); return; }
    const scope = JSON.stringify([state.data?.roomId, stream.captureId, stream.sessionId, gameKey(stream)]);
    if (scope !== state.playerScope) { state.playerScope = scope; state.viewedPlayer = 'overview'; }
    const ids = new Set(Object.values(stream.players || {}).map(player => player.playerId));
    for (const id of [stream.localPlayerId, stream.lastRecruitment?.viewPlayerId, stream.lastBoard?.localPlayerId, stream.lastBoard?.opponentPlayerId])
      if (id != null) ids.add(id);
    const players = identifiedPlayers(stream).filter(player => ids.has(player.playerId));
    if (!viewingAll() && !players.some(player => String(player.playerId) === state.viewedPlayer)) state.viewedPlayer = 'overview';
    const choices = [['overview', '视角总览'], ...players.sort(byRoundPlacement)
      .map(player => [String(player.playerId), `${player.playerId === stream.localPlayerId ? '自己 · ' : ''}${playerName(stream, player.playerId)}`])];
    const signature = JSON.stringify([scope, state.viewedPlayer, choices]);
    if (signature === state.playerSignature) return;
    state.playerSignature = signature; host.replaceChildren();
    for (const [id, label] of choices) {
      const button = el('button', `view-player${state.viewedPlayer === id ? ' selected' : ''}`, label); button.type = 'button';
      button.setAttribute('aria-pressed', String(state.viewedPlayer === id)); button.setAttribute('data-player-id', id);
      button.addEventListener('click', () => { state.viewedPlayer = id; render(state.data); }); host.append(button);
    }
    text($('view-player-note'), '查看此观察者可见的玩家；血甲与经济汇合同局已接收的观测。');
  }
  function snapshotMeta(stream, snapshot) {
    const node = el('p', 'snapshot-meta');
    const viewed = snapshot.perspective?.isSpectating === true ? ' · 观战视角' : '';
    text(node, `回合 ${snapshot.gameRound ?? snapshot.round ?? '未知'}${snapshot.phase ? ` · ${phaseName(snapshot.phase)}` : ''}${viewed} · 观察者 ${displayName(stream)} · 观测 ${time(snapshot.observedAt)}`);
    const disabled = state.data?.capturePlan && !state.data.capturePlan.eventKinds?.includes(snapshot.eventKind);
    const source = [];
    if (snapshot.historical) source.push('历史补录');
    if (disabled) source.push('历史快照（详情接收已关闭）');
    if (source.length) node.append(el('span', 'snapshot-source', source.join(' · ')));
    return node;
  }
  function boardSide(stream, title, id, cards) {
    const side = el('section', 'board-side'); side.append(el('h4', '', `${title} · ${playerName(stream, id)}`), entityCards(cards)); return side;
  }
  function lineupView(stream) {
    if (viewingAll()) return stream;
    const id = viewedPlayerId(stream);
    const snapshots = (state.data?.cardSnapshots ?? stream.cardSnapshots ?? []).filter(row => (!row.captureId || row.captureId === stream.captureId)
      && (!row.sessionId || row.sessionId === stream.sessionId) && (!row.gameKey || row.gameKey === gameKey(stream)))
      .map(row => ({ ...(row.data ?? row), eventKind: row.kind ?? row.eventKind, gameRound: row.gameRound ?? row.data?.round,
        sequence: row.sequence, observedAt: row.observedAt, receivedAt: row.receivedAt, sourceId: row.sourceId, phase: row.phase,
        historical: row.historical === true }));
    const latest = (kind, fallback, matches, first = false) => [...snapshots.filter(row => row.eventKind === kind), ...(fallback ? [fallback] : [])]
      .filter(matches).sort((a, b) => first ? (a.sequence ?? 0) - (b.sequence ?? 0) : (b.sequence ?? 0) - (a.sequence ?? 0))[0];
    const recruit = latest('recruitment_snapshot', stream.lastRecruitment, row => row.viewPlayerId === id);
    const battle = latest('board_snapshot', stream.lastBoard, row => row.localPlayerId === id || row.opponentPlayerId === id);
    const shop = latest('shop_snapshot', stream.firstShops?.[stream.gameRound], row => row.gameRound === stream.gameRound
      && (row.viewPlayerId ?? row.playerId ?? row.perspective?.watchedPlayerId ?? stream.localPlayerId) === id, true);
    return { ...stream, lastRecruitment: recruit, lastBoard: battle, firstShops: shop ? { [stream.gameRound]: shop } : {} };
  }
  const lineupCards = cards => cards?.map(value => ({ $card: true, entityId: value.entityId, position: value.position, name: value.name,
    cardId: value.cardId, cardType: value.cardType ?? value.tags?.CARDTYPE, golden: value.golden, attack: value.attack, health: value.health,
    keywords: cardKeywords(value), handLocked: handLocked(value), shield: shieldState(value), darkGifts: giftIds(value), tier: value.metadata?.tavernTier, races: value.metadata?.races ?? value.metadata?.race }));
  function lineupSignature(stream) {
    const snapshot = value => value && [value.eventKind, value.gameRound, value.phase, value.trigger, value.quality,
      value.historical, value.perspective, value.viewPlayerId, value.localPlayerId, value.opponentPlayerId,
      ...['board', 'hand', 'friendlyBoard', 'opponentBoard', 'offers'].map(key => lineupCards(value[key]))];
    // Transport sequence, arrival times, economy and unrelated events do not
    // change a lineup. Keep its mounted images and animation playback intact.
    return JSON.stringify([state.data?.roomId, stream.captureId, stream.sessionId, gameKey(stream), state.viewedPlayer,
      stream.gameRound, stream.phase, stream.localPlayerId, retainedStream(stream), displayName(stream),
      matchPlayers(stream).map(player => [player.playerId, playerName(stream, player.playerId)]),
      state.data?.capturePlan?.eventKinds, snapshot(stream.lastRecruitment), snapshot(stream.lastBoard), snapshot(stream.firstShops?.[stream.gameRound])]);
  }
  const lineupParts = new WeakMap();
  const withoutStats = value => JSON.stringify(value, function(key, field) { return this?.$card && ['attack', 'health'].includes(key) ? undefined : field; });
  function updateLineupStats(root, previous, next) {
    if (!previous || withoutStats(previous) !== withoutStats(next)) return false;
    const cards = [], items = [];
    const collect = value => { if (value?.$card) cards.push(value); else if (Array.isArray(value)) value.forEach(collect); };
    const visit = node => { if (node.className?.split(' ').includes('entity-card')) items.push(node); else for (const child of node.children) visit(child); };
    collect(next); visit(root);
    if (!cards.length || cards.length !== items.length) return false;
    cards.sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || (a.entityId ?? 0) - (b.entityId ?? 0));
    items.forEach((item, index) => {
      const update = node => {
        for (const kind of ['attack', 'health']) if (node.className?.split(' ').includes(kind)) {
          const number = Array.from(node.children).find(child => child.tagName === 'STRONG');
          if (number) text(number, cards[index][kind] ?? '—'); return;
        }
        for (const child of node.children) update(child);
      };
      update(item);
    });
    return true;
  }
  function lineupPart(parent, key, signature, build) {
    let parts = lineupParts.get(parent);
    if (!parts) { parts = new Map(); lineupParts.set(parent, parts); }
    let part = parts.get(key);
    if (!part) { part = { node: el('div', 'lineup-part'), signature: undefined }; parts.set(key, part); parent.append(part.node); }
    const next = JSON.stringify(signature);
    if (part.signature !== next) {
      if (!updateLineupStats(part.node, part.data, signature)) {
        motionObserver.release(part.node); part.node.replaceChildren(); build(part.node);
      }
      part.signature = next; part.data = next == null ? null : JSON.parse(next);
    }
    return part.node;
  }
  function lineupBlock(parent, key, active, className) {
    const part = lineupPart(parent, key, active, node => { if (active) node.append(el('div', `snapshot-block ${className}`)); });
    return part.children[0];
  }
  function retryPortraits(root) {
    const expired = new Set([...portraitFailures].filter(([, retryAt]) => retryAt <= Date.now()).map(([cardId]) => cardId));
    for (const cardId of expired) portraitFailures.delete(cardId);
    const visit = parent => {
      for (const node of parent.children) {
        const cardId = node.getAttribute?.('data-card-id');
        if (expired.has(cardId) && !Array.from(node.children).some(child => child.className?.split(' ').includes('is-loaded')))
          node.replaceChildren(...Array.from(cardPortrait(cardId).children));
        else visit(node);
      }
    };
    visit(root);
  }
  function renderLineups(stream, host) {
    let section = host.children[0];
    if (!section) { section = el('section', 'subsection lineups'); section.append(el('h3', '', '阵容观测')); host.append(section); }
    const meta = snapshot => [snapshot.gameRound, snapshot.phase, snapshot.perspective, snapshot.historical,
      state.data?.capturePlan?.eventKinds?.includes(snapshot.eventKind), displayName(stream)];
    const recruit = viewingAll() || stream.lastRecruitment?.viewPlayerId === viewedPlayerId(stream) ? stream.lastRecruitment : null;
    const currentRecruit = !retainedStream(stream) && recruit && stream.phase === 'recruit' && recruit.gameRound === stream.gameRound;
    const expectsRecruit = !retainedStream(stream) && receives('recruitment_snapshot') && stream.phase === 'recruit' && positive(stream.gameRound)
      && (viewingAll() || viewedPlayerId(stream) === stream.localPlayerId);
    const recruitBlock = lineupBlock(section, 'recruit', recruit ? 'snapshot' : expectsRecruit ? 'missing' : false, 'recruitment-board');
    if (recruit) {
      const block = recruitBlock;
      const subscribed = state.data?.capturePlan?.eventKinds?.includes(recruit.eventKind);
      const label = currentRecruit ? !subscribed ? '招募阶段 · 历史己方阵容（接收已关闭）' : recruit.historical ? '招募阶段 · 历史阵容（历史补录）' : recruit.perspective?.isSpectating ? '招募阶段 · 当前观看方阵容' : '招募阶段 · 最新己方阵容' : `最近招募阵容 · ${recruit.gameRound !== stream.gameRound ? '旧回合记录' : '招募阶段已结束'}`;
      lineupPart(block, 'missing', false, () => {});
      lineupPart(block, 'header', [label, meta(recruit)], node => {
        node.append(el('h4', 'snapshot-title', label), snapshotMeta(stream, recruit));
        if (!currentRecruit) node.append(el('p', 'panel-note', '这份快照来自先前的招募阶段，当前阵容尚未由它确认。'));
      });
      lineupPart(block, 'board', [recruit.viewPlayerId, playerName(stream, recruit.viewPlayerId), recruit.perspective?.isSpectating, lineupCards(recruit.board)],
        node => node.append(boardSide(stream, recruit.perspective?.isSpectating ? '当前观看方' : '己方', recruit.viewPlayerId, recruit.board)));
      lineupPart(block, 'hand', [hasField(recruit, 'hand'), lineupCards(recruit.hand)], node => {
        if (!hasField(recruit, 'hand')) return;
        const hand = el('section', 'board-side hand-board');
        hand.append(el('h4', '', '可见手牌'), entityCards(recruit.hand, '未列出可见手牌；无法推断远端手牌或完整空手。', motionObserver, 'hand')); node.append(hand);
      });
    } else if (recruitBlock) {
      lineupPart(recruitBlock, 'missing', true, node => node.append(el('p', 'snapshot-empty observation-missing', '本回合尚未收到招募阵容快照。')));
    }
    const battle = viewingAll() || [stream.lastBoard?.localPlayerId, stream.lastBoard?.opponentPlayerId].includes(viewedPlayerId(stream)) ? stream.lastBoard : null;
    const expectsBattle = !retainedStream(stream) && receives('board_snapshot') && stream.phase === 'combat' && positive(stream.gameRound)
      && (viewingAll() || viewedPlayerId(stream) === stream.localPlayerId);
    const battleBlock = lineupBlock(section, 'battle', battle ? 'snapshot' : expectsBattle ? 'missing' : false, 'combat-board');
    if (battle) {
      const block = battleBlock;
      const title = battle.trigger === 'combat_setup_complete' ? '最近开战阵容 · 开战边界已确认' : '最近战斗快照 · 开战边界未确认';
      lineupPart(block, 'missing', false, () => {});
      lineupPart(block, 'header', [title, meta(battle), battle.gameRound === stream.gameRound], node => {
        node.append(el('h4', 'snapshot-title', title), snapshotMeta(stream, battle));
        if (battle.gameRound !== stream.gameRound) node.append(el('p', 'panel-note', '旧回合开战记录；本回合对手阵容尚未观测。'));
      });
      for (const [key, id, cards, title] of [['friendly', battle.localPlayerId, battle.friendlyBoard, battle.perspective?.isSpectating ? '当前观看方' : '己方'],
        ['opponent', battle.opponentPlayerId, battle.opponentBoard, '对手']]) {
        const visible = viewingAll() || id === viewedPlayerId(stream);
        lineupPart(block, key, [visible, id, playerName(stream, id), title, lineupCards(cards)], node => { if (visible) node.append(boardSide(stream, title, id, cards)); });
      }
    } else if (battleBlock) lineupPart(battleBlock, 'missing', true, node => node.append(el('p', 'snapshot-empty observation-missing', '本回合尚未收到开战阵容快照。')));
    const observedShop = stream.firstShops?.[stream.gameRound];
    const shopOwner = observedShop?.viewPlayerId ?? observedShop?.playerId ?? observedShop?.perspective?.watchedPlayerId ?? stream.localPlayerId;
    const shop = viewingAll() || shopOwner === viewedPlayerId(stream) ? observedShop : null;
    const expectsShop = !retainedStream(stream) && receives('shop_snapshot') && stream.phase === 'recruit' && positive(stream.gameRound)
      && (viewingAll() || viewedPlayerId(stream) === stream.localPlayerId);
    const shopBlock = lineupBlock(section, 'shop', shop ? 'snapshot' : expectsShop ? 'missing' : false, 'shop-board');
    if (shopBlock) {
      lineupPart(shopBlock, 'header', shop ? meta(shop) : null, node => {
        node.append(el('h4', 'snapshot-title', '本回合首次观测商店'));
        if (shop) node.append(snapshotMeta(stream, shop), el('p', 'panel-note', '首个已接收快照可能晚于回合开始；未确认回合初始商店。'));
        else node.append(el('p', 'snapshot-empty observation-missing', '本回合尚无商店快照。'));
      });
      lineupPart(shopBlock, 'offers', [!!shop, lineupCards(shop?.offers)], node => { if (shop) node.append(entityCards(shop.offers, '快照未列出商品；不据此推断商店为空。')); });
    }
    section.hidden = !(recruitBlock || battleBlock || shopBlock);
    section.className = section.hidden ? 'lineups-empty' : 'subsection lineups';
  }
  const knownNumber = value => typeof value === 'number' && Number.isFinite(value);
  const delta = (before, after) => knownNumber(before) && knownNumber(after) ? Math.max(0, before - after) : null;
  function playerDamage(stream, player) {
    if (Array.isArray(player.damageHistory)) return player.damageHistory;
    return (stream.lifeChanges || []).filter(change => change.playerId === player.playerId).map(change => {
      const healthLoss = delta(change.before?.health, change.after?.health);
      const armorLoss = delta(change.before?.armor, change.after?.armor);
      return { ...change, healthBefore: change.before?.health, healthAfter: change.after?.health,
        armorBefore: change.before?.armor, armorAfter: change.after?.armor,
        damage: healthLoss === null || armorLoss === null ? null : healthLoss + armorLoss,
        opponentPlayerId: null, attribution: 'unknown' };
    }).filter(change => (delta(change.healthBefore, change.healthAfter) ?? 0) > 0 || (delta(change.armorBefore, change.armorAfter) ?? 0) > 0);
  }
  function darkGiftText(gift) {
    if (!gift) return '—';
    if (gift.remaining == null && gift.used == null) return '—';
    return `剩余 ${gift.remaining ?? '—'} · 已用 ${gift.used ?? '—'}`;
  }
  const economyValue = (economy, key) => economy?.[key] ?? '未知';
  const economyExpected = (stream, player) => expectsRecruitment(stream, player, 'economy_snapshot', 'economy_changed');
  const counterExpected = (stream, player) => expectsRecruitment(stream, player, 'recruitment_counters');
  const currentEconomy = (stream, economy) => (economy?.reports?.length ? economy.reports : [economy])
    .some(report => !retainedStream(stream) && currentObservation(stream, report));
  const currentCounters = (stream, player) => player?.recruitmentCounters
    ? !retainedStream(stream) && player.recruitmentCounters.round === stream.gameRound
      && (player.recruitmentCounters.reports?.length ? player.recruitmentCounters.reports : [player.recruitmentCounters])
        .some(report => currentObservation(stream, report) && (report.lastObservedRound == null || report.lastObservedRound === stream.gameRound))
    : player?.rerollsThisRound != null && player.gameRound === stream.gameRound;
  const economyConflict = player => player?.economy?.issues?.length
    || player?.issues?.some(issue => issue.startsWith('economy_') || issue === 'finalCoinCap_conflict');
  const showEconomy = (stream, player) => player?.economy || player?.observedPeakCoinCap != null || player?.finalCoinCap != null
    || player?.observedPeakCoinCapEvidence?.length || player?.finalCoinCapEvidence?.length || economyConflict(player) || economyExpected(stream, player);
  const showCounters = (stream, player) => player?.recruitmentCounters || player?.rerollsThisRound != null || counterExpected(stream, player);
  function economyPoint(economy, stream) {
    if (!economy) return '尚无经济观测';
    return `第 ${economy.gameRound ?? '未知'} 回合${currentEconomy(stream, economy) ? '观测' : '历史观测'}，不是实时余额`;
  }
  function economyDetails(stream, player, placement = 'roster') {
    const details = el('details', 'player-economy');
    details.setAttribute('data-disclosure-key', JSON.stringify([state.data?.roomId, stream.captureId, stream.sessionId, gameKey(stream), player?.playerId, placement, 'economy']));
    details.append(el('summary', '', '经济详情与来源'));
    const economy = player?.economy;
    details.append(el('p', 'economy-values', `资源 ${economyValue(economy, 'resources')} · 已用资源 ${economyValue(economy, 'resourcesUsed')} · 临时金币（日志值） ${economyValue(economy, 'tempResources')}`),
      el('p', 'economy-values', `金币余额 ${economyValue(economy, 'availableCoins')} · 铸币上限 ${economyValue(economy, 'coinCap')}`),
      el('p', 'panel-note', '临时金币显示日志原值；消费后剩余多少临时金币未核验。'),
      el('p', 'economy-point', economyPoint(economy, stream)),
      el('p', 'economy-peak', `已观测铸币上限峰值 ${player?.observedPeakCoinCap ?? '未知'}；仅覆盖已接收观测，整局全局峰值未核验。`));
    if (player?.finalCoinCap != null || player?.finalCoinCapEvidence?.length || player?.finalCoinCapEvidence?.eventId || stream.phase === 'complete')
      details.append(el('p', 'economy-final', `局末同一事件铸币上限 ${player?.finalCoinCap ?? '未知'}`));
    if (economyConflict(player))
      details.append(el('p', 'economy-issue', '经济来源存在冲突；冲突数值显示为未知，逐来源证据保留如下。'));
    const reports = economy?.reports ?? (economy ? [economy] : []);
    for (const report of reports) {
      details.append(el('p', 'economy-source', `观察者 ${report.deviceName ?? report.observerPlayerId ?? displayName(stream)} · 第 ${report.gameRound ?? '未知'} 回合 · ${phaseName(report.phase)} · 观测 ${time(report.observedAt)} · 接收 ${time(report.receivedAt)} · 来源 ${report.sourceId ?? '未知'} · 顺序 ${report.sequence ?? '未知'} · 事件 ${report.eventId ?? '未知'}`),
        el('p', 'economy-source-values', `金币余额 ${report.availableCoins ?? '未知'} · 临时金币（日志值） ${report.tempResources ?? '未知'} · 铸币上限 ${report.coinCap ?? '未知'}`));
      const evidence = [report.coinCapEvidence, report.availableCoinsEvidence, report.stateQuality,
        report.evidence, report.resourceCapRule].filter(value => value != null).map(safe).join(' · ');
      if (evidence) details.append(el('p', 'economy-evidence', evidence));
    }
    const raw = jsonDisclosure('经济原始证据与峰值 / 局末时点', { economy,
      observedPeakCoinCap: player?.observedPeakCoinCap ?? null, finalCoinCap: player?.finalCoinCap ?? null,
      observedPeakCoinCapEvidence: player?.observedPeakCoinCapEvidence ?? null,
      finalCoinCapEvidence: player?.finalCoinCapEvidence ?? null }, JSON.stringify([state.data?.roomId, stream.captureId, stream.sessionId, gameKey(stream), player?.playerId, placement, 'economy-evidence']));
    raw.className = 'economy-raw'; details.append(raw);
    return details;
  }
  function recruitmentCounterValue(stream, player, key) {
    const counters = player?.recruitmentCounters;
    const roundValue = key.endsWith('ThisRound');
    const sameRound = counters ? currentCounters(stream, player) : player?.gameRound == null || player.gameRound === stream.gameRound;
    if (roundValue && !sameRound) return '—';
    const value = counters?.[key] ?? (key === 'refreshesThisRound' ? player?.rerollsThisRound : null);
    if (!Number.isSafeInteger(value) || value < 0) return '—';
    return sameRound && counters?.[roundValue ? 'roundComplete' : 'gameComplete'] ? String(value) : `≥${value}（部分观测）`;
  }
  function recruitmentCounterDetails(stream, player, placement = 'local') {
    const details = el('details', 'recruitment-counters');
    details.setAttribute('data-disclosure-key', JSON.stringify([state.data?.roomId, stream.captureId, stream.sessionId,
      gameKey(stream), player?.playerId, placement, 'recruitment-counters']));
    details.append(el('summary', '', '招募计数完整性与来源'));
    const counters = player?.recruitmentCounters;
    if (!counters) {
      details.append(el('p', 'panel-note', player?.rerollsThisRound == null ? '尚无客户端计数结论；次数与消耗未知。' : '旧客户端兼容：刷新仅为已接收操作下界，金币消耗与完整性未知。'));
      return details;
    }
    const observedCurrent = currentCounters(stream, player), roundComplete = observedCurrent && counters.roundComplete;
    details.append(el('p', 'counter-completeness', `本回合 ${roundComplete ? '连续完整至最近观测' : '部分观测 / 未知'} · 本局 ${observedCurrent && counters.gameComplete ? '连续完整至最近观测' : '部分观测 / 未知'}`),
      el('p', 'panel-note', counters.mode === 'legacy' ? '旧客户端兼容下界；来源中重复描述不相加，金币消耗未知。' : '计数来自客户端累计结论；部分观测显示下界。完整表示从作用域开始连续采集至最近观测，并非回合或对局已结束。'));
    if (counters.lastObservedRound !== stream.gameRound)
      details.append(el('p', 'counter-stale', `最近计数来自第 ${counters.lastObservedRound ?? '未知'} 回合；本回合未知，本局保留已观测下界。`));
    if (counters.issues?.length) details.append(el('p', 'counter-issue', counters.issues.includes('player_account_conflict')
      ? '同一玩家 ID 对应不同账号；计数显示未知，保留各账号来源。'
      : '来源累计值不同，展示各来源最大已观测下界；完整性按同一来源核验。'));
    for (const report of counters.reports ?? []) {
      details.append(el('p', 'counter-source', `观察者 ${report.deviceName ?? report.observerPlayerId ?? displayName(stream)} · 玩家 ${report.playerId ?? '未知'} · 第 ${report.round ?? '未知'} 回合 · 观测 ${time(report.observedAt)} · 接收 ${time(report.receivedAt)} · 来源 ${report.sourceId ?? '未知'} · 顺序 ${report.sequence ?? '未知'} · 事件 ${report.eventId ?? '未知'}`),
        el('p', 'counter-source-values', `刷新 ${report.refreshesThisRound ?? '未知'} / ${report.refreshesThisGame ?? '未知'} · 消耗金币 ${report.coinsSpentThisRound ?? '未知'} / ${report.coinsSpentThisGame ?? '未知'}（本回合 / 本局）`));
      const account = value => value?.hi != null && value?.lo != null ? `${value.hi}:${value.lo}` : '未知';
      details.append(el('p', 'counter-scope', `玩家账号 ${account(report.playerAccountId)} · 观察者账号 ${account(report.observerAccountId)} · ${report.perspective?.isSpectating === true ? '观战视角' : report.perspective?.isSpectating === false ? '本机视角' : '视角未知'} · 观看玩家 ${report.perspective?.watchedPlayerId ?? '未知'}`));
    }
    const raw = jsonDisclosure('客户端计数原始证据', counters, JSON.stringify([state.data?.roomId, stream.captureId,
      stream.sessionId, gameKey(stream), player?.playerId, placement, 'recruitment-counter-evidence']));
    raw.className = 'counter-raw'; details.append(raw); return details;
  }
  function renderBattleFacts(stream, host) {
    const player = matchPlayers(stream).find(player => player.playerId === viewedPlayerId(stream));
    const facts = el('section', 'battle-facts'); facts.setAttribute('aria-label', viewingAll() ? '本地玩家战棋状态' : '所选玩家战棋状态');
    const expectedCounters = counterExpected(stream, player), expectedEconomy = economyExpected(stream, player);
    const values = [['酒馆本数', player?.tavernTier == null ? '—' : `${player.tavernTier} 本`, player?.tavernTier != null || player?.issues?.includes('tavernTier_conflict')],
      ['黑暗之赐', darkGiftText(player?.darkGift), player?.darkGift || player?.issues?.includes('darkGift_conflict')],
      ...[['refreshesThisRound', '本回合刷新次数'], ['refreshesThisGame', '本局刷新次数'],
        ['coinsSpentThisRound', '本回合已观测消耗金币'], ['coinsSpentThisGame', '本局已观测消耗金币']].map(([key, label]) =>
        [label, recruitmentCounterValue(stream, player, key), fieldVisible(player?.recruitmentCounters, key, expectedCounters)
          || key === 'refreshesThisRound' && player?.rerollsThisRound != null]),
      ['金币余额', economyValue(player?.economy, 'availableCoins'), fieldVisible(player?.economy, 'availableCoins', expectedEconomy)],
      ['临时金币（日志值）', economyValue(player?.economy, 'tempResources'), fieldVisible(player?.economy, 'tempResources', expectedEconomy)]];
    for (const [label, value, visible] of values) {
      if (!visible) continue;
      const fact = el('div', 'battle-fact'); fact.append(el('span', 'label', label), el('strong', '', value)); facts.append(fact);
    }
    host.append(facts);
    if (expectedCounters && !currentCounters(stream, player))
      host.append(el('p', 'observation-missing', '已收到本回合玩家快照，尚未收到客户端招募计数。'));
    if (showCounters(stream, player)) host.append(recruitmentCounterDetails(stream, player));
    if (showEconomy(stream, player)) {
      if (expectedEconomy && !currentEconomy(stream, player?.economy)) host.append(el('p', 'observation-missing', '经济接收已启用；已收到本回合玩家快照，本回合尚无经济观测。'));
      if (player?.economy || !expectedEconomy) host.append(el('p', 'economy-point', economyPoint(player?.economy, stream)));
      host.append(economyDetails(stream, player, 'local'));
    }
  }
  function playerLoadout(player) {
    return globalThis.ZooPlayerLoadout.render(player, { document });
  }
  function renderMatchPlayers(stream, host, focusedKey) {
    const all = matchPlayers(stream);
    const players = identifiedPlayers(stream).filter(player => viewingAll() || player.playerId === viewedPlayerId(stream)).sort(byRoundPlacement);
    const section = el('section', 'subsection match-players');
    section.append(el('h3', '', viewingAll() ? `全员血甲 · ${players.length} 位已识别玩家` : '所选玩家血甲'), el('p', 'panel-note', '按已观测回合榜位排列。悬停、聚焦或展开血甲查看入血记录；悬停技能与饰品查看说明。'));
    const roster = el('div', 'match-roster'); let focusTarget, restoringFocus = false;
    if (viewingAll() && players.length < all.length) section.append(el('p', 'panel-note', `另有 ${all.length - players.length} 个未绑定操作主体；尚无选手身份或英雄状态证据，不计入参赛名单。`));
    for (const player of players) {
      const item = el('article', `match-player${player.playerId === stream.localPlayerId ? ' local-player' : ''}`);
      item.setAttribute('data-player-id', player.playerId);
      const name = playerName(stream, player.playerId), label = el('div', 'match-player-label');
      label.append(el('strong', 'match-player-name', name), el('span', 'match-player-tier', player.tavernTier == null ? '本数 —' : `${player.tavernTier} 本`));
      if (player.playerId === stream.localPlayerId) label.append(el('span', 'local-player-label', '本机'));
      if (player.placement != null) label.append(el('span', 'match-player-placement', `榜位 ${player.placement}`));
      if (player.finalPlacement != null) label.append(el('span', 'match-player-placement', `最终第 ${player.finalPlacement} 名`));
      if (player.eliminated === true) label.append(el('span', 'match-player-outcome', player.playState === 'CONCEDED' ? '已投降' : '已出局'));
      const history = playerDamage(stream, player);
      const details = el('details', 'player-damage');
      const key = `${gameKey(stream)}:${player.playerId}`;
      let hovering = state.hoveredDamage.has(key), focused = false;
      const syncOpen = () => { details.open = state.openDamage.has(key) || !state.dismissedDamage.has(key) && (hovering || focused); };
      syncOpen();
      details.addEventListener('mouseenter', () => {
        if (!hovering) state.dismissedDamage.delete(key);
        hovering = true; state.hoveredDamage.add(key); syncOpen();
      });
      details.addEventListener('mouseleave', () => { hovering = false; state.hoveredDamage.delete(key); syncOpen(); });
      details.addEventListener('focusin', () => {
        focused = true;
        if (!restoringFocus) state.dismissedDamage.delete(key);
        syncOpen();
      });
      details.addEventListener('focusout', event => { focused = Boolean(event.relatedTarget && details.contains(event.relatedTarget)); syncOpen(); });
      const summary = el('summary', 'player-vitals');
      summary.setAttribute('data-damage-key', key);
      summary.setAttribute('aria-label', `${name}，生命 ${player.health ?? '未知'}，护甲 ${player.armor ?? '未知'}，查看入血记录`);
      summary.addEventListener('click', event => {
        event.preventDefault();
        if (state.openDamage.has(key)) { state.openDamage.delete(key); state.dismissedDamage.add(key); }
        else { state.openDamage.add(key); state.dismissedDamage.delete(key); }
        syncOpen();
      });
      summary.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault(); state.openDamage.delete(key); state.dismissedDamage.add(key);
        syncOpen();
      });
      if (key === focusedKey) focusTarget = summary;
      summary.append(el('span', 'player-health', `生命 ${player.health ?? '—'}`), el('span', 'player-armor', `护甲 ${player.armor ?? '—'}`), el('span', 'vitals-disclosure', '入血记录'));
      const panel = el('div', 'damage-history');
      panel.append(el('strong', 'damage-history-title', `${name} · 入血记录`));
      if (!history.length) panel.append(el('p', 'damage-empty', '尚未观测到入血记录；不据此推断未受伤。'));
      const list = el('ol', 'damage-list');
      for (const change of history.slice().reverse()) {
        const row = el('li', 'damage-row');
        const source = change.opponentPlayerId == null ? '来源未确认' : `来自 ${playerName(stream, change.opponentPlayerId)}`;
        row.append(el('strong', 'damage-round', `第 ${change.gameRound ?? '—'} 回合 · ${source}`), el('span', 'damage-amount', `入血 ${change.damage ?? '—'}`));
        row.append(el('span', 'damage-values', `生命 ${change.healthBefore ?? '—'} → ${change.healthAfter ?? '—'} · 护甲 ${change.armorBefore ?? '—'} → ${change.armorAfter ?? '—'}`));
        list.append(row);
      }
      panel.append(list);
      if (player.issues?.length) panel.append(el('p', 'damage-issue', '来源存在冲突；冲突数值显示为未知。'));
      details.append(summary, panel); item.append(label);
      const loadout = playerLoadout(player); if (loadout.children.length) item.append(loadout);
      item.append(details);
      if (showCounters(stream, player)) item.append(recruitmentCounterDetails(stream, player, 'roster'));
      if (showEconomy(stream, player)) item.append(economyDetails(stream, player)); roster.append(item);
    }
    if (!players.length) roster.append(el('p', 'snapshot-empty', '尚未识别本局玩家，血甲未知。'));
    section.append(roster); host.append(section);
    if (focusTarget) {
      restoringFocus = true; focusTarget.focus({ preventScroll: true }); restoringFocus = false;
    }
  }
  function renderStream(data) {
    const stream = (data.streams || []).find(value => value.captureId === state.selected);
    const focusedKey = document.activeElement?.getAttribute?.('data-damage-key');
    const host = $('stream'); const previous = keepDisclosures(host);
    if (!state.streamSlots) {
      state.streamSlots = { top: el('div', 'stream-top'), lineups: el('div', 'stream-lineups'), bottom: el('div', 'stream-bottom') };
      host.replaceChildren(...Object.values(state.streamSlots));
    }
    const { top, lineups, bottom } = state.streamSlots;
    top.replaceChildren(); bottom.replaceChildren();
    if (!stream) {
      text($('stream-title'), '选择一个观察者'); text($('stream-status'), '');
      top.append(el('p', 'empty', '在上方选择观察者，查看采集信息。'));
      motionObserver?.disconnect(); lineups.replaceChildren(); state.lineupSignature = ''; return;
    }
    text($('stream-title'), viewingAll() ? displayName(stream) : playerName(stream, viewedPlayerId(stream)));
    text($('stream-status'), `${displayName(stream)} · ${stream.eventCount ?? 0} 条事件 · ${time(stream.lastReceivedAt)}`);
    const head = el('div', 'stream-header');
    head.append(el('h3', '', stream.gameUuid ? `游戏 ${stream.gameUuid}` : '游戏标识待确认'), el('span', 'tag', stream.sessionId ? `会话 ${stream.sessionId.slice(0, 8)}` : '无会话')); top.append(head);
    if (retainedStream(stream)) top.append(el('p', 'panel-note', '伴侣正在等待新局；以下为上一局保留的观测记录，不代表当前游戏状态。'));
    const counters = viewingAll() ? Object.values(stream.counters || {}) : [stream.counters?.[viewedPlayerId(stream)]].filter(Boolean);
    const observedCount = key => counters.some(value => Number.isSafeInteger(value[key]))
      ? counters.reduce((sum, value) => sum + (Number.isSafeInteger(value[key]) ? value[key] : 0), 0) : null;
    const values = [[retainedStream(stream) ? '最近记录回合' : '当前回合', stream.gameRound || null], [retainedStream(stream) ? '记录阶段' : '阶段', stream.phase && stream.phase !== 'unknown' ? phaseName(stream.phase) : null],
      [viewingAll() ? '本地玩家' : '查看玩家', viewedPlayerId(stream) == null ? null : playerName(stream, viewedPlayerId(stream))],
      ['已识别玩家', identifiedPlayers(stream).length], ['已观测升本', observedCount('observedUpgrades')], ['已观测三连', observedCount('observedTriples')],
      ['游戏版本', hasField(stream, 'gameBuild') ? stream.gameBuild ?? '未核验' : null]];
    const facts = el('div', 'facts');
    for (const [label, value] of values) { if (value == null) continue; const fact = el('div', 'fact'); fact.append(el('span', 'label', label), el('strong', '', safe(value))); facts.append(fact); }
    top.append(facts); renderBattleFacts(stream, top);
    const projected = lineupView(stream), signature = lineupSignature(projected);
    if (state.lineupSignature !== signature) {
      const scope = JSON.stringify([data.roomId, stream.captureId, stream.sessionId, gameKey(stream), state.viewedPlayer]);
      if (scope !== state.lineupScope) { motionObserver.disconnect(); lineups.replaceChildren(); state.lineupScope = scope; }
      renderLineups(projected, lineups); state.lineupSignature = signature;
    }
    renderMatchPlayers(stream, bottom, focusedKey); renderSemanticDetails(stream, bottom);
    restoreDisclosures(host, previous);
  }

  function renderSemanticDetails(stream, host) {
    const section = el('section', 'subsection observation-summary'); section.append(el('h3', '', '最新观测摘要'));
    const grid = el('div', 'observation-grid');
    const groups = [['economySnapshots', '资源观测'], ['combatStarts', '开战保护'], ['outcomes', '出局状态'],
      ['selections', '最近发现选择'], ['actions', '最近招募操作'], ['combatSteps', '最近战斗变化']];
    const labels = { WON: '胜出', LOST: '已出局', CONCEDED: '已投降', PLAYING: '对局中',
      buy: '购买', sell: '出售', play: '打出', buy_minion: '购买随从', sell_minion: '出售随从',
      upgrade_tavern: '升本', refresh_shop: '刷新商店', attack: '攻击', death: '死亡' };
    const flag = value => value === true ? '有' : value === false ? '无' : '未知';
    for (const [key, label] of groups) {
      const rows = observedRows(stream, key, viewingAll() ? null : viewedPlayerId(stream));
      const expectedProtection = key === 'combatStarts' && stream.phase === 'combat' && positive(stream.gameRound)
        && receives('combat_start_protection') && currentPlayerObservation(stream, viewedPlayerId(stream));
      const currentProtection = expectedProtection && observedRows(stream, key, viewedPlayerId(stream))
        .findLast(row => currentObservation(stream, row));
      const row = currentProtection || rows.at(-1), d = row?.data ?? row;
      if (!row && !expectedProtection) continue;
      const card = el('article', 'observation-card'); card.append(el('h4', '', label));
      let value = '本回合尚未收到开战保护快照。';
      if (d) {
        if (key === 'economySnapshots') {
          const economy = d.after ?? d;
          const expected = currentObservation(stream, row) && receives('economy_snapshot', 'economy_changed');
          value = compactFields(economy, [['resources', '资源'], ['resourcesUsed', '已用'], ['tempResources', '临时']], expected) || '已收到资源观测，字段未提供。';
        } else if (key === 'combatStarts') {
          const player = d.players?.find(player => player.playerId === viewedPlayerId(stream));
          value = player ? compactFields(player, [['damageCap', '伤害上限'], ['iceBlock', '寒冰屏障', flag], ['immune', '免疫', flag]], Boolean(currentProtection))
            || '已收到保护观测，字段未提供。' : '快照未提供所选玩家的保护字段。';
        } else if (key === 'outcomes') {
          const finalPlacement = positive(d.finalPlacement) ? d.finalPlacement
            : d.placementStatus === 'final' && positive(d.placement) ? d.placement : null;
          const outcome = labels[d.playState] || d.playState || (finalPlacement != null && typeof d.eliminated === 'boolean'
            ? d.eliminated ? '已出局' : '未出局' : '状态未知');
          value = `${playerName(stream, d.playerId)} · ${outcome}${d.placement != null ? ` · 榜位 ${d.placement}` : ''}${finalPlacement != null ? ` · 最终第 ${finalPlacement} 名` : ''}`;
        }
        else if (key === 'selections') {
          const names = (d.selected ?? []).map(card => typeof card === 'string' ? card : card.name || card.cardId).filter(Boolean);
          const awaiting = ['selection_opened', 'selection_updated', 'selection_snapshot', 'dark_gift_opportunity'].includes(row.kind ?? row.eventKind);
          if (d.category === 'hero_selection') {
            text(card.children[0], '英雄选择'); card.setAttribute('data-selection-category', 'hero_selection');
            const disclosed = cards => Array.isArray(cards) ? cards.filter(value => value && typeof value === 'object' && !Array.isArray(value)) : [];
            const candidates = disclosed(d.candidates), selected = disclosed(d.selected);
            const confirmed = ['selection_picked', 'selection_resolved', 'selection_chosen'].includes(row.kind ?? row.eventKind);
            value = confirmed && names.length ? `已选英雄：${names.join('、')}`
              : confirmed && d.selectedEntityId != null ? `已确认英雄实体 ${d.selectedEntityId}，名称未知`
                : confirmed ? '已收到选择确认，具体英雄未提供' : '等待服务器确认选择';
            const choices = el('section', 'hero-selection-candidates');
            choices.append(el('h5', '', candidates.length ? `已观测 ${candidates.length} 个英雄候选` : '英雄候选未知'),
              entityCards(candidates, '未提供英雄候选；无法确认候选数量。', motionObserver, 'hand'),
              el('p', 'muted', '候选仅按已观测记录列出，完整数量未确认。'));
            card.append(choices);
            if (confirmed && selected.length) {
              const picked = el('section', 'hero-selection-picked');
              picked.append(el('h5', '', '已选英雄'), entityCards(selected, '', motionObserver, 'hand')); card.append(picked);
            }
          } else value = names.length ? names.join('、') : d.selectedEntityId != null ? `已选实体 ${d.selectedEntityId}`
            : awaiting ? '已观测候选，等待选择结果' : '选择结果未提供';
        } else value = labels[d.action] || d.action || KIND_LABELS[row.kind] || '已收到变化';
      }
      card.append(el('p', `observation-value${row ? '' : ' observation-missing'}`, value));
      if (row && expectedProtection && !currentProtection)
        card.append(el('p', 'observation-missing', '本回合尚未收到开战保护快照。'));
      if (row) {
        const point = [d.playerId ?? d.viewPlayerId ? playerName(stream, d.playerId ?? d.viewPlayerId) : '',
          row.gameRound ?? d.round ? `第 ${row.gameRound ?? d.round} 回合` : '', row.observedAt ? time(row.observedAt) : ''].filter(Boolean);
        card.append(el('small', 'muted', point.join(' · ')), jsonDisclosure('观测原始证据', row,
          JSON.stringify([state.data?.roomId, stream.captureId, stream.sessionId, gameKey(stream), state.viewedPlayer, key, evidenceKey(row)])));
      }
      grid.append(card);
    }
    if (grid.children.length) { section.append(grid); host.append(section); }
  }

  function renderFeedFilters(data) {
    const kinds = [...new Set([...(data.capturePlan?.eventKinds || []), ...detailKinds(data), ...(data.events || []).map(event => event.kind)])].sort();
    for (const kind of kinds) if (!state.knownFeedKinds.has(kind)) {
      state.knownFeedKinds.add(kind);
      if (state.feedMode === 'all' || state.feedMode === 'base' && !detailKinds(data).includes(kind)) state.feedKinds.add(kind);
    }
    const signature = JSON.stringify([kinds, [...state.feedKinds].sort()]);
    if (signature !== state.feedSignature) {
      state.feedSignature = signature;
      $('feed-kinds').replaceChildren(...kinds.map(kind => kindControl(kind, state.feedKinds.has(kind), checked => {
        state.feedMode = 'custom';
        if (checked) state.feedKinds.add(kind); else state.feedKinds.delete(kind);
        state.feedSignature = ''; renderFeedFilters(state.data); renderFeed(state.data);
      })));
    }
    text($('filter-summary'), `显示的事件类型 · ${kinds.filter(kind => state.feedKinds.has(kind)).length} / ${kinds.length}`);
    const streams = data.streams || [];
    const observerSignature = JSON.stringify(streams.map(stream => [stream.captureId, displayName(stream)]));
    if (observerSignature !== state.observerSignature) {
      state.observerSignature = observerSignature;
      const all = el('option', '', '全部观察者'); all.value = '';
      $('feed-observer').replaceChildren(all, ...streams.map(stream => { const option = el('option', '', displayName(stream)); option.value = stream.captureId; return option; }));
      if (!streams.some(stream => stream.captureId === state.feedObserver)) state.feedObserver = '';
      $('feed-observer').value = state.feedObserver;
    }
  }
  function renderFeed(data) {
    const host = $('feed'); const previous = keepDisclosures(host); host.replaceChildren(); const all = data.events || [];
    const events = all.filter(event => state.feedKinds.has(event.kind) && (!state.feedObserver || event.captureId === state.feedObserver));
    text($('event-count'), `显示 ${events.length} / ${all.length} 条`);
    if (!events.length) { host.append(el('p', 'empty', all.length ? '当前筛选下没有事件。' : '等待语义事件。')); return; }
    for (const event of events.slice().reverse()) {
      const row = el('div', 'event'); const main = el('div', 'event-main');
      main.append(el('div', 'event-kind', `${KIND_LABELS[event.kind] || event.kind} · ${event.kind}`), el('div', 'event-summary', event.summary || ''));
      const details = el('details', 'event-details');
      details.setAttribute('data-disclosure-key', JSON.stringify([data.roomId, event.captureId, event.sessionId, evidenceKey(event)]));
      details.append(el('summary', '', '查看详情 / 证据字段'));
      details.append(el('div', 'event-evidence-meta', [`来源 ${event.sourceId || '未知'}`, `偏移 ${event.offset ?? '未知'}`, `质量 ${event.quality || '未知'}`, event.eventId ? `事件 ${event.eventId}` : '事件 ID 未知'].join(' · ')));
      const evidence = el('pre', 'event-evidence-json', event.data == null ? '无结构化字段' : safe(event.data));
      details.append(evidence); main.append(details);
      const observer = (data.streams || []).find(stream => stream.captureId === event.captureId);
      row.append(main, el('div', 'event-meta', `${event.gameRound ? `回合 ${event.gameRound} · ` : ''}${phaseName(event.phase)} · 接收 ${time(event.receivedAt)} · ${observer ? displayName(observer) : event.observerPlayerId || '观察者未知'}`)); host.append(row);
    }
    restoreDisclosures(host, previous);
  }
  function setFeedKinds(mode) {
    const details = detailKinds(state.data); state.feedKinds.clear(); state.feedMode = mode;
    for (const kind of state.knownFeedKinds) if (mode === 'all' || mode === 'base' && !details.includes(kind)) state.feedKinds.add(kind);
    state.feedSignature = ''; renderFeedFilters(state.data); renderFeed(state.data);
  }
  function renderPairings(data) {
    const host = $('pairings'); host.replaceChildren(); const pairs = data.pairings || [];
    if (!pairs.length) { host.append(el('p', 'empty', '尚未收到战斗对位。')); return; }
    for (const pair of pairs) {
      const row = el('div', 'pairing'); const main = el('div', 'pairing-main');
      main.append(el('strong', '', `回合 ${pair.gameRound} · ${pair.playerIds.join(' ↔ ')}`), el('div', 'event-summary', `${pair.reports.length} 次报告 · ${pair.gameKey}`));
      row.append(main, el('div', `status ${pair.status}`, pair.status === 'corroborated' ? '多人印证' : pair.status === 'conflict' ? '存在冲突' : '首报')); host.append(row);
    }
  }
  function render(data) {
    state.data = data; state.renderSignature = JSON.stringify(data);
    const has = (data.streams || []).length > 0; const signal = $('connection');
    const viewState = data.viewState ?? data.collectorPresence?.state;
    text(signal, `${data.simulation ? '日志模拟 · ' : ''}${viewState === 'simulation_seating' ? '八席已入座 · 等待分配动物' : viewState === 'simulation_ready' ? '动物已分配 · 等待回放开始' : viewState === 'waiting_game' ? '伴侣已连接 · 等待开局' : viewState === 'syncing_game' ? '正在同步新对局' : has ? '已收到实时事件' : '等待伴侣事件'}`); signal.className = `status-pill ${has ? 'ok' : ''}`;
    renderSummary(data); renderCoverage(data); renderWebsite(data); renderCapture(data); renderObservers(data); renderStream(data); renderFeedFilters(data); renderFeed(data); renderPairings(data); syncRoundRankings(data);
  }
  async function refresh(event) {
    if (state.busy || state.captureBusy) return; state.busy = true;
    const captureGeneration = state.captureGeneration;
    try {
      const response = await fetch('/api/live-test/dev', { credentials: 'same-origin', cache: 'no-store',
        ...(state.devEtag ? { headers: { 'If-None-Match': state.devEtag } } : {}), signal: AbortSignal.timeout(8000) });
      if (response.status === 304 && state.data) {
        const recovering = !$('error').hidden; showError(''); if (recovering) render(state.data);
        retryPortraits($('stream')); if (event?.type === 'click') refreshRoundRankings(true); return;
      }
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || '开发观测台暂时无法读取测试房');
      if (captureGeneration !== state.captureGeneration) return;
      state.devEtag = response.headers?.get?.('etag') || '';
      const recovering = !$('error').hidden;
      showError('');
      if (recovering || state.renderSignature !== JSON.stringify(data)) render(data);
      retryPortraits($('stream'));
      if (event?.type === 'click') refreshRoundRankings(true);
    } catch (error) {
      if (captureGeneration !== state.captureGeneration) return;
      showError(error.message || '开发观测台暂时无法读取测试房'); const signal = $('connection'); text(signal, '连接失败'); signal.className = 'status-pill bad';
    }
    finally { state.busy = false; }
  }
  $('refresh').addEventListener('click', refresh);
  $('round-rankings').addEventListener('toggle', () => { if ($('round-rankings').open) return refreshRoundRankings(); });
  $('round-ranking-refresh').addEventListener('click', () => refreshRoundRankings(true));
  $('capture-save').addEventListener('click', saveCapture);
  $('capture-reset').addEventListener('click', () => { state.captureDraft = null; renderCapture(state.data, true); });
  $('feed-observer').addEventListener('change', event => { state.feedObserver = event.target.value; renderFeed(state.data); });
  $('feed-all').addEventListener('click', () => { if (state.data) setFeedKinds('all'); });
  $('feed-base').addEventListener('click', () => { if (state.data) setFeedKinds('base'); });
  $('feed-none').addEventListener('click', () => { if (state.data) setFeedKinds('none'); });
  let examplesRendered = false;
  function renderStyleExamples() {
    if (!$('card-style-samples').open || examplesRendered) return;
    examplesRendered = true;
    const sampleHost = $('card-style-example-cards'), sampleObserver = createMotionObserver();
    sampleHost.append(el('h3', 'snapshot-title', '普通、金色与传说框'), entityCards([
      { name: '血色幸存飞龙 · 普通框', cardId: 'BG35_814', attack: 3, health: 3, keywordFlags: '0' },
      { name: '血色幸存飞龙 · 金框', cardId: 'BG35_814_G', golden: true, attack: 6, health: 6, keywordFlags: '0' },
      { name: '布莱恩·铜须 · 传说框', cardId: 'BG_LOE_077', attack: 2, health: 4, keywordFlags: '0' },
      { name: '布莱恩·铜须 · 金色传说框', cardId: 'TB_BaconUps_045', golden: true, attack: 4, health: 8, keywordFlags: '0' },
    ].map((card, index) => ({ ...card, position: index + 1,
      metadata: index < 2 ? { tavernTier: 1, races: ['DRAGON'] } : { tavernTier: 5, races: [] } })), '', sampleObserver));
    const examples = [
      { name: '骨火巨龙夜之魇 · 传说嘲讽', cardId: 'BG29_815', attack: 16, health: 8, keywordFlags: '22' },
      { name: '骨火巨龙夜之魇 · 金色传说嘲讽', cardId: 'BG29_815_G', golden: true, attack: 32, health: 16, keywordFlags: '22' },
      { name: '烈毒 · 剧毒 · 亡语 · 进击', cardId: 'BG35_814', attack: 9, health: 9, keywordFlags: '330' },
      { name: '烈毒 · 进击', cardId: 'BG35_814', attack: 9, health: 9, keywordFlags: '210' },
      { name: '剧毒 · 进击', cardId: 'BG35_814', attack: 9, health: 9, keywordFlags: '110' },
      { name: '亡语 · 进击', cardId: 'BG35_814', attack: 9, health: 9, keywordFlags: '30' },
      { name: '传说嘲讽 · 圣盾 · 风怒', cardId: 'BG29_815_G', golden: true, attack: 154, health: 182, keywordFlags: 'b' },
    ].map((card, index) => ({ ...card, position: index + 1, metadata: index < 2 || index === 6
      ? { tavernTier: 6, races: ['UNDEAD', 'DRAGON'] } : { tavernTier: 1, races: ['DRAGON'] } }));
    // A separate observer keeps sample motion independent of live refreshes.
    sampleHost.append(el('h3', 'snapshot-title', '传说嘲讽与关键词叠放'), entityCards(examples, '', sampleObserver));
    sampleHost.append(el('h3', 'snapshot-title', '动态关键词、黑暗之赐与法术'), entityCards([
      { name: '左侧圣盾 · 完整辉光', cardId: 'BG35_814', attack: 3, health: 3, keywordFlags: '1' },
      { name: '复生', cardId: 'BG35_814', attack: 3, health: 3, keywordFlags: '80' },
      { name: '潜行 · 风怒', cardId: 'BG35_814', attack: 3, health: 3, keywordFlags: 'c' },
      { name: '强化圣盾 · 完整', cardId: 'BG35_814', attack: 3, health: 3, keywordFlags: '801' },
      { name: '强化圣盾 · 承伤一次', cardId: 'BG35_814', attack: 3, health: 3, keywordFlags: '1801' },
      { name: '强化圣盾 · 承伤两次', cardId: 'BG35_814', attack: 3, health: 3, keywordFlags: '2801' },
      { name: '多重黑暗之赐', cardId: 'BG35_814', attack: 3, health: 3, keywordFlags: '4000', darkGifts: ['BG36_MidGameEffect_000t', 'BG36_MidGameEffect_000t10'] },
      { name: '相同赠礼叠加', cardId: 'BG35_814', attack: 3, health: 3, keywordFlags: '4000', darkGifts: ['BG36_MidGameEffect_000t', 'BG36_MidGameEffect_000t'] },
      { name: '金色潜行 · 边框', cardId: 'BG35_814_G', golden: true, attack: 6, health: 6, keywordFlags: '4' },
      { name: '金色复生 · 原生范围', cardId: 'BG35_814_G', golden: true, attack: 6, health: 6, keywordFlags: '80' },
      { name: '攻血层级 · 潜行 / 圣盾 / 复生', cardId: 'BG35_814', attack: 2467, health: 2374, keywordFlags: '85' },
      { name: '金色攻血层级 · 潜行 / 圣盾 / 复生', cardId: 'BG35_814_G', golden: true, attack: 154, health: 182, keywordFlags: '85' },
      { name: '稳健异变', cardId: 'BG30_804', cardType: 'BATTLEGROUND_SPELL' },
    ], '', sampleObserver));
    sampleHost.append(el('h3', 'snapshot-title', '时空扭曲 · 普通、金色与关键词叠加'), entityCards([
      { name: '时空扭曲烂肠', cardId: 'BG34_Giant_590', attack: 7, health: 3, keywordFlags: '8000' },
      { name: '时空扭曲烂肠 · 金色', cardId: 'BG34_Giant_590_G', golden: true, attack: 14, health: 6, keywordFlags: '8000' },
      { name: '时空扭曲 · 圣盾 · 复生', cardId: 'BG34_Giant_590', attack: 7, health: 3, keywordFlags: '8081' },
    ].map((card, index) => ({ ...card, position: index + 1, metadata: { tavernTier: 3, races: ['UNDEAD'] } })), '', sampleObserver));
    sampleHost.append(el('h3', 'snapshot-title', '十张可见手牌 · 随从与酒馆法术'), entityCards([
      { name: '血色幸存飞龙 · 锁定', cardId: 'BG35_814', cardType: 'MINION', attack: 3, health: 3, keywordFlags: '10000', metadata: { tavernTier: 1, races: ['DRAGON'] } },
      { name: '骨火巨龙夜之魇', cardId: 'BG29_815_G', cardType: 'MINION', golden: true, attack: 32, health: 16, keywordFlags: '22', metadata: { tavernTier: 6, races: ['UNDEAD', 'DRAGON'] } },
      { name: '稳健异变', cardId: 'BG30_804', cardType: 'BATTLEGROUND_SPELL', metadata: { tavernTier: 3 } },
      { name: '布莱恩·铜须', cardId: 'BG_LOE_077', cardType: 'MINION', attack: 2, health: 4 },
      { name: '布莱恩·铜须', cardId: 'TB_BaconUps_045', cardType: 'MINION', golden: true, attack: 4, health: 8 },
      { name: '骨火巨龙夜之魇', cardId: 'BG29_815', cardType: 'MINION', attack: 16, health: 8 },
      { name: '血色幸存飞龙', cardId: 'BG35_814_G', cardType: 'MINION', golden: true, attack: 24, health: 36 },
      { name: '幸运币 · 锁定', cardId: 'GAME_005', cardType: 'SPELL', keywordFlags: '10000' },
      { name: '血色幸存飞龙', cardId: 'BG35_814', cardType: 'MINION', attack: 12, health: 18 },
      { name: '稳健异变', cardId: 'BG30_804', cardType: 'BATTLEGROUND_SPELL' },
    ], '', sampleObserver, 'hand'));
    sampleHost.append(el('h3', 'snapshot-title', '原生星级旗帜 · 一至七星'), entityCards(
      Array.from({ length: 7 }, (_, index) => ({ name: `${index + 1} 星旗帜样例`, cardId: 'BG35_814',
        attack: index === 6 ? 2467 : 3, health: index === 6 ? 2374 : 3, keywordFlags: '0',
        metadata: { tavernTier: index + 1 } })), '', sampleObserver));
  }
  $('card-style-samples').addEventListener('toggle', renderStyleExamples);
  // Browsers can restore an open disclosure before the script attaches.
  renderStyleExamples();
  refresh(); state.timer = window.setInterval(refresh, 2500);
  document.addEventListener('visibilitychange', () => {
    document.documentElement?.setAttribute('data-motion-paused', String(document.hidden));
    for (const controller of motionControllers) controller.sync();
    if (document.hidden) { clearInterval(state.timer); state.timer = 0; }
    else if (!state.timer) { refresh(); state.timer = window.setInterval(refresh, 2500); }
  });
})();
