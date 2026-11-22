(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const { matchMarkup } = globalThis.ZooMatchRecords;
  const sizes = [5, 10, 15];
  let account = null, request = null, readVersion = 0, loading = false, loaded = false, pageActive = true;
  let view = { page:1, pageSize:5, score:'scored', role:'all', total:0, pageCount:1, participation:0, matches:[] };
  let pendingView = null;
  function message(text = '') {
    $('match-history-message').textContent = text;
    $('match-history-message').hidden = !text;
  }
  function syncControls() {
    const selected = pendingView || view;
    $('match-history-scope').value = selected.score;
    $('match-history-role').value = selected.role;
    $('match-history-page-size').value = String(selected.pageSize);
    // Filters remain available so a new choice can cancel a slow request.
    for (const id of ['scope', 'role', 'page-size']) $('match-history-' + id).disabled = !account;
    $('match-history-reload').disabled = !account || loading;
    $('match-history-prev').disabled = !account || loading || view.page <= 1;
    $('match-history-next').disabled = !account || loading || view.page >= view.pageCount;
    $('match-history-panel').setAttribute('aria-busy', String(loading));
    $('match-history-main').setAttribute('aria-busy', String(loading));
  }
  function render() {
    const { page, pageSize, total, pageCount, matches } = view;
    const empty = !view.participation ? '还没有赛事记录。到对战大厅，开始你的第一场比赛。'
      : view.role !== 'all' ? `暂无${view.role === 'god' ? '上帝' : '选手'}${view.score === 'scored' ? '已计分' : ''}比赛，可切换筛选查看其他记录。`
      : view.score === 'scored' ? '暂无已计分比赛，可切换为全部比赛查看。' : '暂无比赛记录。';
    $('match-history-list').innerHTML = matches.length ? matches.map(match => matchMarkup(match)).join('')
      : `<p class="account-empty">${empty}${!view.participation ? '<a class="match-history-empty-link" href="/arena">前往对战大厅 ↗</a>' : ''}</p>`;
    $('match-history-status').textContent = total ? `共 ${total} 场${view.score === 'scored' ? '已计分' : ''}比赛 · 展开查看每局明细` : '当前范围内暂无比赛记录';
    $('match-history-pagination').hidden = pageCount <= 1;
    $('match-history-page-status').textContent = total ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} / ${total} 场` : '';
    $('match-history-page-number').textContent = `第 ${page} / ${pageCount} 页`;
  }
  function discardAccount() {
    account = null; loaded = false;
    view = { ...view, matches:[], total:0, page:1, pageCount:1, participation:0 };
    $('match-history-list').innerHTML = '<p class="account-empty">请登录后查看自己的比赛记录。</p>';
    $('match-history-pagination').hidden = true;
    $('match-history-status').textContent = '请先登录';
  }
  async function loadRecords(next = view, { focusPage = false } = {}) {
    if (!account || !pageActive) return false;
    const selected = { page:next.page, pageSize:next.pageSize, score:next.score, role:next.role };
    if (!Number.isSafeInteger(selected.page) || selected.page < 1 || !sizes.includes(selected.pageSize)
      || !['scored', 'all'].includes(selected.score) || !['all', 'player', 'god'].includes(selected.role)) return false;
    request?.abort();
    const controller = new AbortController(), version = ++readVersion;
    request = controller; pendingView = selected; loading = true;
    const current = () => version === readVersion && !controller.signal.aborted && !!account;
    message(); syncControls();
    $('match-history-status').textContent = '正在读取记录…';
    const query = new URLSearchParams();
    if (selected.page > 1) query.set('page', selected.page);
    if (selected.pageSize !== 5) query.set('pageSize', selected.pageSize);
    if (selected.score !== 'scored') query.set('score', selected.score);
    if (selected.role !== 'all') query.set('role', selected.role);
    try {
      const response = await fetch('/api/account/stats' + (query.size ? '?' + query : ''), {
        credentials:'same-origin', cache:'no-store', signal:controller.signal,
      });
      const data = await response.json();
      if (!current()) return false;
      if (!response.ok) {
        if (response.status === 401) discardAccount();
        throw new Error(data.error || '比赛记录暂时无法读取，请重试。');
      }
      const matches = Array.isArray(data.matches) ? data.matches : [];
      const pagination = data.pagination || {};
      const total = Number.isSafeInteger(pagination.total) && pagination.total >= 0 ? pagination.total : matches.length;
      const pageCount = Math.max(1, Math.ceil(total / selected.pageSize));
      const page = Number.isSafeInteger(pagination.page) ? Math.max(1, Math.min(pagination.page, pageCount)) : Math.min(selected.page, pageCount);
      view = { ...selected, matches, total, page, pageCount, participation:Number(data.summary?.tournaments) || total };
      loaded = true; render();
      if (focusPage) {
        $('match-history-heading').scrollIntoView({ behavior:globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block:'start' });
        $('match-history-page-number').focus({ preventScroll:true });
      }
      return true;
    } catch (error) {
      if (version !== readVersion || controller.signal.aborted) return false;
      message(error.message || '比赛记录暂时无法读取，请重试。');
      if (account) {
        if (!loaded) $('match-history-list').innerHTML = '<p class="account-empty">比赛记录读取失败，请点击「更新记录」重试。</p>';
        $('match-history-status').textContent = loaded ? '读取失败，保留上次的记录。请重试。' : '读取失败，请点击更新记录重试。';
      }
      return false;
    } finally {
      if (version === readVersion) {
        loading = false; pendingView = null; request = null; syncControls();
      }
    }
  }
  function changeFilters() {
    const next = { ...view, page:1, score:$('match-history-scope').value,
      role:$('match-history-role').value, pageSize:Number($('match-history-page-size').value) };
    if (!sizes.includes(next.pageSize) || !['scored', 'all'].includes(next.score) || !['all', 'player', 'god'].includes(next.role)) { syncControls(); return; }
    const selected = pendingView || view;
    if (next.score === selected.score && next.role === selected.role && next.pageSize === selected.pageSize) return;
    void loadRecords(next);
  }
  for (const id of ['scope', 'role', 'page-size']) $('match-history-' + id).addEventListener('change', changeFilters);
  $('match-history-prev').addEventListener('click', () => {
    if (!loading && view.page > 1) void loadRecords({ ...view, page:view.page - 1 }, { focusPage:true });
  });
  $('match-history-next').addEventListener('click', () => {
    if (!loading && view.page < view.pageCount) void loadRecords({ ...view, page:view.page + 1 }, { focusPage:true });
  });
  $('match-history-reload').addEventListener('click', () => { if (!loading) void loadRecords(); });
  globalThis.addEventListener('pagehide', () => {
    pageActive = false;
    ++readVersion; request?.abort(); request = null; pendingView = null; loading = false;
    discardAccount();
  });
  globalThis.addEventListener('pageshow', event => {
    if (event.persisted) location.reload();
  });
  async function start() {
    try {
      const viewer = await globalThis.ZooAccountReady;
      if (!pageActive) return;
      account = viewer;
      if (!account) {
        discardAccount();
        throw new Error('请先登录后查看历史对局。');
      }
      $('match-history-owner').textContent = `${account.name} · 按比赛回看每局名次、技能积分与裁判修正。`;
      await loadRecords();
    } catch (error) {
      if (!pageActive) return;
      if (!account) discardAccount();
      message(error.message || '账户暂时无法读取，请刷新重试。');
    } finally {
      if (pageActive) syncControls();
    }
  }
  void start();
})();
