(() => {
  'use strict';

  const app = document.getElementById('discussion-app');
  const status = document.getElementById('discussion-status');
  const topicDialog = document.getElementById('topic-dialog');
  const identityDialog = document.getElementById('identity-dialog');
  const deleteDialog = document.getElementById('delete-dialog');
  const voteReasonDialog = document.getElementById('vote-reason-dialog');
  const animalBalanceDialog = document.getElementById('animal-balance-dialog');
  let roles = [];
  const workshop = globalThis.ZooDiscussionWorkshop;
  const workshopCategories = workshop?.categories || {'website-theme':'网站主题','skin-effect':'皮肤特效',other:'其他'};
  const battleTag = window.ZooBattleTag || {
    isValid: value => {
      if (typeof value !== 'string') return false;
      const name = String(value ?? '').trim();
      return [...name].length <= 24 && !/[\p{Cc}\p{Cf}]/u.test(name) && /^[^\s#](?:[^#]*[^\s#])?#[0-9]+$/u.test(name);
    },
    pattern: '[^\\s#](?:[^#]*[^\\s#])?#[0-9]+',
    error: '请输入完整战网 ID（名字#数字），总长不超过 24 个字符。',
  };
  const hasValidIdentity = () => !!state.session && !state.session.requiresBattleTag && battleTag.isValid(state.session.name);
  const currentAccount = () => globalThis.ZooAccount?.account || null;
  const judgeAllowed = () => !currentAccount() || currentAccount().canJudge === true;
  function accountIdentity(remembered){
    const account=currentAccount();
    if(!account)return remembered;
    return remembered?.name===account.name&&(remembered.role!=='judge'||judgeAllowed())?remembered:{name:account.name,role:'player'};
  }
  const state = {
    session: null,
    topics: [],
    recommendations: null,
    recommendationCooldownUntil: 0,
    shufflingRecommendations: false,
    total: 0,
    page: 1,
    pageCount: 1,
    limit: 12,
    topicStatus: 'all',
    statusCounts: { pending: 0, accepted: 0, applied: 0, expired: 0, voided: 0 },
    mineCount: 0,
    kind: '',
    requestType: '',
    workshopCategory: '',
    animalId: null,
    newTopicId: null,
    animalFilters: [],
    animalCount: 0,
    query: '',
    selectedId: null,
    selected: null,
    focusedCommentKey: null,
    editingTopic: null,
    editingComment: null,
    deleting: null,
    replyTarget: null,
    pendingVote: null,
    pendingAnimalProposal: null,
    filtersOpen: true,
    filterGroupsOpen: { kind: false, animal: false },
    busy: false,
  };
  const voteRequests = new Set();
  const topicSaves = new WeakSet();
  let recommendationCooldownTimer = null;
  let navigationVersion = 0, listReadVersion = 0, detailReadVersion = 0;
  let pendingTopicView = null;
  let cardView = null;
  let listReturnPoint = null;
  let pendingSkinCreative = new URLSearchParams(location.search).get('compose') === 'skin';
  const listContextKeys = ['page', 'topicStatus', 'kind', 'requestType', 'workshopCategory', 'animalId', 'newTopicId', 'query'];
  const readIdentityKey = () => `${state.session?.name || ''}:${state.session?.role || ''}:${state.session?.token || ''}:${currentAccount()?.id || ''}`;

  const cookie = name => document.cookie.split('; ').find(part => part.startsWith(`${name}=`))?.slice(name.length + 1) || '';
  const setCookie = (name, value) => { document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=31536000; Path=/; SameSite=Lax`; };
  const unescapeCookie = value => { try { return decodeURIComponent(value); } catch { return value; } };
  const readIdentity = () => {
    const name = unescapeCookie(cookie('zoo_display_name')).trim().normalize('NFC');
    const role = unescapeCookie(cookie('zoo_display_role'));
    const token = unescapeCookie(cookie('zoo_discussion_token'));
    return name && ['player', 'judge'].includes(role) ? { name, role, ...(token ? { token } : {}) } : null;
  };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const attr = value => esc(value).replace(/`/g, '&#96;');
  const date = value => value ? new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' }).format(new Date(value)) : '';
  const topicViewCount = topic => Number.isSafeInteger(topic?.viewCount) && topic.viewCount >= 0 ? topic.viewCount : 0;
  const renderTopicViews = topic => `<span class="topic-view-count" data-topic-views="${attr(topic.id)}" role="img" aria-label="${topicViewCount(topic)} 次浏览" title="浏览数；打开详情、皮肤预览或悬浮阅读背面至少 3 秒计入，同一账号每个议题在 1 小时内只计一次"><svg class="topic-stat-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true" focusable="false"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg><span data-topic-view-value>${topicViewCount(topic)}</span></span>`;
  const renderTopicComments = topic => `<span class="topic-comment-count" role="img" aria-label="${topic.commentCount || 0} 条留言" title="留言数"><svg class="topic-stat-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/></svg><span>${topic.commentCount || 0}</span></span>`;
  const profileNameMarkup = (name, identity) => {
    if (identity?.status === 'deleted' || identity?.hidden || identity?.profileUrl === null) return esc(name || '匿名');
    const destination = identity?.profileUrl || (battleTag.isValid(name) ? '/p/' + encodeURIComponent(name.trim()) : '');
    return /^\/(?:u|p)\//.test(destination) ? `<a class="discussion-profile-link" data-profile-link href="${attr(destination)}" target="_blank" rel="noopener" title="查看 ${attr(name)} 的个人主页（新窗口）">${esc(name)}</a>` : esc(name || '匿名');
  };
  const roleOf = author => `<span class="identity-chip"><strong>${profileNameMarkup(author?.name, author)}</strong></span>`;
  const animal = id => roles.find(item => Number(item.id) === Number(id));
  const animalName = id => animal(id)?.name || `动物 ${id}`;
  function renderOriginalMechanism(topic) {
    if (topicKind(topic) !== 'change') return '';
    const role = animal(topic.animalId);
    if (!role || !Number.isSafeInteger(Number(role.id)) || Number(role.id) < 1) return '';
    const summary = role.brief || role.effect || role.skill;
    if (!summary) return '';
    const description = `${role.name}${role.skill ? ` · ${role.skill}` : ''}：${summary}`;
    return `<section class="topic-original-mechanism" data-original-mechanism aria-label="${attr(`${role.name}原机制`)}"><a class="original-mechanism-link" href="/animal.html?id=${Number(role.id)}" target="_blank" rel="noopener" title="${attr(`${description}（点击查看图鉴）`)}" aria-label="${attr(`查看${role.name}角色图鉴（新窗口）`)}"><span class="original-mechanism-label">原机制</span><strong>${esc(role.name)}${role.skill ? ` · ${esc(role.skill)}` : ''}</strong><span class="original-mechanism-arrow" aria-hidden="true">↗</span></a>${role.when ? `<p class="original-mechanism-timing"><span>发动时机</span>${esc(role.when)}</p>` : ''}${role.effect ? `<p class="original-mechanism-effect">${esc(role.effect)}</p>` : ''}${role.brief && role.brief !== role.effect ? `<p class="original-mechanism-brief">${esc(role.brief)}</p>` : ''}${role.rules ? `<p class="original-mechanism-rules">${esc(role.rules)}</p>` : ''}${role.note ? `<p class="original-mechanism-note">${esc(role.note)}</p>` : ''}</section>`;
  }
  const topicStatusLabels = { accepted: '待应用议题', pending: '待采纳议题', applied: '已应用', expired: '已过期', voided: '已作废' };
  const topicStatusNote = { all: '查看当前议题', mine: '查看你发起的议题', pending: '等待社区讨论', accepted: '等待代码调整', applied: '已应用到规则', expired: '14 天内未达到 5 人支持，作者可编辑后重新发布', voided: '反对达到 5 人且多于支持，议题已作废' };
  const topicStatus = value => Object.hasOwn(topicStatusLabels, value) ? value : 'pending';
  const topicIsFrozen = topic => ['accepted', 'applied', 'expired', 'voided'].includes(topicStatus(topic?.status));
  const topicParticipationIsClosed = topic => ['applied', 'expired', 'voided'].includes(topicStatus(topic?.status));
  const topicCanBeEdited = topic => ['pending', 'expired'].includes(topicStatus(topic?.status)) && topic.canEdit === true;
  const topicStatusLabel = value => value === 'mine' ? '我的议题' : value === 'all' ? '全部议题' : topicStatusLabels[topicStatus(value)];
  const topicFilterStatus = value => ['all', 'mine'].includes(value) || Object.hasOwn(topicStatusLabels, value) ? value : 'all';
  const topicExpiryDeadline = topic => topic?.canEdit === true && topicStatus(topic.status) === 'pending' && topic.expiresAt ? Date.parse(topic.expiresAt) : NaN;
  function expiryRemaining(deadline) {
    let seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    const days = Math.floor(seconds / 86400); seconds %= 86400;
    const hours = Math.floor(seconds / 3600); seconds %= 3600;
    const minutes = Math.floor(seconds / 60); seconds %= 60;
    return `${days} 天 ${String(hours).padStart(2, '0')} 时 ${String(minutes).padStart(2, '0')} 分 ${String(seconds).padStart(2, '0')} 秒`;
  }
  function renderTopicExpiry(topic) {
    const deadline = topicExpiryDeadline(topic);
    if (Number.isFinite(deadline)) return `<aside class="topic-expiry-note" aria-label="议题展示倒计时"><span>展示剩余 <strong data-topic-expiry-countdown>${expiryRemaining(deadline)}</strong></span><small>14 天内达到 5 人支持，即可持续展示。</small></aside>`;
    if (topicStatus(topic.status) === 'voided') return '<aside class="topic-expiry-note is-voided" role="note"><strong>议题已作废</strong><span>反对达到 5 人且多于支持，已停止投票和留言；原有内容与理由保留。</span></aside>';
    if (topicStatus(topic.status) !== 'expired') return '';
    return `<aside class="topic-expiry-note is-expired" role="note"><strong>议题已过期</strong><span>${topic.canEdit ? '修改内容后重新发布，可获得新的 14 天展示期；原有支持和留言会保留。' : '原有支持和留言已保留，等待作者修改后重新发布。'}</span></aside>`;
  }
  let expiryTimer = null;
  let expiryRefreshKey = null;
  let expiryRefreshAt = 0;
  let expiryRefreshInFlight = false;
  function stopExpiryCountdown() {
    if (expiryTimer !== null) window.clearTimeout(expiryTimer);
    expiryTimer = null;
  }
  function syncExpiryCountdown() {
    stopExpiryCountdown();
    const topic = state.selected;
    const deadline = topicExpiryDeadline(topic);
    if (!state.selectedId || !Number.isFinite(deadline)) return;
    const key = `${topic.id}:${topic.expiresAt}`;
    if (expiryRefreshKey !== key) { expiryRefreshKey = key; expiryRefreshAt = 0; }
    function tick() {
      if (state.selectedId !== topic.id || topicExpiryDeadline(state.selected) !== deadline) return stopExpiryCountdown();
      const target = app.querySelector('[data-topic-expiry-countdown]');
      if (target) target.textContent = expiryRemaining(deadline);
      if (Date.now() >= deadline) {
        if (!expiryRefreshInFlight && Date.now() >= expiryRefreshAt) {
          expiryRefreshAt = Date.now() + 30000;
          expiryRefreshInFlight = true;
          void refreshTopicExpiry(topic.id, deadline).finally(() => { expiryRefreshInFlight = false; });
        }
        expiryTimer = window.setTimeout(tick, 30000);
        return;
      }
      expiryTimer = window.setTimeout(tick, 1000);
    }
    tick();
  }
  function renderSelectedTopic(anchorCommentId = null) {
    stopCardView();
    const editor = state.editingComment;
    const comment = state.selected?.comments?.find(item => item.id === editor?.id);
    if (editor && (editor.topicId !== state.selectedId || editor.name !== state.session?.name || topicParticipationIsClosed(state.selected) || comment?.canEdit !== true || comment.acceptedAt)) state.editingComment = null;
    const anchorId = anchorCommentId ? `comment-${anchorCommentId}` : null;
    const before = anchorId ? document.getElementById(anchorId)?.getBoundingClientRect?.().top : null;
    const content = app.querySelector('.discussion-content');
    if (content) content.innerHTML = state.selected ? renderTopicDetail(state.selected) : '<p class="field-help" role="status">正在读取议题…</p>';
    syncRecommendationShuffleButton();
    const after = anchorId ? document.getElementById(anchorId)?.getBoundingClientRect?.().top : null;
    if (Number.isFinite(before) && Number.isFinite(after)) window.scrollBy?.(0, after - before);
    syncExpiryCountdown();
  }
  async function refreshTopicExpiry(id, deadline) {
    const navigation = navigationVersion, identity = readIdentityKey();
    try {
      const data = await request(`/api/discussions/${encodeURIComponent(id)}`);
      if (navigation !== navigationVersion || identity !== readIdentityKey() || state.selectedId !== id || topicExpiryDeadline(state.selected) !== deadline) return;
      state.selected = discussion(data);
      renderSelectedTopic();
      await loadTopics({ reloadSelected: false });
    } catch (error) {
      if (navigation !== navigationVersion || identity !== readIdentityKey() || state.selectedId !== id) return;
      flash(error.message, true);
      syncExpiryCountdown();
    }
  }
  const queryString = () => {
    const params = new URLSearchParams();
    if (pendingSkinCreative) params.set('compose', 'skin');
    if (state.topicStatus !== 'all') params.set('status', state.topicStatus);
    if (state.kind) params.set('kind', state.kind);
    if (hasRequestType(state.kind) && state.requestType) params.set('requestType', state.requestType);
    if (state.kind === 'workshop' && state.workshopCategory) params.set('workshopCategory', state.workshopCategory);
    if (state.animalId) params.set('animalId', state.animalId);
    if (state.newTopicId) params.set('newTopic', state.newTopicId);
    if (state.query) params.set('q', state.query);
    if (state.selectedId) params.set('topic', state.selectedId);
    return params.toString();
  };
  const syncUrl = () => {
    const sameTopic = state.selectedId && new URLSearchParams(location.search).get('topic') === state.selectedId;
    const hash = sameTopic && /^#comment-[a-z0-9-]+$/i.test(location.hash || '') ? location.hash : '';
    history.replaceState(null, '', `${location.pathname}${queryString() ? `?${queryString()}` : ''}${hash}`);
  };
  function rememberListPosition(id, card) {
    const carousel = card?.closest('.topic-recommendation-list');
    listReturnPoint = {
      context: Object.fromEntries(listContextKeys.map(key => [key, state[key]])),
      id, recommended: !!carousel,
      top: card?.getBoundingClientRect?.().top,
      x: window.scrollX || 0, y: window.scrollY || 0,
      carouselLeft: app.querySelector('.topic-recommendation-list')?.scrollLeft || 0,
    };
  }
  function restoreListPosition(point) {
    if (!point) return;
    const carousel = app.querySelector('.topic-recommendation-list');
    if (carousel) carousel.scrollLeft = point.carouselLeft;
    const region = point.recommended ? '.topic-recommendation-list' : '.discussion-content > .topic-list';
    const card = [...app.querySelectorAll(`${region} .topic-card`)].find(item => item.dataset.topicId === point.id);
    const top = card?.getBoundingClientRect?.().top;
    const y = Number.isFinite(top) && Number.isFinite(point.top) ? (window.scrollY || 0) + top - point.top : point.y;
    window.scrollTo?.({ left: point.x, top: Math.max(0, y), behavior: 'instant' });
  }
  async function closeTopic() {
    const navigation = ++navigationVersion, point = listReturnPoint;
    listReturnPoint = null;
    state.selectedId = null; state.selected = null; state.replyTarget = null;
    if (point) Object.assign(state, point.context);
    syncUrl();
    renderShell();
    restoreListPosition(point);
    const loading = loadTopics(), version = listReadVersion;
    await loading;
    if (navigation === navigationVersion && version === listReadVersion && !state.selectedId) restoreListPosition(point);
  }
  function focusLinkedComment() {
    const hash = location.hash || '';
    if (!state.selectedId || !/^#comment-[a-z0-9-]+$/i.test(hash)) return;
    const key = `${state.selectedId}:${hash}`;
    if (state.focusedCommentKey === key) return;
    const target = document.getElementById(hash.slice(1));
    if (!target) return;
    state.focusedCommentKey = key;
    target.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }

  async function request(path, options = {}, { silent = false } = {}) {
    const headers = { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(state.session?.token && !(currentAccount()&&path==='/api/session'&&options.method==='POST') ? { Authorization: `Bearer ${state.session.token}` } : {}) };
    const response = await fetch(path, { ...options, headers, body: options.body ? JSON.stringify(options.body) : undefined });
    let data = {};
    try { data = await response.json(); } catch { /* preserve useful HTTP error */ }
    if (!response.ok) {
      const error = new Error(data.error || '操作没有完成，请稍后再试');
      error.status = response.status; error.code = data.code;
      if (silent) throw error;
      if(data.code==='JUDGE_TUTORIAL_REQUIRED'){if(currentAccount())currentAccount().canJudge=false;state.session=null;openIdentity();}
      if(data.code==='ACCOUNT_REQUIRED')location.assign('/auth?returnTo='+encodeURIComponent(location.pathname+location.search+location.hash));
      if (response.status === 428 && data.code === 'BATTLETAG_REQUIRED') {
        if (state.session) state.session.requiresBattleTag = true;
        identityLabel(); openIdentity();
      }
      throw error;
    }
    return data;
  }
  const discussion = data => data?.discussion || data;
  async function recordTopicView(id, navigation, identity) {
    const matchingTopics = () => [state.selected, ...state.topics, ...(state.recommendations || [])].filter(topic => topic?.id === id);
    const stillCurrent = () => navigation === navigationVersion && identity === readIdentityKey()
      && (state.selectedId ? state.selectedId === id : matchingTopics().length > 0);
    if (!state.session?.token || !stillCurrent()) return;
    try {
      const data = await request(`/api/discussions/${encodeURIComponent(id)}/views`, { method: 'POST', body: {} }, { silent: true });
      if (!stillCurrent() || !Number.isSafeInteger(data.viewCount) || data.viewCount < 0) return;
      const topics = matchingTopics();
      const count = Math.max(data.viewCount, ...topics.map(topicViewCount));
      for (const topic of topics) topic.viewCount = count;
      // Update counters in place so late recording responses preserve readers' drafts.
      for (const counter of app.querySelectorAll('[data-topic-views]')) {
        if (counter.dataset.topicViews === id) {
          counter.querySelector('[data-topic-view-value]').textContent = String(count);
          counter.setAttribute('aria-label', `${count} 次浏览`);
        }
      }
    } catch { /* A failed view record must never interrupt reading or open identity prompts. */ }
  }
  function stopCardView() {
    if (cardView) window.clearTimeout(cardView.timer);
    cardView = null;
  }
  function startCardView(event) {
    if (event.pointerType !== 'mouse') return;
    const card = event.target.closest('.topic-card[data-topic-open]');
    if (!card || cardView?.card === card) return;
    stopCardView();
    const back = card.querySelector('.topic-card-back');
    if (state.selectedId || !state.session?.token || document.hidden || !back
      || window.getComputedStyle(back).pointerEvents !== 'auto') return;
    const inner = window.getComputedStyle(card.querySelector('.topic-card-inner'));
    const milliseconds = value => (parseFloat(value) || 0) * (value.trim().endsWith('ms') ? 1 : 1000);
    const durations = inner.transitionDuration.split(',').map(milliseconds);
    const delays = inner.transitionDelay.split(',').map(milliseconds);
    const flipDuration = Math.max(0, ...durations.map((duration, index) => duration + delays[index % delays.length]));
    const pending = { card, navigation: navigationVersion, identity: readIdentityKey(), timer: null };
    cardView = pending;
    // Start the three seconds after the flip has finished, including reduced motion.
    pending.timer = window.setTimeout(() => {
      if (cardView !== pending || !card.isConnected || !card.matches(':hover') || document.hidden
        || state.selectedId || pending.navigation !== navigationVersion || pending.identity !== readIdentityKey()
        || window.getComputedStyle(back).pointerEvents !== 'auto') return stopCardView();
      pending.timer = null;
      void recordTopicView(card.dataset.topicOpen, pending.navigation, pending.identity);
    }, 3000 + flipDuration);
  }
  function flash(message, isError = false) {
    status.textContent = message || '';
    status.classList.toggle('error', !!isError);
    if (message) window.setTimeout(() => { if (status.textContent === message) status.textContent = ''; }, 4500);
  }
  function identityLabel() {
    const label = document.getElementById('session-identity-label');
    if (!label) return;
    label.textContent = state.session?.name || '尚未选择身份';
    label.title = !state.session ? '点击选择身份' : hasValidIdentity() ? '点击切换身份' : '点击补全战网 ID';
    label.setAttribute('aria-label', `${label.textContent}，${label.title}`);
    globalThis.ZooAccountNavigation?.refresh();
  }
  function requireIdentity() { if (hasValidIdentity()) return true; openIdentity(); return false; }

  function rememberSession(session) {
    if (state.session?.name !== session.name) state.editingComment = null;
    if (state.session?.name !== session.name || state.session?.token !== session.token || state.session?.role !== session.role) navigationVersion++;
    state.session = session;
    setCookie('zoo_display_name', session.name);
    setCookie('zoo_display_role', session.role);
    if (session.token) setCookie('zoo_discussion_token', session.token);
  }
  async function restoreIdentity(remembered) {
    let session = null;
    if (remembered.token) {
      state.session = remembered;
      try {
        const data = await request('/api/session');
        const saved = data.session || data;
        if (saved.role === remembered.role && (String(saved.name || '').trim().normalize('NFC') === remembered.name || !battleTag.isValid(remembered.name))) session = { ...remembered, ...saved, requiresBattleTag: !!(saved.requiresBattleTag || data.requiresBattleTag) };
      } catch (error) {
        if (!battleTag.isValid(remembered.name) && ![401, 403].includes(error.status)) session = { ...remembered, requiresBattleTag: true };
      }
    }
    if (!session) {
      state.session = null;
      if (!battleTag.isValid(remembered.name)) { openIdentity(); return false; }
      const data = await request('/api/session', { method: 'POST', body: currentAccount()?{role:remembered.role}:{name:remembered.name,role:remembered.role} });
      session = data.session || data;
    }
    rememberSession(session);
    if (!hasValidIdentity()) { openIdentity(); return false; }
    return true;
  }
  async function ensureVoteIdentity() {
    let remembered = readIdentity();
    remembered=accountIdentity(remembered);
    if (!remembered) { state.session = null; identityLabel(); openIdentity(); return false; }
    if (!state.session || String(state.session.name || '').trim().normalize('NFC') !== remembered.name || state.session.role !== remembered.role || remembered.token && state.session.token !== remembered.token) {
      await restoreIdentity(remembered);
      identityLabel();
      await loadTopics();
    }
    return requireIdentity();
  }

  function renderStatusNav() {
    return `<section class="filter-group discussion-status-nav"><h3 class="filter-heading">议题分类</h3><div class="discussion-filters" role="group" aria-label="议题分类">${Object.entries({ all: '全部议题', mine: '我的议题', ...topicStatusLabels }).map(([value, label]) => `<button class="filter-button ${state.topicStatus === value ? 'is-active' : ''}" type="button" data-status-filter="${value}" aria-pressed="${state.topicStatus === value}"><span>${label}</span><small>${value === 'all' ? ['pending', 'accepted', 'applied'].reduce((sum, key) => sum + Number(state.statusCounts[key] || 0), 0) : value === 'mine' ? state.mineCount : Number(state.statusCounts?.[value] || 0)}</small></button>`).join('')}</div></section>`;
  }

  const topicKindLabels = { new: '新动物', change: '调整', achievement: '成就', mechanism: '机制', website: '网站', workshop: '创意工坊' };
  const topicCategoryLabels = { animal: '动物', achievement: '成就', mechanism: '游戏机制', website: '网站', workshop: '创意工坊' };
  const hasRequestType = kind => ['achievement', 'mechanism', 'website'].includes(kind);
  const requestTypeLabels = { new: '新增', change: '调整' };
  const workshopBadgeLabels = { 'website-theme': '网站', 'skin-effect': '皮肤', other: '其他' };
  const topicKind = topic => Object.hasOwn(topicKindLabels, topic.kind) ? topic.kind : 'new';
  const workshopBadgeAttributes = topic => topic.kind === 'workshop' ? ` data-workshop-category="${attr(topic.workshopCategory || 'other')}"` : '';
  const topicKindLabel = topic => topic.kind === 'workshop' ? `<span class="workshop-kind-name">创意工坊·</span>${workshopBadgeLabels[topic.workshopCategory] || '创意提案'}` : hasRequestType(topicKind(topic)) ? `${topicKindLabels[topicKind(topic)]} · ${requestTypeLabels[topic.requestType] || '调整'}` : topicKindLabels[topicKind(topic)];

  function renderKindNav() {
    return `<details class="filter-group filter-disclosure kind-nav" data-filter-group="kind"${state.filterGroupsOpen.kind ? ' open' : ''}><summary class="filter-heading">议题类型<span class="filter-chevron" aria-hidden="true">⌄</span></summary><div class="discussion-filters" role="group" aria-label="议题类型"><button class="filter-button" type="button" data-kind-filter="" aria-pressed="${!state.kind}">全部类型</button><button class="filter-button" type="button" data-kind-filter="new" aria-pressed="${state.kind === 'new'}">新动物 <small>＋</small></button><button class="filter-button" type="button" data-kind-filter="change" aria-pressed="${state.kind === 'change'}">调整 <small>↗</small></button><button class="filter-button" type="button" data-kind-filter="achievement" aria-pressed="${state.kind === 'achievement'}">成就 <small>✧</small></button><button class="filter-button" type="button" data-kind-filter="mechanism" aria-pressed="${state.kind === 'mechanism'}">游戏机制 <small>⚙</small></button><button class="filter-button" type="button" data-kind-filter="website" aria-pressed="${state.kind === 'website'}">网站功能请求 <small>⌘</small></button><button class="filter-button" type="button" data-kind-filter="workshop" aria-pressed="${state.kind === 'workshop'}">创意工坊 <small>✦</small></button></div>${hasRequestType(state.kind) ? `<div class="discussion-filters website-request-filters" role="group" aria-label="${topicCategoryLabels[state.kind]}提议类型"><button class="filter-button" type="button" data-request-type-filter="" aria-pressed="${!state.requestType}">全部提议</button>${Object.entries(requestTypeLabels).map(([value, label]) => `<button class="filter-button" type="button" data-request-type-filter="${value}" aria-pressed="${state.requestType === value}">${label}</button>`).join('')}</div>` : ''}${state.kind === 'workshop' ? `<div class="discussion-filters workshop-category-filters" role="group" aria-label="创意工坊分类"><button class="filter-button" type="button" data-workshop-category-filter="" aria-pressed="${!state.workshopCategory}">全部创意</button>${Object.entries(workshopCategories).map(([value,label]) => `<button class="filter-button" type="button" data-workshop-category-filter="${value}" aria-pressed="${state.workshopCategory === value}">${label}</button>`).join('')}</div>` : ''}</details>`;
  }

  function renderAnimalNav() {
    const filters = state.animalFilters || [];
    if (!filters.length) return '';
    const isAllActive = !state.animalId && !state.newTopicId;
    const items = filters.map(filter => {
      if (filter.kind === 'new') {
        const active = state.newTopicId === filter.topicId;
        return `<button class="filter-button" type="button" data-new-animal-filter="${attr(filter.topicId)}" aria-pressed="${active}">${esc(filter.name)}<small>${Number(filter.voteCount || 0)} 票</small></button>`;
      }
      const active = Number(state.animalId) === Number(filter.animalId);
      return `<button class="filter-button" type="button" data-animal-filter="${Number(filter.animalId)}" aria-pressed="${active}">${esc(animalName(filter.animalId))}<small>${Number(filter.voteCount || 0)} 票</small></button>`;
    }).join('');
    return `<details class="filter-group filter-disclosure animal-nav" data-filter-group="animal"${state.filterGroupsOpen.animal ? ' open' : ''}><summary class="filter-heading">动物类型<span class="filter-chevron" aria-hidden="true">⌄</span></summary><div class="discussion-filters animal-filters" role="group" aria-label="动物类型"><button class="filter-button" type="button" data-animal-filter="" aria-pressed="${isAllActive}">全部动物 <small>${Number(state.animalCount || 0)}</small></button>${items}</div></details>`;
  }
  const discussionHeading = () => state.newTopicId ? `${esc(state.animalFilters.find(item => item.topicId === state.newTopicId)?.name || '新动物')} · 议题` : state.animalId ? `${esc(animalName(state.animalId))} · 议题` : topicStatusLabel(state.topicStatus);
  const recommendationCooldownSeconds = () => Math.max(0, Math.ceil((state.recommendationCooldownUntil - Date.now()) / 1000));
  const recommendationShuffleLabel = () => `再来一组${recommendationCooldownSeconds() ? ` · ${recommendationCooldownSeconds()}s` : ''}`;
  function syncRecommendationShuffleButton() {
    if (recommendationCooldownTimer !== null) window.clearTimeout(recommendationCooldownTimer);
    recommendationCooldownTimer = null;
    const button = app.querySelector('[data-action="shuffle-recommendations"]');
    if (!button) return;
    button.disabled = state.shufflingRecommendations || recommendationCooldownSeconds() > 0;
    button.textContent = recommendationShuffleLabel();
    const remaining = state.recommendationCooldownUntil - Date.now();
    if (remaining > 0) recommendationCooldownTimer = window.setTimeout(syncRecommendationShuffleButton, Math.min(1000, remaining));
  }
  async function shuffleRecommendations() {
    if (state.selectedId || state.shufflingRecommendations || recommendationCooldownSeconds() > 0) return;
    state.shufflingRecommendations = true;
    state.recommendationCooldownUntil = Date.now() + 5000;
    syncRecommendationShuffleButton();
    await loadTopics({ reshuffleRecommendations: true });
  }
  function renderRecommendations() {
    if (state.topicStatus !== 'all' || state.kind || state.animalId || state.newTopicId || state.query || !state.recommendations?.length) return '';
    return `<section class="topic-recommendations" aria-labelledby="recommendations-heading"><header class="section-heading"><div><h2 id="recommendations-heading">随机推荐</h2><p>看看这些待采纳议题</p></div><button class="button subtle small" type="button" data-action="shuffle-recommendations"${state.shufflingRecommendations || recommendationCooldownSeconds() > 0 ? ' disabled' : ''}>${recommendationShuffleLabel()}</button></header><div class="topic-list topic-recommendation-list">${state.recommendations.map(renderTopic).join('')}</div></section>`;
  }
  function renderShell() {
    stopCardView();
    if (!state.selectedId) state.editingComment = null;
    stopExpiryCountdown();
    const emptyDescription = state.topicStatus === 'voided' ? '反对达到 5 人且多于支持的议题会保留在这里。' : state.topicStatus === 'accepted' ? '待应用议题会在这里等待代码调整。' : state.topicStatus === 'applied' ? '完成代码调整的议题会出现在这里。' : state.topicStatus === 'expired' ? '过期的议题会保留在这里，作者可修改内容后重新发布。' : '从动物、成就、游戏机制或网站功能的想法开始吧。';
    const markup = `<div class="discussion-shell">
      <header class="discussion-intro"><div><p class="eyebrow">THE ZOO / DISCUSSIONS</p><h1>动物议事厅</h1><p class="discussion-description">提议动物与成就、完善游戏机制，或提出网站功能请求。用自己的登录身份留言和投票。</p></div><div class="discussion-actions"><button class="button gold" type="button" data-action="new-topic">＋ 发起议题</button></div></header>
      <div class="discussion-stats"><span><strong>${state.total}</strong> 个议题</span><span><strong>${Number(state.animalCount || 0)}</strong> 个动物议题</span><span>${state.session ? `当前身份：${esc(state.session.name)}` : '选择身份后即可留言和投票'}</span></div>
      <div class="discussion-layout"><aside class="discussion-sidebar"><input id="discussion-search" type="search" value="${attr(state.query)}" placeholder="搜索议题" aria-label="搜索议题"><details class="discussion-filter-panel"${state.filtersOpen ? ' open' : ''}><summary>筛选<span class="filter-chevron" aria-hidden="true">⌄</span></summary><div class="discussion-filter-groups">${renderStatusNav()}${renderKindNav()}${renderAnimalNav()}</div></details></aside><section class="discussion-content">${renderRecommendations()}<header><div><h2>${discussionHeading()}</h2><p>${topicStatusNote[state.topicStatus]}${state.pageCount > 1 ? ` · 第 ${state.page} / ${state.pageCount} 页` : (state.topicStatus === 'all' ? ' · 按状态、得票数排序' : ' · 按得票次数排序')}</p></div><button class="button subtle small" type="button" data-action="refresh">刷新</button></header><div class="topic-list">${state.topics.length ? state.topics.map(renderTopic).join('') : `<div class="empty-state"><span class="loading-emblem" aria-hidden="true">✧</span><h2>还没有${topicStatusLabel(state.topicStatus)}</h2><p>${emptyDescription}</p>${['expired', 'voided'].includes(state.topicStatus) ? '' : '<button class="button gold" type="button" data-action="new-topic">发起第一条议题</button>'}</div>`}</div>${renderPagination()}</section></div></div>`;
    const search = app.querySelector('#discussion-search');
    if (!search) app.innerHTML = markup;
    else {
      // Keep the live input mounted: replacing or detaching it ends IME composition.
      const next = document.createElement('template');
      next.innerHTML = markup;
      for (const selector of ['.discussion-stats', '.discussion-filter-panel', '.discussion-content']) {
        app.querySelector(selector).replaceWith(next.content.querySelector(selector));
      }
      if (!searchComposing && searchTimer === null && document.activeElement !== search && search.value !== state.query) search.value = state.query;
    }
    syncRecommendationShuffleButton();
  }
  function renderTopic(topic) {
    const kind = topicKind(topic);
    const currentStatus = topicStatus(topic.status);
    const name = kind === 'change' ? animalName(topic.animalId) : (topic.title || (kind === 'mechanism' ? '游戏机制' : kind === 'website' ? '网站功能请求' : kind === 'achievement' ? '未命名成就' : '未命名动物'));
    const nameCharacters = [...name];
    const cardName = nameCharacters.length > 7 ? nameCharacters.slice(0, 7).join('') + '…' : name;
    const cardTitle = `<h3${cardName !== name ? ` title="${attr(name)}"` : ''}>${esc(cardName)}</h3>`;
    const intro = kind === 'change' ? (topic.title || '修改建议') : (topic.animalName || '暂未填写一句话介绍');
    const escapedBody = esc(topic.body);
    const cardBody = ['new', 'change'].includes(kind) ? escapedBody.replace(/^(正收益部分|负收益部分)(?=\r?$)/gm, (_match, label) => `<strong class="topic-benefit-${label === '正收益部分' ? 'positive' : 'negative'}">${label}</strong>`) : escapedBody;
    const voted = topic.votedByMe ? ' voted' : '';
    const author = `<div class="topic-card-author" title="${attr(topic.author?.name || '匿名')}">${roleOf(topic.author)}${topic.canEdit ? '<span class="topic-owner">我的议题</span>' : ''}</div>`;
    const meta = `<div class="topic-meta"><time datetime="${attr(topic.updatedAt || topic.createdAt)}">${date(topic.updatedAt || topic.createdAt)}</time>${renderTopicComments(topic)}${renderTopicViews(topic)}</div>`;
    const voteButton = renderTopicVote(topic);
    const kindLabel = topicKindLabel(topic);
    const statusBadge = `<span class="topic-status ${currentStatus}" title="${attr(topicStatusNote[currentStatus])}">${topicStatusLabel(currentStatus)}</span>`;
    const labels = `<div class="topic-card-labels"><span class="topic-kind ${kind}"${workshopBadgeAttributes(topic)}>${kindLabel}</span>${statusBadge}</div>`;
    const heading = (title, opposition = '') => `<div class="topic-card-heading"><div class="topic-card-heading-main"><div class="topic-card-title-row">${title}</div>${labels}</div><div class="topic-card-votes">${voteButton}${opposition}</div></div>`;
    const preview = workshop?.browseButton(topic) || '';
    const previewAction = preview ? `<div class="topic-card-preview">${preview}</div>` : '';
    const footer = `<div class="topic-card-footer">${author}<div class="topic-card-bottom">${meta}${previewAction}</div></div>`;
    return `<article class="topic-card${preview ? ' has-preview' : ''}" data-topic-id="${attr(topic.id)}" data-topic-open="${attr(topic.id)}" tabindex="0" role="button" aria-label="查看 ${attr(name)} 议题详情"><div class="topic-card-inner"><div class="topic-card-face topic-card-front">${heading(cardTitle)}<p class="topic-intro">${esc(intro)}</p><p class="topic-preview">${cardBody}</p>${footer}</div><div class="topic-card-face topic-card-back" aria-hidden="true">${heading(`<h3>${esc(name)}</h3>`,renderTopicOpposition(topic))}<div class="topic-back-content"><p class="topic-intro">${esc(intro)}</p><p class="topic-back-body">${cardBody}</p><span class="topic-back-hint">点击查看议题</span></div>${footer}</div></div></article>`;
  }
  function renderTopicVote(topic) {
    const voted = topic.votedByMe ? ' voted' : '';
    const count = Number(topic.voteCount || 0);
    if (topicParticipationIsClosed(topic)) return `<span class="vote-button vote-button-static${voted}" title="${attr(`${topicStatusLabel(topic.status)}，投票已结束`)}" aria-label="${attr(`得票 ${count}，投票已结束`)}"><span aria-hidden="true">↑</span><strong>${count}</strong></span>`;
    const hint = [topic.canEdit === true ? '自己的投票不计入支持人数' : '', topicStatus(topic.status) === 'accepted' ? '采纳后的支持不计入邀请奖励' : ''].filter(Boolean).join('；');
    return `<button class="vote-button${voted}" type="button" data-vote="${attr(topic.id)}" aria-label="${topic.votedByMe ? '取消投票' : '投票支持'}" aria-pressed="${topic.votedByMe ? 'true' : 'false'}"${hint ? ` title="${attr(hint)}"` : ''}><span aria-hidden="true">↑</span><strong>${count}</strong></button>`;
  }
  function renderTopicOpposition(topic) {
    const opposed = topic.opposedByMe === true || topic.votedDirection === 'down';
    const count = Number(topic.opposeCount || 0);
    if (topicParticipationIsClosed(topic)) return `<span class="vote-button vote-button-static oppose-button${opposed ? ' voted' : ''}" aria-label="${attr(`反对 ${count}，投票已结束`)}"><span aria-hidden="true">↓</span><strong>${count}</strong></span>`;
    return `<button class="vote-button oppose-button${opposed ? ' voted' : ''}" type="button" data-vote="${attr(topic.id)}" data-vote-direction="down" aria-label="${opposed ? '取消反对' : '投票反对'}" aria-pressed="${opposed}"><span aria-hidden="true">↓</span><strong>${count}</strong></button>`;
  }
  function renderPagination() {
    if (state.pageCount <= 1) return '';
    return `<nav class="discussion-pagination" aria-label="议题分页"><button class="button subtle small" type="button" data-page="${state.page - 1}" ${state.page <= 1 ? 'disabled' : ''}>上一页</button><span>第 ${state.page} / ${state.pageCount} 页</span><button class="button subtle small" type="button" data-page="${state.page + 1}" ${state.page >= state.pageCount ? 'disabled' : ''}>下一页</button></nav>`;
  }
  const commentSupportCount = comment => Number(comment.supportCount ?? comment.upVoteCount ?? comment.upvotes ?? comment.upCount ?? 0);
  const commentOpposeCount = comment => Number(comment.opposeCount ?? comment.downVoteCount ?? comment.downvotes ?? comment.downCount ?? 0);
  const commentVoteDirection = comment => comment.votedDirection ?? comment.voteDirection ?? comment.myVote ?? comment.voted ?? null;
  function compareComments(left, right) {
    const support = commentSupportCount(right) - commentSupportCount(left);
    if (support) return support;
    const leftTime = Date.parse(left.createdAt || '') || 0;
    const rightTime = Date.parse(right.createdAt || '') || 0;
    return leftTime - rightTime || String(left.id).localeCompare(String(right.id));
  }
  function renderTopicBody(topic) {
    if (!['new', 'change'].includes(topic.kind) || typeof topic.positiveBody !== 'string' && typeof topic.negativeBody !== 'string') return esc(topic.body);
    return [['正收益部分', topic.positiveBody, 'positive'], ['负收益部分', topic.negativeBody, 'negative']].map(([label, content, tone]) => `<section class="topic-body-section"><h2 class="topic-benefit-${tone}">${label}</h2><p>${content ? esc(content) : '<span class="body-section-empty">未填写</span>'}</p></section>`).join('');
  }
  function renderTopicDetail(topic) {
    if (!topic) return '';
    const kind = topicKind(topic);
    const currentStatus = topicStatus(topic.status);
    const ref = kind === 'change' ? '' : `<span class="animal-reference"><strong>简介</strong> ${esc(topic.animalName || '暂未填写')}</span>`;
    const frozen = topicParticipationIsClosed(topic);
    const canModerate = topic.canModerate === true;
    const buttons = `${topicCanBeEdited(topic) ? `<button class="button subtle small" type="button" data-edit-topic="${attr(topic.id)}">${currentStatus === 'expired' ? '重新编辑' : '编辑'}</button>` : ''}${canModerate ? `<button class="button danger small" type="button" data-delete-topic="${attr(topic.id)}" data-moderation-delete>管理删除</button>` : topicCanBeEdited(topic) ? `<button class="button danger small" type="button" data-delete-topic="${attr(topic.id)}">删除</button>` : ''}`;
    const statusAction = ['pending', 'expired'].includes(currentStatus) && topic.canAdopt ? `<button class="button gold topic-adopt-button" type="button" data-adopt-topic="${attr(topic.id)}">采纳议题</button>` : currentStatus === 'accepted' && topic.canWithdrawAdoption ? `<button class="button outline topic-adopt-button" type="button" data-withdraw-adoption="${attr(topic.id)}">撤回采纳</button>` : `<span class="topic-stage-note">${currentStatus === 'expired' ? '等待作者重新发布' : topicStatusNote[currentStatus]}</span>`;
    const comments = [...(topic.comments || [])].sort(compareComments);
    const commentIds = new Set(comments.map(comment => comment.id));
    const replies = new Map();
    for (const comment of comments) {
      if (!comment.parentId || !commentIds.has(comment.parentId)) continue;
      if (!replies.has(comment.parentId)) replies.set(comment.parentId, []);
      replies.get(comment.parentId).push(comment);
    }
    for (const children of replies.values()) children.sort(compareComments);
    const rootComments = comments.filter(comment => !comment.parentId || !commentIds.has(comment.parentId));
    return `<article class="topic-detail"><div class="topic-detail-toolbar"><button class="topic-icon-button" type="button" data-close-topic aria-label="返回列表" title="返回列表"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m12 5-7 7 7 7M5 12h14"/></svg></button><div class="topic-actions">${renderTopicVote(topic)}${renderTopicOpposition(topic)}${buttons}</div></div><div class="topic-heading"><span class="topic-kind ${kind}"${workshopBadgeAttributes(topic)}>${topicKindLabel(topic)}</span><span class="topic-status detail-status ${currentStatus}">${topicStatusLabel(currentStatus)}</span></div><div class="topic-title-line"><h1>${esc(topic.title)}</h1>${statusAction}</div>${ref}<div class="topic-meta">${roleOf(topic.author)}<time datetime="${attr(topic.createdAt)}">发布于 ${date(topic.createdAt)}</time>${topic.editedAt ? `<span>编辑于 ${date(topic.editedAt)}</span>` : ''}${renderTopicViews(topic)}</div>${renderTopicExpiry(topic)}${renderTopicTimeline(topic)}${renderOriginalMechanism(topic)}<div class="topic-body">${renderTopicBody(topic)}</div>${workshop?.gallery(topic) || ''}${renderBoosts(topic.boosts)}${renderBoosts(topic.oppositions, 'down')}<section class="comments-section" aria-labelledby="comments-heading">${renderCommentForm(topic)}<div class="comments-board"><div class="section-heading"><h2 id="comments-heading">留言 · ${topic.commentCount || 0}</h2><p>${topic.commentsTruncated ? `仅显示前 ${topic.commentLimit} 条` : '按支持数排序 · 欢迎补充具体例子和测试结果'}</p></div>${rootComments.length ? `<ol class="comment-list">${rootComments.map(comment => renderComment(comment, replies, { interactive: !frozen, allowVotes: !['expired', 'voided'].includes(currentStatus), allowAdoption: currentStatus === 'pending' })).join('')}</ol>` : '<p class="comments-empty">还没有留言，欢迎留下第一条。</p>'}</div></section></article>`;
  }
  function renderTopicTimeline(topic) {
    const source = topic.timeline || {};
    const opposed = Number(topic.opposeCount || 0) > Number(topic.voteCount || 0);
    const nodes = opposed ? [
      ['proposedAt', '发起', topic.createdAt],
      ['oppositionReachedAt', '5 人反对', null],
      ['voidedAt', '被作废', null],
    ] : [
      ['proposedAt', '发起', topic.createdAt],
      ['supportReachedAt', '5 人支持', null],
      ['acceptedAt', '被采纳', null],
      ['appliedAt', '被应用', null],
      ['appliedAt', '至今', null],
    ];
    const stats = topic.animalStats;
    return `<section class="topic-timeline${opposed ? ' is-opposed' : ''}" aria-label="议题进度"><h2>议题进度</h2><ol>${nodes.map(([key, label, fallback]) => {
      const value = source[key] || fallback;
      const isCurrent = label === '至今';
      const content = isCurrent && value && stats
        ? `<span class="topic-timeline-stat-line">被选 <strong>${Number(stats.selectedCount || 0)}</strong> 次</span><span class="topic-timeline-stat-line">被禁 <strong>${Number(stats.bannedCount || 0)}</strong> 次</span>`
        : value ? `<time datetime="${attr(value)}">${date(value)}</time>` : '<span class="topic-timeline-pending">待达成</span>';
      return `<li class="${value ? 'is-complete' : 'is-pending'}${isCurrent ? ' is-current' : ''}${opposed && key === 'voidedAt' ? ' is-terminal' : ''}"><span class="topic-timeline-dot" aria-hidden="true"></span><div><strong>${label}</strong>${content}</div></li>`;
    }).join('')}</ol></section>`;
  }
  function renderBoosts(boosts = [], direction = 'up') {
    if (!boosts.length) return '';
    const opposed = direction === 'down';
    const label = opposed ? '反对理由' : '支持理由';
    return `<section class="topic-boosts${opposed ? ' topic-oppositions' : ''}" aria-label="${label}"><div class="boost-heading"><span aria-hidden="true">${opposed ? '↓' : '↑'}</span> ${opposed ? '反对理由' : 'Boost'} <small>${boosts.length}</small></div><ul class="boost-list">${boosts.map(boost => `<li class="boost-chip" tabindex="0" title="${attr(`来自 ${boost.author?.name || '匿名'}`)}" aria-label="${attr(`${boost.body}，来自 ${boost.author?.name || '匿名'}`)}"><span class="boost-body">${esc(boost.body)}</span>${boost.canModerate === true ? `<button class="boost-delete" type="button" data-delete-boost="${attr(boost.id)}" aria-label="删除这条${opposed ? '反对理由' : ' Boost'}" title="管理删除${label}"><span aria-hidden="true">×</span></button>` : ''}</li>`).join('')}</ul></section>`;
  }
  function renderCommentEditor(comment) {
    const editor = state.editingComment;
    const disabled = editor.saving ? ' disabled' : '';
    return `<form class="comment-editor" data-comment-edit-form data-comment-id="${attr(comment.id)}"><label class="field-label" for="comment-edit-${attr(comment.id)}">${comment.parentId ? '编辑回复' : '编辑留言'}</label><textarea id="comment-edit-${attr(comment.id)}" name="body" rows="4" maxlength="2000" required${disabled}>${esc(editor.body)}</textarea><p class="form-error" data-form-error role="alert"${editor.error ? '' : ' hidden'}>${esc(editor.error)}</p><div class="comment-editor-actions"><button class="button gold small" type="submit"${disabled}>${editor.saving ? '保存中…' : '保存修改'}</button><button class="button outline small" type="button" data-cancel-comment-edit="${attr(comment.id)}"${disabled}>取消</button>${editor.conflict ? `<button class="button subtle small" type="button" data-refresh-comment-edit="${attr(comment.id)}"${disabled}>刷新版本，保留草稿</button>` : ''}</div></form>`;
  }
  function renderComment(comment, replies, { interactive = true, allowVotes = true, allowAdoption = true } = {}) {
    const children = replies.get(comment.id) || [];
    const replyLabel = comment.parentAuthor ? `<p class="comment-reply-label">回复 ${profileNameMarkup(comment.parentAuthor.name, comment.parentAuthor)}：</p>` : '';
    const direction = commentVoteDirection(comment);
    const support = commentSupportCount(comment);
    const oppose = commentOpposeCount(comment);
    const accepted = Boolean(comment.acceptedAt);
    const mutable = interactive && !accepted;
    const editing = mutable && comment.canEdit === true && state.editingComment?.id === comment.id && state.editingComment.topicId === state.selectedId && state.editingComment.name === state.session?.name;
    const votes = `<div class="comment-votes" role="group" aria-label="评论投票"><button class="comment-vote comment-vote-up${direction === 'up' || direction === 'support' ? ' is-active' : ''}" type="button" ${allowVotes ? 'data-comment-vote="up"' : 'disabled'} data-comment-id="${attr(comment.id)}" aria-label="支持这条留言（${support}）" aria-pressed="${direction === 'up' || direction === 'support' ? 'true' : 'false'}"><span aria-hidden="true">↑</span><strong>支持</strong><small>${support}</small></button><button class="comment-vote comment-vote-down${direction === 'down' || direction === 'oppose' ? ' is-active' : ''}" type="button" ${allowVotes ? 'data-comment-vote="down"' : 'disabled'} data-comment-id="${attr(comment.id)}" aria-label="反对这条留言（${oppose}）" aria-pressed="${direction === 'down' || direction === 'oppose' ? 'true' : 'false'}"><span aria-hidden="true">↓</span><strong>反对</strong><small>${oppose}</small></button></div>`;
    const adoption = accepted ? `<span class="comment-adopted" title="${attr(`采纳于 ${date(comment.acceptedAt)}`)}">✓ 已采纳</span>` : '';
    const canModerate = comment.canModerate === true;
    const normalActions = interactive ? `<button class="button subtle small" type="button" data-reply-comment="${attr(comment.id)}">回复</button>${mutable && comment.canAdopt && allowAdoption ? `<button class="button gold small" type="button" data-adopt-comment="${attr(comment.id)}" title="将这条留言标记为已采纳">采纳留言</button>` : ''}${mutable && comment.canEdit && !editing ? `<button class="button subtle small" type="button" data-edit-comment="${attr(comment.id)}">编辑</button>${!canModerate ? `<button class="button danger small" type="button" data-delete-comment="${attr(comment.id)}">删除</button>` : ''}` : ''}` : '';
    const withdrawalAction = accepted && comment.canWithdrawAdoption === true ? `<button class="button outline small" type="button" data-withdraw-comment-adoption="${attr(comment.id)}" title="撤回这条留言的采纳">撤回采纳</button>` : '';
    const moderationAction = canModerate ? `<button class="button danger small" type="button" data-delete-comment="${attr(comment.id)}" data-moderation-delete>管理删除</button>` : '';
    const actions = normalActions || withdrawalAction || moderationAction ? `<div class="comment-actions">${normalActions}${withdrawalAction}${moderationAction}</div>` : '';
    return `<li id="comment-${attr(comment.id)}" class="comment-thread" data-comment-id="${attr(comment.id)}"><article class="comment-card${accepted ? ' is-adopted' : ''}"><div class="comment-heading"><div>${roleOf(comment.author)}<time datetime="${attr(comment.createdAt)}">${date(comment.createdAt)}${comment.editedAt ? ' · 已编辑' : ''}</time>${adoption}</div>${actions}</div>${replyLabel}${editing ? renderCommentEditor(comment) : `<div class="comment-body">${esc(comment.body)}</div>`}<div class="comment-footer">${votes}</div></article>${children.length ? `<ol class="comment-replies">${children.map(child => renderComment(child, replies, { interactive, allowVotes, allowAdoption })).join('')}</ol>` : ''}</li>`;
  }
  function renderCommentForm(topic) {
    if (topicStatus(topic.status) === 'voided') return '<div class="discussion-locked-note" role="note">议题已作废，暂不接受投票和新增留言。</div>';
    if (topicStatus(topic.status) === 'expired') return '<div class="discussion-locked-note" role="note">议题已过期，暂不接受投票和新增留言。</div>';
    if (topicParticipationIsClosed(topic)) return '<div class="discussion-locked-note" role="note">议题投票和新增留言已结束，仍可支持或反对现有留言。</div>';
    const replyTarget = state.replyTarget;
    const replyPrompt = replyTarget ? `<div class="reply-target"><span>回复 ${profileNameMarkup(replyTarget.author?.name || '留言', replyTarget.author)}</span><button class="topic-icon-button mini" type="button" data-cancel-reply aria-label="取消回复" title="取消回复">×</button></div>` : '';
    const adoptionNote = topicStatus(topic.status) === 'accepted' ? '<p class="field-help" role="note">采纳后的支持不计入邀请奖励。</p>' : '';
    return adoptionNote + (hasValidIdentity() ? `<form class="comment-form" data-comment-form><h3>${replyTarget ? '回复留言' : '留下你的意见'}</h3>${replyPrompt}<textarea name="body" maxlength="2000" required placeholder="${replyTarget ? '写下你的回复…' : '说说你的测试结果、平衡建议或疑问…'}"></textarea><div class="form-actions"><span class="field-help">将以 ${esc(state.session.name)} 发布</span><button class="button gold" type="submit">${replyTarget ? '发布回复' : '发布留言'}</button></div></form>` : `<div class="comment-form"><h3>${replyTarget ? '回复留言' : '留下你的意见'}</h3>${replyPrompt}<p class="field-help">${state.session ? '补全战网 ID 后即可留言、回复和编辑自己的内容。' : '使用战网 ID 登录后即可留言、回复和编辑自己的内容。'}</p><button class="button gold" type="button" data-action="identity">${state.session ? '补全战网 ID' : '选择身份'}</button></div>`);
  }

  function openIdentity() {
    const account=currentAccount(),remembered=accountIdentity(readIdentity());
    const completing=!account&&!!state.session?.token&&!hasValidIdentity();
    const role=(state.session?.role||remembered?.role)==='judge'&&judgeAllowed()?'judge':'player';
    const accountFields=account?`<p class="field-label">当前账户</p><p class="identity-chip"><strong>${esc(account.name)}</strong></p><input type="hidden" name="role" value="${role}"><p class="field-help">使用当前账户发布议题和留言。<a href="/auth?switch=1&returnTo=${encodeURIComponent(location.pathname+location.search+location.hash)}">切换账户</a></p>`:`<label class="field-label" for="identity-name">战网 ID</label><input id="identity-name" name="name" maxlength="24" pattern="${attr(battleTag.pattern)}" title="${attr(battleTag.error)}" required value="${attr(state.session?.name||remembered?.name||'')}" placeholder="例如：小鹿#5210" autocomplete="username"><input type="hidden" name="role" value="${attr(role)}"><p class="field-help">填写完整的名字#数字；只能编辑和删除自己发布的内容。</p>`;
    identityDialog.innerHTML=`<div class="dialog-heading"><div><h2 id="identity-dialog-title">${completing?'补全战网 ID':account?'使用当前账户':'进入动物议题'}</h2><p>${completing?'请补全原身份的战网 ID，已发布的内容和投票会保留。':account?'账户与议题归属保持不变。':'沿用赛事入口的战网 ID。'}</p></div><button class="dialog-close" type="button" data-dialog-close aria-label="关闭">×</button></div><form data-identity-form data-complete-identity="${completing}">${accountFields}<p class="form-error" data-form-error hidden></p><div class="dialog-actions"><button class="button outline" type="button" data-dialog-close>取消</button><button class="button gold" type="submit">${completing?'保存战网 ID':account?'使用当前账户':'进入动物议题'}</button></div></form>`;
    if(!identityDialog.open)identityDialog.showModal();
    identityDialog.querySelector(account?'button[type="submit"]': '#identity-name')?.focus();
  }

  function renderAnimalBodyFields(topic, kind) {
    const isAnimal = ['new', 'change'].includes(kind);
    const structured = typeof topic?.positiveBody === 'string' || typeof topic?.negativeBody === 'string';
    const positiveBody = structured ? topic.positiveBody || '' : isAnimal ? topic?.body || '' : '';
    return `<div class="full" data-animal-body-field>
      <span class="field-label">正文</span>
      <aside class="animal-design-guidance field-help" id="animal-design-guidance" aria-label="动物设计建议"><ol>
        <li>涉及加减分时，综合自身得分与全场其他人的损失，收益期望建议在 <strong>+0.5 分</strong>附近。高额加分也可以，但需要更高的扣分概率或更大的扣分。</li>
        <li>针对对手的技能，尽量避免让其因你的技能而明显落后于其他对手。</li>
        <li>机制足够有趣时，也可能突破前两条设计建议，获得支持。</li>
      </ol></aside>
      ${isAnimal && topic && !structured ? '<p class="field-help">已有正文尚未分段，请将负收益内容移至下方。</p>' : ''}
      <label class="field-label" for="topic-positive-body">正收益部分</label>
      <textarea id="topic-positive-body" name="positiveBody" maxlength="5000" aria-describedby="animal-design-guidance" placeholder="描述加分、优势或有利效果，以及触发条件…">${esc(positiveBody)}</textarea>
      <label class="field-label" for="topic-negative-body">负收益部分</label>
      <textarea id="topic-negative-body" name="negativeBody" maxlength="5000" aria-describedby="animal-design-guidance" placeholder="描述扣分、代价或不利效果，以及触发条件…">${esc(structured ? topic.negativeBody || '' : '')}</textarea>
    </div>`;
  }
  function openTopic(topic = null, skinCreative = false) {
    if (topic && !topicCanBeEdited(topic)) { flash('当前议题不能编辑。', true); return; }
    if (!requireIdentity()) return;
    state.editingTopic = topic;
    const kind = topic ? topicKind(topic) : skinCreative || state.kind === 'workshop' ? 'workshop' : 'new', change = kind === 'change';
    const category = ['new', 'change'].includes(kind) ? 'animal' : kind;
    const requestType = skinCreative ? 'new' : change ? 'change' : kind === 'new' ? 'new' : topic?.requestType || (kind === 'mechanism' || kind === 'website' ? 'change' : 'new');
    topicDialog.innerHTML = `<div class="dialog-heading"><div><h2 id="topic-dialog-title">${topic?.status === 'expired' ? '重新编辑议题' : topic ? '编辑议题' : '发起议题'}</h2><p>${topic?.status === 'expired' ? '修改内容后重新发布，获得新的 14 天展示期。' : '把想法写成一条其他人可以回应的提案。'}</p></div><button class="dialog-close" type="button" data-dialog-close aria-label="关闭">×</button></div><form data-topic-form><input type="hidden" name="kind" value="${kind}"><fieldset class="topic-choice-group"><legend class="field-label">议题类型</legend><div class="field-grid topic-kind-choices">${Object.entries(topicCategoryLabels).map(([value, label]) => `<label class="identity-choice"><input type="radio" name="category" value="${value}" ${category === value ? 'checked' : ''} required> ${label}</label>`).join('')}</div></fieldset><fieldset class="topic-choice-group" data-topic-request-field><legend class="field-label">提议方式</legend><div class="field-grid topic-request-choices">${Object.entries(requestTypeLabels).map(([value, label]) => `<label class="identity-choice"><input type="radio" name="requestType" value="${value}" ${requestType === value ? 'checked' : ''} required> ${label}</label>`).join('')}</div></fieldset>${workshop?.fields(topic, {skinCreative,category:state.workshopCategory}) || ''}<div class="field-grid"><div data-topic-title-field><label class="field-label" id="topic-title-label" for="topic-title">新动物名称</label><input id="topic-title" name="title" maxlength="80" required value="${attr(topic?.title || (skinCreative ? '皮肤创意' : ''))}" placeholder="例如：水獭"></div><div data-topic-skill-field><label class="field-label" for="topic-skill">技能名称（可选）</label><input id="topic-skill" name="skillName" maxlength="40" value="${attr(topic?.skillName || '')}" placeholder="例如：反弹"></div><div class="full" data-new-animal-field><label class="field-label" id="topic-animal-name-label" for="topic-animal-name">一句话介绍</label><input id="topic-animal-name" name="animalName" maxlength="160" value="${attr(!change ? topic?.animalName || '' : '')}" placeholder="用一句话介绍它的特点"></div><div class="full" data-change-animal-field><label class="field-label" for="topic-animal-id">要修改的动物</label><select id="topic-animal-id" name="animalId">${roles.map(role => `<option value="${role.id}" ${Number(topic?.animalId) === Number(role.id) ? 'selected' : ''}>${esc(role.name)}</option>`).join('')}</select></div>${renderAnimalBodyFields(topic, kind)}<div class="full" data-general-body-field><label class="field-label" for="topic-body">正文</label><textarea id="topic-body" name="body" maxlength="5000" required placeholder="描述技能设想、现状问题，或给出可验证的修改方案…">${esc(topic?.body || '')}</textarea></div></div>${workshop?.attachments() || ''}<p class="field-help">发布后 14 天内未达到 5 人支持，议题将自动过期；作者可修改内容后重新发布。</p><p class="form-error" data-form-error hidden></p><div class="dialog-actions"><button class="button outline" type="button" data-dialog-close>取消</button><button class="button gold" type="submit">${topic?.status === 'expired' ? '重新发布' : topic ? '保存修改' : '发布议题'}</button></div></form>`;
    const form = topicDialog.querySelector('form');
    form.workshopOwnerKey = readIdentityKey();
    form.addEventListener('change', event => { if (['category', 'requestType', 'workshopCategory'].includes(event.target.name)) syncTopicForm(form); });
    form.addEventListener('input', event => { if (['positiveBody', 'negativeBody'].includes(event.target.name)) validateAnimalSections(form); });
    form.elements.title.addEventListener('input', () => validateTopicTitle(form));
    workshop?.bind(form, topic);
    syncTopicForm(form);
    topicDialog.showModal();
    topicDialog.querySelector('#topic-title')?.focus();
  }
  function openLinkedSkinDraft() {
    if (!pendingSkinCreative || topicDialog.open) return;
    if (!requireIdentity()) return;
    openTopic(null, true);
    pendingSkinCreative = false;
    syncUrl();
  }
  function validateTopicTitle(form) {
    const tooLong = form.elements.kind.value === 'mechanism' && [...form.elements.title.value.trim()].length > 5;
    form.elements.title.setCustomValidity(tooLong ? '标题不能超过 5 个字' : '');
    return !tooLong;
  }
  function validateAnimalSections(form) {
    const positive = form.elements.positiveBody, negative = form.elements.negativeBody;
    if (!positive || !negative) return true;
    const empty = ['new', 'change'].includes(form.elements.kind.value) && !positive.value.trim() && !negative.value.trim();
    positive.setCustomValidity(empty ? '请至少填写正收益或负收益中的一部分' : '');
    return !empty;
  }
  function syncTopicForm(form) {
    const category = form.elements.category?.value || (['new', 'change'].includes(form.elements.kind.value) ? 'animal' : form.elements.kind.value);
    const kind = form.elements.category ? category === 'animal' ? (form.elements.requestType.value === 'change' ? 'change' : 'new') : category : form.elements.kind.value;
    form.elements.kind.value = kind;
    const change = kind === 'change', mechanism = kind === 'mechanism', website = kind === 'website', achievement = kind === 'achievement';
    const isWorkshop = kind === 'workshop', nonAnimal = hasRequestType(kind) || isWorkshop;
    const requestField = form.querySelector('[data-topic-request-field]');
    if (requestField) requestField.hidden = isWorkshop;
    for (const input of form.querySelectorAll?.('[name="requestType"]') || []) input.disabled = isWorkshop;
    const animalBodyField = form.querySelector('[data-animal-body-field]');
    if (animalBodyField) animalBodyField.hidden = nonAnimal;
    const generalBodyField = form.querySelector('[data-general-body-field]');
    if (generalBodyField) generalBodyField.hidden = !nonAnimal;
    form.elements.body.disabled = !nonAnimal;
    form.elements.body.required = nonAnimal;
    for (const name of ['positiveBody', 'negativeBody']) if (form.elements[name]) form.elements[name].disabled = nonAnimal;
    form.querySelector('[data-new-animal-field]').hidden = change || isWorkshop;
    form.querySelector('[data-change-animal-field]').hidden = !change;
    form.querySelector('[data-topic-skill-field]').hidden = nonAnimal;
    form.querySelector('[data-topic-title-field]').classList.toggle('full', nonAnimal);
    form.elements.animalName.required = !change && !isWorkshop;
    form.elements.animalName.disabled = change || isWorkshop;
    form.elements.animalId.disabled = !change;
    form.elements.skillName.disabled = nonAnimal;
    form.querySelector('#topic-title-label').textContent = isWorkshop ? '创意标题' : achievement ? '成就名称' : mechanism ? '标题（5 字以内）' : change || website ? '标题' : '新动物名称';
    form.elements.title.maxLength = mechanism ? 10 : 80;
    form.elements.title.placeholder = isWorkshop ? '为这一系列创意起个名字' : achievement ? '例如：绝境翻盘' : website ? '例如：增加对局搜索' : mechanism ? '例如：选角流程' : change ? '一句话说清楚修改议题' : '例如：水獭';
    form.querySelector('#topic-animal-name-label').textContent = nonAnimal ? '一句话描述' : '一句话介绍';
    form.elements.animalName.placeholder = achievement ? '用一句话概括这个成就' : website ? '用一句话概括网站功能请求' : mechanism ? '用一句话概括游戏机制提议' : '用一句话介绍它的特点';
    form.elements.body.placeholder = isWorkshop ? '描述你的主题、配色、同系列画面的关联与想带给大家的感受；图片可以稍后再补充…' : achievement ? '说明成就的解锁条件、设计想法或调整建议…' : website ? '描述使用场景、现有问题和期望的网站功能…' : mechanism ? '描述想新增的机制，或现有机制的问题和调整方案…' : '描述技能设想、现状问题，或给出可验证的修改方案…';
    workshop?.sync(form);
    validateTopicTitle(form);
    validateAnimalSections(form);
  }
  function openDelete(target) {
    if (target.type === 'boost' && target.canModerate !== true) return;
    state.deleting = { ...target, topicId: state.selectedId };
    const moderating = target.canModerate === true;
    const voteLabel = target.direction === 'down' ? '反对' : '支持';
    const label = target.type === 'boost' ? `${target.direction === 'down' ? '' : 'Boost '}${voteLabel}理由` : target.type === 'comment' ? '留言' : '议题';
    const note = target.type === 'boost' ? `对应的${voteLabel}票也将一同撤回。` : target.type === 'comment' ? '相关回复和投票也将移除。' : '相关留言、回复和投票也将移除。';
    deleteDialog.innerHTML = `<div class="dialog-heading"><div><h2 id="delete-dialog-title">${moderating ? '管理' : ''}删除${label}？</h2><p>${note}${moderating ? '理由会通知内容作者，并保留管理记录。' : ''}</p></div><button class="dialog-close" type="button" data-dialog-close aria-label="关闭">×</button></div><form data-delete-form><p>${target.type === 'topic' ? `确定删除「${esc(target.title)}」吗？` : target.type === 'boost' ? `确定删除这条${voteLabel}理由吗？<span class="delete-boost-preview">${esc(target.body)}</span>` : '确定删除这条留言吗？'}</p>${moderating ? '<label class="field-label" for="moderation-delete-reason">删除理由</label><textarea id="moderation-delete-reason" name="reason" maxlength="1000" required placeholder="说明不当内容及删除原因…"></textarea>' : ''}<p class="form-error" data-delete-error hidden role="alert"></p><div class="dialog-actions"><button class="button outline" type="button" data-dialog-close>取消</button><button class="button danger" type="submit">确认删除</button></div></form>`;
    deleteDialog.showModal();
    if (moderating) deleteDialog.querySelector('[name="reason"]')?.focus();
  }

  async function loadTopics({ reloadSelected = true, reshuffleRecommendations = false, recordSelectedView = false } = {}) {
    const version = ++listReadVersion, navigation = navigationVersion, identity = readIdentityKey();
    if (recordSelectedView && state.selectedId) pendingTopicView = { id: state.selectedId, navigation, identity };
    const stillCurrent = () => version === listReadVersion && navigation === navigationVersion && identity === readIdentityKey();
    const recommendationMode = reshuffleRecommendations || state.shufflingRecommendations || state.recommendations === null ? 'random' : 'selected';
    state.busy = true;
    try {
      const params = new URLSearchParams({ page: String(state.page), limit: String(state.limit) });
      params.set('recommendations', recommendationMode);
      if (recommendationMode === 'selected') for (const topic of state.recommendations || []) params.append('recommendationId', topic.id);
      if (state.topicStatus === 'mine') params.set('mine', 'true');
      else if (state.topicStatus !== 'all') params.set('status', state.topicStatus);
      if (state.kind) params.set('kind', state.kind);
      if (hasRequestType(state.kind) && state.requestType) params.set('requestType', state.requestType);
      if (state.kind === 'workshop' && state.workshopCategory) params.set('workshopCategory', state.workshopCategory);
      if (state.animalId) params.set('animalId', String(state.animalId));
      if (state.newTopicId) params.set('newTopicId', state.newTopicId);
      if (state.query) params.set('q', state.query);
      const data = await request(`/api/discussions?${params}`);
      if (!stillCurrent()) {
        // Opening a detail should not cancel a requested new group. Keep the
        // latest group's data without replacing the destination being read.
        if (state.shufflingRecommendations && version === listReadVersion && identity === readIdentityKey()) state.recommendations = data.recommendations || [];
        return;
      }
      state.topics = data.items || [];
      state.recommendations = data.recommendations || [];
      state.animalFilters = data.animalFilters || [];
      state.animalCount = Number(data.animalCount || 0);
      state.statusCounts = { pending: 0, accepted: 0, applied: 0, expired: 0, voided: 0, ...(data.statusCounts || {}) };
      state.mineCount = Number(data.mineCount || 0);
      state.total = Number(data.total || 0);
      state.page = Number(data.page || 1);
      state.pageCount = Math.max(1, Number(data.pageCount || 1));
      renderShell();
      if (state.selectedId) { if (reloadSelected) await loadTopic(state.selectedId, false); else renderSelectedTopic(); } else syncUrl();
    } catch (error) { if (stillCurrent()) { renderShell(); if (state.selectedId && state.selected) renderSelectedTopic(); flash(error.message, true); } }
    finally {
      if (version === listReadVersion) {
        state.busy = false;
        state.shufflingRecommendations = false;
        syncRecommendationShuffleButton();
      }
    }
  }
  async function loadTopic(id, push = true, card = null) {
    const revealDetail = push && state.selectedId !== id;
    const carryPendingView = push && pendingTopicView?.id === id && pendingTopicView.navigation === navigationVersion && pendingTopicView.identity === readIdentityKey();
    if (state.selectedId !== id) state.editingComment = null;
    if (push) {
      if (!state.selectedId) rememberListPosition(id, card);
      navigationVersion++;
      // Record the user's destination before waiting, so a mutation's automatic
      // refresh cannot reopen the topic the user is already leaving.
      if (state.selectedId !== id) {
        state.selectedId = id; state.selected = null; state.replyTarget = null;
        renderSelectedTopic();
      }
    }
    const version = ++detailReadVersion, navigation = navigationVersion, identity = readIdentityKey();
    if (revealDetail || carryPendingView) pendingTopicView = { id, navigation, identity };
    const stillCurrent = () => version === detailReadVersion && navigation === navigationVersion && identity === readIdentityKey();
    try {
      const data = await request(`/api/discussions/${encodeURIComponent(id)}`);
      if (!stillCurrent()) return;
      state.selected = discussion(data);
      state.selectedId = id;
      renderSelectedTopic();
      if (revealDetail) app.querySelector('.discussion-content')?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
      if (push) syncUrl();
      focusLinkedComment();
      if (pendingTopicView?.id === id && pendingTopicView.navigation === navigation && pendingTopicView.identity === identity) {
        pendingTopicView = null;
        void recordTopicView(id, navigation, identity);
      }
    } catch (error) { if (stillCurrent()) { stopExpiryCountdown(); state.editingComment = null; await closeTopic(); flash(error.message, true); } }
  }
  async function refreshSelected() { if (state.selectedId) await loadTopic(state.selectedId, false); else await loadTopics(); }
  async function setIdentity(form) {
    const account=currentAccount(),name=account?.name||String(form.elements.name.value||'').trim();
    const role=form.elements.role.value;
    if(role==='judge'&&!judgeAllowed()){openIdentity();flash('完成裁判教程后即可使用裁判身份。',true);return;}
    if (!battleTag.isValid(name)) {
      const target = form.querySelector('[data-form-error]');
      if (target) { target.hidden = false; target.textContent = battleTag.error; }
      else flash(battleTag.error, true);
      form.elements.name.focus?.(); return;
    }
    try {
      const completing = !account&&form.dataset?.completeIdentity === 'true';
      const data = await request(completing ? '/api/session/identity' : '/api/session', { method: 'POST', body: completing ? { name } : account?{role}:{name,role} });
      rememberSession({ ...(completing ? state.session : {}), ...(data.session || data), requiresBattleTag: false });
      identityLabel(); identityDialog.close(); flash(`${completing ? '已补全战网 ID：' : '已切换为 '}${state.session.name}`); await loadTopics(); openLinkedSkinDraft();
    } catch (error) { const target = identityDialog.querySelector('.form-error'); if (target) { target.hidden = false; target.textContent = error.message; } else flash(error.message, true); }
  }
  function warnAnimalBalance(form, payload) {
    state.pendingAnimalProposal = { form, name: state.session.name, editingId: state.editingTopic?.id || null };
    const missing = !payload.positiveBody ? '正收益部分' : '负收益部分';
    animalBalanceDialog.innerHTML = `<div class="dialog-heading"><div><h2 id="animal-balance-title">再考虑一下收益设计？</h2></div><button class="dialog-close" type="button" data-dialog-close aria-label="返回补充">×</button></div><p id="animal-balance-description">${missing}尚未填写。除非机制非常有趣，我们会优先考虑同时有正收益和负收益的动物。</p><div class="dialog-actions"><button class="button outline" type="button" data-dialog-close autofocus>返回补充</button><button class="button gold" type="button" data-submit-unbalanced>仍要提交</button></div>`;
    animalBalanceDialog.showModal();
  }
  async function continueAnimalProposal() {
    const pending = state.pendingAnimalProposal;
    animalBalanceDialog.close();
    if (!pending || !topicDialog.open || topicDialog.querySelector('form') !== pending.form) return;
    if (state.session?.name !== pending.name || (state.editingTopic?.id || null) !== pending.editingId) { flash('身份或议题已改变，请重新确认后提交。', true); return; }
    await saveTopic(pending.form, { allowUnbalanced: true });
  }
  async function saveTopic(form, { allowUnbalanced = false } = {}) {
    if (!requireIdentity() || topicSaves.has(form)) return;
    if (form.workshopOwnerKey && form.workshopOwnerKey !== readIdentityKey()) {
      const error = form.querySelector('[data-form-error]'); error.hidden = false; error.textContent = '登录身份已改变，请重新打开发起议题窗口后提交。'; return;
    }
    syncTopicForm(form);
    const payload = Object.fromEntries(new FormData(form).entries());
    delete payload.category;
    delete payload.workshopCategory;
    if (form.elements.kind.value === 'workshop') {
      try {
        if (!workshop) throw new Error('创意工坊暂未载入，请刷新后重试。');
        Object.assign(payload, workshop.payload(form));
      } catch (error) { const target = form.querySelector('[data-form-error]'); target.hidden = false; target.textContent = error.message; return; }
      delete payload.animalName;
    }
    if (!validateTopicTitle(form)) { form.elements.title.reportValidity(); return; }
    if (!validateAnimalSections(form)) { form.elements.positiveBody.reportValidity(); return; }
    payload.kind = Object.hasOwn(topicKindLabels, payload.kind) ? payload.kind : 'new';
    if (!hasRequestType(payload.kind)) delete payload.requestType;
    if (payload.kind === 'change') { payload.animalId = Number(payload.animalId); delete payload.animalName; }
    else delete payload.animalId;
    if (['new', 'change'].includes(payload.kind)) {
      delete payload.body;
      payload.positiveBody = String(payload.positiveBody || '').trim();
      payload.negativeBody = String(payload.negativeBody || '').trim();
      if (!allowUnbalanced && (!payload.positiveBody || !payload.negativeBody)) { warnAnimalBalance(form, payload); return; }
    } else { delete payload.positiveBody; delete payload.negativeBody; }
    const editing = !!state.editingTopic;
    const republishing = state.editingTopic?.status === 'expired';
    topicSaves.add(form);
    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const data = state.editingTopic ? await request(`/api/discussions/${encodeURIComponent(state.editingTopic.id)}`, { method: 'PATCH', body: { ...payload, revision: state.editingTopic.revision } }) : await request('/api/discussions', { method: 'POST', body: payload });
      const item = discussion(data); topicDialog.close(); if (!['all', 'mine'].includes(state.topicStatus)) state.topicStatus = editing ? topicStatus(item.status) : 'pending'; state.selectedId = item.id; state.selected = item; await loadTopics(); await loadTopic(item.id, true); flash(republishing ? '议题已重新发布' : editing ? '议题已更新' : '议题已发布');
    } catch (error) { const target = form.querySelector('[data-form-error]'); target.hidden = false; target.textContent = error.message; }
    finally { topicSaves.delete(form); if (submit) submit.disabled = false; }
  }
  async function saveComment(form) {
    if (topicParticipationIsClosed(state.selected)) { flash('当前议题暂不接受新增留言。', true); return; }
    if (!requireIdentity() || !state.selectedId) return;
    const body = String(new FormData(form).get('body') || '').trim(); if (!body) return;
    try { const data = await request(`/api/discussions/${encodeURIComponent(state.selectedId)}/comments`, { method: 'POST', body: { body, parentId: state.replyTarget?.id || null } }); state.selected = discussion(data); state.replyTarget = null; form.reset(); renderSelectedTopic(); flash('留言已发布'); }
    catch (error) { flash(error.message, true); }
  }
  function openCommentEditor(comment) {
    if (topicParticipationIsClosed(state.selected)) { flash('当前议题不能编辑留言。', true); return; }
    if (!requireIdentity() || comment.canEdit !== true || comment.acceptedAt || state.editingComment?.saving) return;
    state.editingComment = { id: comment.id, topicId: state.selectedId, name: state.session.name, revision: comment.revision, body: comment.body, saving: false, error: '', conflict: false };
    renderSelectedTopic(comment.id);
    app.querySelector('[data-comment-edit-form] textarea')?.focus({ preventScroll: true });
  }
  function cancelCommentEdit(id) {
    if (state.editingComment?.id !== id || state.editingComment.saving) return;
    state.editingComment = null;
    renderSelectedTopic(id);
  }
  async function refreshCommentEdit(id) {
    const editor = state.editingComment;
    if (editor?.id !== id || editor.saving) return;
    editor.saving = true;
    renderSelectedTopic(id);
    try {
      const data = await request(`/api/discussions/${encodeURIComponent(editor.topicId)}`);
      if (state.editingComment !== editor || state.selectedId !== editor.topicId || state.session?.name !== editor.name) return;
      state.selected = discussion(data);
      const comment = state.selected.comments?.find(item => item.id === id);
      editor.revision = comment?.revision;
      editor.error = ''; editor.conflict = false;
    } catch (error) { editor.error = error.message; }
    finally { editor.saving = false; if (state.editingComment === editor) renderSelectedTopic(id); }
  }
  async function saveEditedComment(form) {
    const editor = state.editingComment;
    if (!editor || editor.saving || form.dataset.commentId !== editor.id || editor.topicId !== state.selectedId || topicParticipationIsClosed(state.selected)) return;
    editor.body = String(form.elements.body.value || '');
    const body = editor.body.trim();
    if (!body || [...body].length > 2000) {
      editor.error = '请填写 1–2000 字的留言。'; renderSelectedTopic(editor.id); return;
    }
    editor.saving = true; editor.error = '';
    renderSelectedTopic(editor.id);
    try {
      if (!await ensureVoteIdentity() || state.editingComment !== editor || state.session.name !== editor.name || state.selectedId !== editor.topicId) return;
      const data = await request(`/api/discussions/${encodeURIComponent(editor.topicId)}/comments/${encodeURIComponent(editor.id)}`, { method: 'PATCH', body: { body, revision: editor.revision } });
      if (state.editingComment !== editor || state.selectedId !== editor.topicId || state.session?.name !== editor.name) return;
      state.selected = discussion(data); state.editingComment = null;
      renderSelectedTopic(editor.id); flash('留言已更新');
    } catch (error) { editor.error = error.message; editor.conflict = error.status === 409; }
    finally { editor.saving = false; if (state.editingComment === editor) renderSelectedTopic(editor.id); }
  }
  async function toggleVote(id, direction = 'up') {
    const key = `topic:${id}`;
    if (voteRequests.has(key)) return;
    voteRequests.add(key);
    try {
      if (!await ensureVoteIdentity()) return;
      const topic = state.selected?.id === id ? state.selected : state.topics.find(item => item.id === id) || state.recommendations?.find(item => item.id === id);
      if (!topic) return;
      if (topicParticipationIsClosed(topic)) { flash('当前议题已停止投票。', true); return; }
      const opposed = direction === 'down';
      const label = opposed ? '反对' : '支持';
      const alreadyVoted = opposed ? topic.opposedByMe === true || topic.votedDirection === 'down' : topic.votedByMe;
      if (!alreadyVoted) {
        if (voteReasonDialog.open) return;
        state.pendingVote = { id, name: state.session.name, direction };
        voteReasonDialog.innerHTML = `<form data-vote-reason-form><div class="dialog-heading"><div><h2 id="vote-reason-dialog-title">${label}「${esc(topic.title)}」</h2><p>写下超过 10 个字的${label}理由，${opposed ? '提交后将展示在帖子下方的反对理由中。' : '提交后将以 Boost 展示在帖子下方。'}${!opposed && topic.canEdit === true ? '自己的投票不计入支持人数。' : ''}</p>${!opposed && topicStatus(topic.status) === 'accepted' ? '<p class="field-help">议题待应用，此次支持不计入邀请奖励。</p>' : ''}</div><button class="dialog-close" type="button" data-dialog-close aria-label="关闭">×</button></div><aside class="support-reason-notice" id="support-reason-notice"><strong>请写下你自己的思考</strong><p>说明你为什么${label}、认为会带来什么变化。无意义灌水${label}可能被管理人员删除。</p></aside><label class="field-label" for="vote-reason">${label}理由</label><textarea id="vote-reason" name="reason" rows="5" maxlength="2000" required aria-describedby="support-reason-notice support-reason-format" placeholder="为什么${label}这条议题？"></textarea><p class="field-help" id="support-reason-format">请勿连续输入标点符号，标点之间加空格或换行也不允许。</p><p class="form-error" data-form-error role="alert" hidden></p><div class="dialog-actions"><button class="button outline" type="button" data-dialog-close>取消</button><button class="button primary" type="submit">提交理由并${label}</button></div></form>`;
        voteReasonDialog.showModal();
        voteReasonDialog.querySelector('textarea')?.focus();
        return;
      }
      await writeTopicVote(id, { voted: false, ...(opposed ? { direction } : {}) });
    }
    catch (error) { flash(error.message, true); }
    finally { voteRequests.delete(key); }
  }
  async function writeTopicVote(id, payload) {
    const data = await request(`/api/discussions/${encodeURIComponent(id)}/vote`, { method: 'POST', body: payload });
    const item = discussion(data);
    state.topics = state.topics.map(topic => topic.id === id ? item : topic);
    state.recommendations = state.recommendations?.map(topic => topic.id === id ? item : topic) ?? null;
    if (state.selectedId === id) state.selected = item;
    await loadTopics();
    flash(payload.direction === 'down' ? item.opposedByMe ? '已反对，反对理由已发布' : '已取消反对，反对理由已撤回' : item.votedByMe ? '已支持，Boost 已发布' : '已取消支持，Boost 已撤回');
  }
  async function submitVoteReason(form) {
    const pending = state.pendingVote;
    if (!pending || !voteReasonDialog.open) return;
    const key = `topic:${pending.id}`;
    if (voteRequests.has(key)) return;
    const reason = String(form.elements.reason.value || '').trim();
    const label = pending.direction === 'down' ? '反对' : '支持';
    const errorTarget = form.querySelector('[data-form-error]');
    const showError = message => { errorTarget.hidden = false; errorTarget.textContent = message; };
    if ([...reason].length <= 10 || [...reason].length > 2000) {
      showError(`请填写超过 10 个字、最多 2000 字的${label}理由。`);
      form.elements.reason.focus();
      return;
    }
    if (/\p{P}\s*\p{P}/u.test(reason)) {
      showError(`${label}理由不能包含连续标点符号，标点之间加空格或换行也不允许。`);
      form.elements.reason.focus(); return;
    }
    voteRequests.add(key);
    const button = form.querySelector('[type="submit"]');
    if (button) button.disabled = true;
    errorTarget.hidden = true;
    try {
      if (!await ensureVoteIdentity()) return;
      if (state.pendingVote !== pending || !voteReasonDialog.open) return;
      if (state.session.name !== pending.name) {
        showError(`登录身份已改变，请关闭此窗口后重新点击${label}。`);
        return;
      }
      await writeTopicVote(pending.id, { voted: true, reason, ...(pending.direction === 'down' ? { direction: 'down' } : {}) });
      if (state.pendingVote === pending) voteReasonDialog.close();
    } catch (error) { showError(error.message); }
    finally { voteRequests.delete(key); if (button) button.disabled = false; }
  }
  voteReasonDialog.addEventListener('close', () => { state.pendingVote = null; });
  async function adoptTopic(id, withdraw = false) {
    if (!requireIdentity() || !state.selected || state.selected.id !== id) return;
    if (withdraw ? !state.selected.canWithdrawAdoption : !state.selected.canAdopt) return;
    try {
      const data = await request(`/api/discussions/${encodeURIComponent(id)}/${withdraw ? 'withdraw-adoption' : 'adopt'}`, { method: 'POST', body: { revision: state.selected.revision } });
      state.selected = discussion(data);
      if (!['all', 'mine'].includes(state.topicStatus)) state.topicStatus = topicStatus(state.selected.status);
      state.kind = '';
      state.animalId = null;
      state.newTopicId = null;
      state.page = 1;
      syncUrl();
      await loadTopics();
      flash(withdraw ? '已撤回采纳，议题回到待采纳' : '议题已采纳，已进入待应用');
    } catch (error) { flash(error.message, true); }
  }
  async function toggleCommentVote(commentId, direction) {
    const topicId = state.selectedId;
    if (!topicId || ['expired', 'voided'].includes(topicStatus(state.selected?.status))) return;
    const key = `comment:${topicId}:${commentId}`;
    if (voteRequests.has(key)) return;
    voteRequests.add(key);
    try {
      if (!await ensureVoteIdentity() || state.selectedId !== topicId) return;
      const comment = state.selected?.comments?.find(item => item.id === commentId);
      if (!comment || ['expired', 'voided'].includes(topicStatus(state.selected?.status))) return;
      const selectedDirection = commentVoteDirection(comment) === direction ? null : direction;
      const data = await request(`/api/discussions/${encodeURIComponent(topicId)}/comments/${encodeURIComponent(commentId)}/vote`, { method: 'POST', body: { direction: selectedDirection } });
      if (state.selectedId !== topicId) return;
      state.selected = discussion(data);
      renderSelectedTopic();
    } catch (error) { flash(error.message, true); }
    finally { voteRequests.delete(key); }
  }
  async function adoptComment(commentId, withdraw = false) {
    const topicId = state.selectedId;
    const comment = state.selected?.comments?.find(item => item.id === commentId);
    if (!topicId || !comment || !requireIdentity()) return;
    if (withdraw ? !(comment.acceptedAt && comment.canWithdrawAdoption === true) : (!comment.canAdopt || comment.acceptedAt || topicIsFrozen(state.selected))) return;
    const key = `adopt-comment:${topicId}:${commentId}`;
    if (voteRequests.has(key)) return;
    voteRequests.add(key);
    try {
      const data = await request(`/api/discussions/${encodeURIComponent(topicId)}/comments/${encodeURIComponent(commentId)}/${withdraw ? 'withdraw-adoption' : 'adopt'}`, { method: 'POST', body: { revision: comment.revision } });
      if (state.selectedId !== topicId) return;
      state.selected = discussion(data);
      renderSelectedTopic();
      flash(withdraw ? '已撤回留言采纳' : '留言已采纳');
    } catch (error) { flash(error.message, true); }
    finally { voteRequests.delete(key); }
  }
  async function confirmDelete() {
    if (!requireIdentity()) return;
    const target = state.deleting; if (!target) return;
    const moderating = target.canModerate === true;
    if (target.type === 'boost' && !moderating) return;
    if (!moderating && (target.type === 'topic' ? ['accepted', 'applied'].includes(topicStatus(state.selected?.status)) : topicParticipationIsClosed(state.selected))) { flash('当前内容不能删除。', true); return; }
    const reasonField = deleteDialog.querySelector('[name="reason"]');
    const reason = moderating ? String(reasonField?.value || '').trim() : null;
    if (moderating && (!reason || [...reason].length > 1000)) {
      const error = deleteDialog.querySelector('[data-delete-error]');
      if (error) { error.textContent = '请填写 1–1000 字的删除理由。'; error.hidden = false; }
      reasonField?.focus(); return;
    }
    const body = target.type === 'boost' ? { reason } : { revision: target.revision, ...(moderating ? { reason } : {}) };
    const key = `delete:${target.type}:${target.topicId}:${target.id}`;
    if (voteRequests.has(key)) return;
    voteRequests.add(key);
    const button = deleteDialog.querySelector('[type="submit"]');
    if (button) button.disabled = true;
    try {
      if (target.type === 'boost') await request(`/api/discussions/${encodeURIComponent(target.topicId)}/boosts/${encodeURIComponent(target.id)}`, { method: 'DELETE', body });
      else if (target.type === 'comment') await request(`/api/discussions/${encodeURIComponent(target.topicId)}/comments/${encodeURIComponent(target.id)}`, { method: 'DELETE', body });
      else await request(`/api/discussions/${encodeURIComponent(target.id)}`, { method: 'DELETE', body });
      if (state.deleting === target) { deleteDialog.close(); state.deleting = null; }
      if (target.type === 'boost') await loadTopics({ reloadSelected: state.selectedId === target.topicId });
      else if (target.type === 'comment') { if (state.replyTarget?.id === target.id) state.replyTarget = null; if (state.selectedId === target.topicId) await refreshSelected(); }
      else { if (state.selectedId === target.id) { state.selectedId = null; state.selected = null; state.replyTarget = null; state.editingComment = null; } await loadTopics(); }
      flash(target.type === 'boost' ? target.direction === 'down' ? '反对理由已删除，对应反对已撤回' : 'Boost 已删除，对应支持已撤回' : '已删除');
    } catch (error) {
      if (state.deleting === target) { const field = deleteDialog.querySelector('[data-delete-error]'); if (field) { field.hidden = false; field.textContent = error.message; } }
      flash(error.message, true);
    } finally { voteRequests.delete(key); if (button) button.disabled = false; }
  }

  app.addEventListener('pointerover', startCardView);
  app.addEventListener('pointerout', event => {
    if (cardView && !cardView.card.contains(event.relatedTarget)) stopCardView();
  });
  app.addEventListener('click', event => {
    const card = event.target.closest('.topic-card[data-topic-open]');
    const target = event.target.closest('button, a');
    if (target?.matches('[data-profile-link]')) return;
    if (!target && card) return void loadTopic(card.dataset.topicOpen, true, card);
    if (!target) return;
    if (target.matches('[data-workshop-browse]')) {
      const id = target.dataset.workshopBrowse;
      const topic = state.selected?.id === id ? state.selected : [...state.topics,...(state.recommendations || [])].find(item => item.id === id);
      if (topic && workshop?.browse(topic)) {
        stopCardView();
        void recordTopicView(id, navigationVersion, readIdentityKey());
      }
      return;
    }
    if (target.matches('[data-action="new-topic"]')) return openTopic();
    if (target.matches('[data-action="identity"]')) return openIdentity();
    if (target.matches('[data-action="refresh"]')) return void loadTopics();
    if (target.matches('[data-action="shuffle-recommendations"]')) return void shuffleRecommendations();
    if (target.matches('[data-status-filter]')) { navigationVersion++; state.topicStatus = topicFilterStatus(target.dataset.statusFilter); state.replyTarget = null; state.page = 1; state.selectedId = null; state.selected = null; syncUrl(); return void loadTopics(); }
    if (target.matches('[data-request-type-filter]')) { navigationVersion++; state.requestType = target.dataset.requestTypeFilter; state.animalId = null; state.newTopicId = null; state.replyTarget = null; state.page = 1; state.selectedId = null; state.selected = null; syncUrl(); return void loadTopics(); }
    if (target.matches('[data-workshop-category-filter]')) { navigationVersion++; state.kind = 'workshop'; state.workshopCategory = target.dataset.workshopCategoryFilter; state.requestType = ''; state.animalId = null; state.newTopicId = null; state.replyTarget = null; state.page = 1; state.selectedId = null; state.selected = null; syncUrl(); return void loadTopics(); }
    if (target.matches('[data-kind-filter]')) { navigationVersion++; state.kind = target.dataset.kindFilter; state.requestType = ''; state.workshopCategory = ''; state.animalId = null; state.newTopicId = null; state.replyTarget = null; state.page = 1; state.selectedId = null; state.selected = null; syncUrl(); return void loadTopics(); }
    if (target.matches('[data-animal-filter]')) { navigationVersion++; state.animalId = target.dataset.animalFilter ? Number(target.dataset.animalFilter) : null; state.newTopicId = null; state.kind = ''; state.workshopCategory = ''; state.replyTarget = null; state.page = 1; state.selectedId = null; state.selected = null; syncUrl(); return void loadTopics(); }
    if (target.matches('[data-new-animal-filter]')) { navigationVersion++; state.newTopicId = target.dataset.newAnimalFilter; state.animalId = null; state.kind = ''; state.workshopCategory = ''; state.replyTarget = null; state.page = 1; state.selectedId = null; state.selected = null; syncUrl(); return void loadTopics(); }
    if (target.matches('[data-page]')) { state.page = Number(target.dataset.page); return void loadTopics(); }
    if (target.matches('[data-topic-open]') && !target.matches('[data-vote]') && !target.closest('[data-vote]')) return void loadTopic(target.dataset.topicOpen, true, card);
    if (target.matches('[data-adopt-topic]')) return void adoptTopic(target.dataset.adoptTopic);
    if (target.matches('[data-withdraw-adoption]')) return void adoptTopic(target.dataset.withdrawAdoption, true);
    if (target.matches('[data-vote]')) return void toggleVote(target.dataset.vote, target.dataset.voteDirection || 'up');
    if (target.matches('[data-comment-vote]')) return void toggleCommentVote(target.dataset.commentId, target.dataset.commentVote);
    if (target.matches('[data-adopt-comment]')) return void adoptComment(target.dataset.adoptComment);
    if (target.matches('[data-withdraw-comment-adoption]')) return void adoptComment(target.dataset.withdrawCommentAdoption, true);
    if (target.matches('[data-close-topic]')) return void closeTopic();
    if (target.matches('[data-reply-comment]')) { const comment = state.selected?.comments?.find(item => item.id === target.dataset.replyComment); if (!comment) return; state.replyTarget = comment; if (!requireIdentity()) return; renderSelectedTopic(); const form = app.querySelector('[data-comment-form] textarea'); form?.focus(); form?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (target.matches('[data-cancel-reply]')) { state.replyTarget = null; if (state.selected) renderSelectedTopic(); return; }
    if (target.matches('[data-edit-topic]')) return openTopic(state.selected);
    if (target.matches('[data-delete-topic]')) return openDelete({ type: 'topic', id: state.selected.id, revision: state.selected.revision, title: state.selected.title, canModerate: state.selected.canModerate === true });
    if (target.matches('[data-edit-comment]')) { const comment = state.selected?.comments?.find(item => item.id === target.dataset.editComment); if (comment) openCommentEditor(comment); return; }
    if (target.matches('[data-cancel-comment-edit]')) return cancelCommentEdit(target.dataset.cancelCommentEdit);
    if (target.matches('[data-refresh-comment-edit]')) return void refreshCommentEdit(target.dataset.refreshCommentEdit);
    if (target.matches('[data-delete-boost]')) { const boost = [...(state.selected?.boosts || []), ...(state.selected?.oppositions || [])].find(item => item.id === target.dataset.deleteBoost); if (boost?.canModerate === true) openDelete({ type: 'boost', ...boost }); return; }
    if (target.matches('[data-delete-comment]')) { const comment = state.selected?.comments?.find(item => item.id === target.dataset.deleteComment); if (comment) openDelete({ type: 'comment', ...comment }); return; }
  });
  app.addEventListener('submit', event => { if (event.target.matches('[data-comment-edit-form]')) { event.preventDefault(); void saveEditedComment(event.target); } else if (event.target.matches('[data-comment-form]')) { event.preventDefault(); void saveComment(event.target); } });
  app.addEventListener('keydown', event => { const card = event.target.closest('.topic-card[data-topic-open]'); if (card && !event.target.closest('button, a, input, textarea') && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); void loadTopic(card.dataset.topicOpen, true, card); } });
  app.addEventListener('toggle', event => {
    if (event.target.matches('.discussion-filter-panel')) state.filtersOpen = event.target.open;
    else if (event.target.matches('[data-filter-group]') && Object.hasOwn(state.filterGroupsOpen, event.target.dataset.filterGroup)) state.filterGroupsOpen[event.target.dataset.filterGroup] = event.target.open;
  }, true);
  document.addEventListener('submit', event => { if (event.target.matches('[data-identity-form]')) { event.preventDefault(); void setIdentity(event.target); } if (event.target.matches('[data-topic-form]')) { event.preventDefault(); void saveTopic(event.target); } });
  document.addEventListener('submit', event => { if (event.target.matches('[data-vote-reason-form]')) { event.preventDefault(); void submitVoteReason(event.target); } });
  document.addEventListener('submit', event => { if (event.target.matches('[data-delete-form]')) { event.preventDefault(); void confirmDelete(); } });
  animalBalanceDialog.addEventListener('click', event => { if (event.target.closest('[data-submit-unbalanced]')) void continueAnimalProposal(); });
  animalBalanceDialog.addEventListener('close', () => { state.pendingAnimalProposal = null; });
  topicDialog.addEventListener('close', () => { state.pendingAnimalProposal = null; if (animalBalanceDialog.open) animalBalanceDialog.close(); });
  document.addEventListener('click', event => {
    const target = event.target.closest('[data-dialog-close], [data-confirm-delete]'); if (!target) return;
    if (target.matches('[data-confirm-delete]')) return void confirmDelete();
    target.closest('dialog')?.close();
  });
  let searchTimer = null, searchComposing = false;
  function scheduleTopicSearch(input, composing = false) {
    window.clearTimeout(searchTimer);
    searchTimer = null;
    const navigation = ++navigationVersion;
    if (searchComposing || composing) return;
    searchTimer = window.setTimeout(() => {
      searchTimer = null;
      if (searchComposing || navigation !== navigationVersion) return;
      state.query = input.value.trim(); state.page = 1;
      state.selectedId = null; state.selected = null; state.replyTarget = null; state.editingComment = null;
      syncUrl(); void loadTopics();
    }, 320);
  }
  app.addEventListener('compositionstart', event => {
    if (event.target.id !== 'discussion-search') return;
    searchComposing = true;
    scheduleTopicSearch(event.target);
  });
  app.addEventListener('compositionend', event => {
    if (event.target.id !== 'discussion-search') return;
    searchComposing = false;
    scheduleTopicSearch(event.target);
  });
  app.addEventListener('input', event => {
    if (event.target.name === 'body') {
      const form = event.target.closest('[data-comment-edit-form]');
      if (form && state.editingComment?.id === form.dataset.commentId && !state.editingComment.saving) state.editingComment.body = event.target.value;
      return;
    }
    if (event.target.id !== 'discussion-search') return;
    scheduleTopicSearch(event.target, event.isComposing);
  });
  document.getElementById('session-identity-label')?.addEventListener('click', openIdentity);
  window.addEventListener?.('hashchange', focusLinkedComment);
  window.addEventListener?.('popstate', () => { void restoreTopicLocation(); });
  window.addEventListener?.('pagehide', () => { stopExpiryCountdown(); stopCardView(); });
  window.addEventListener?.('blur', stopCardView);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopCardView(); });
  window.addEventListener?.('pageshow', syncExpiryCountdown);

  window.addEventListener?.('zoo:identity-saved', event => {
    rememberSession(event.detail);
    identityLabel();
    void loadTopics();
  });
  function readLocationState() {
    const params = new URLSearchParams(location.search);
    state.topicStatus = topicFilterStatus(params.get('status'));
    state.kind = Object.hasOwn(topicKindLabels, params.get('kind')) ? params.get('kind') : '';
    state.requestType = hasRequestType(state.kind) && Object.hasOwn(requestTypeLabels, params.get('requestType')) ? params.get('requestType') : '';
    state.workshopCategory = state.kind === 'workshop' && Object.hasOwn(workshopCategories, params.get('workshopCategory')) ? params.get('workshopCategory') : '';
    state.animalId = Number(params.get('animalId')) || null;
    state.newTopicId = params.get('newTopic') || null;
    state.query = params.get('q') || '';
    state.selectedId = params.get('topic') || null;
  }
  async function restoreTopicLocation() {
    const previousId = state.selectedId;
    navigationVersion++;
    listReturnPoint = null;
    readLocationState();
    const recordSelectedView = !!state.selectedId && state.selectedId !== previousId;
    if (state.selected?.id !== state.selectedId) state.selected = null;
    state.replyTarget = null; state.editingComment = null;
    renderShell();
    await loadTopics({ recordSelectedView });
  }
  async function bootstrap() {
    const [catalog] = await Promise.all([
      fetch('/assets/animal-catalog.json').then(response => {
        if (!response.ok) throw new Error('动物图鉴加载失败，请刷新重试。');
        return response.json();
      }),
      globalThis.ZooAccountReady,
    ]);
    roles = catalog.roles;
    readLocationState();
    let remembered = readIdentity();
    remembered=accountIdentity(remembered);
    if (remembered) {
      try { await restoreIdentity(remembered); }
      catch { state.session = null; }
    }
    identityLabel(); renderShell(); await loadTopics({ recordSelectedView: !!state.selectedId });
    openLinkedSkinDraft();
  }
  bootstrap().catch(error => { status.textContent = error.message || '讨论区加载失败，请刷新重试。'; });
})();
