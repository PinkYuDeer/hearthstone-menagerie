(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  let page = 1, pagination = { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 };
  let toastTimer, searchTimer, controller, requestVersion = 0, loading = false;
  const count = value => Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;
  const officeStatuses = {
    ready: { title: '神迹可期', description: '这位神明愿意回应众生的邀约。至于神迹何时降临，还要看神明的心意。' },
    roaming: { title: '星河漫游', description: '神明暂时收起了神力，在星河享受自己的时光。众生不必催促，重逢自有其时。' },
    idle: { title: '下凡摸鱼中', description: '神明遨游得远了，已有些时日未曾回望此间。众生无需等候，待神明归来，再续未完的邀约。' },
  };
  const weekdays = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const dateFormatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
  const date = (value, divine = false) => {
    if (!value || !Number.isFinite(Date.parse(value))) return '<span class="bureau-no-footprint">尚无足迹</span>';
    const parts = Object.fromEntries(dateFormatter.formatToParts(new Date(value)).map(part => [part.type, part.value]));
    const fullDate = `${parts.year}-${parts.month}-${parts.day}`;
    return `<time${divine ? ' class="bureau-god-number"' : ''} datetime="${escape(new Date(value).toISOString())}" title="${fullDate}" aria-label="${fullDate}">${parts.month}.${parts.day}</time>`;
  };
  const hint = (id, label, description, className = '') => `<span class="bureau-label-group"><button class="bureau-hint ${className}" type="button" aria-describedby="${id}">${label}</button><span id="${id}" class="bureau-tooltip" role="tooltip">${description}</span></span>`;
  function officeStatus(office, id) {
    const status = Object.hasOwn(officeStatuses, office?.status) ? office.status : 'roaming';
    const { title, description } = officeStatuses[status];
    const sentences = description.match(/[^。]+。?/g) || [description];
    const content = sentences.map(sentence => `<span class="bureau-status-sentence">${escape(sentence)}</span>`).join('');
    return hint(`${id}-status`, escape(title), content, `bureau-office-status bureau-office-${status}`);
  }
  function schedule(office, kind, id) {
    const quiet = kind === 'quiet';
    const title = quiet ? '绝对勿扰' : '活跃时段';
    const open = quiet || office?.status === 'ready' && office.configuredAt;
    const periods = new Map();
    for (const day of open && Array.isArray(office?.weekly) ? office.weekly : []) {
      if (!Number.isInteger(day?.day) || day.day < 1 || day.day > 7 || !Array.isArray(day[kind])) continue;
      for (const period of day[kind]) {
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(period?.start)
          || !/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(period?.end) || period.start >= period.end) continue;
        const key = `${period.start}-${period.end}`;
        if (!periods.has(key)) periods.set(key, { start: period.start, end: period.end, days: new Set() });
        periods.get(key).days.add(day.day);
      }
    }
    const ranges = [];
    for (const period of periods.values()) {
      for (const day of [...period.days].sort((a, b) => a - b)) {
        const last = ranges.at(-1);
        if (last?.period === period && last.to === day - 1) last.to = day;
        else ranges.push({ period, from: day, to: day });
      }
    }
    ranges.sort((a, b) => a.from - b.from || a.period.start.localeCompare(b.period.start) || a.to - b.to || a.period.end.localeCompare(b.period.end));
    const dayLabel = ({ from, to }) => from === 1 && to === 7 ? '全周' : from === 1 && to === 5 ? '工作日'
      : from === 6 && to === 7 ? '休息日' : from === to ? weekdays[from] : `${weekdays[from]}–${weekdays[to]}`;
    const line = (range, more = 0) => `<span class="bureau-schedule-line"><b>${dayLabel(range)}</b><span>${range.period.start}–${range.period.end}</span>${more > 0 ? `<small class="bureau-schedule-more">+${more}</small>` : ''}</span>`;
    const extra = ranges.length - 2;
    const label = ranges.slice(0, 2).map((range, index) => line(range, index === 1 ? extra : 0)).join('');
    const description = `<strong>${title}</strong>${ranges.map(range => line(range)).join('')}<small>${quiet ? '这些时段请勿打扰神明。' : '可以试着相邀，神明仍可随心决定是否赴约。'}</small>`;
    const content = ranges.length ? hint(`${id}-${kind}`, label, description, 'bureau-schedule-label')
      : '<span class="bureau-schedule-unset">未设置</span>';
    return `<dl class="bureau-schedule bureau-schedule-${kind}"><dt>${title}</dt><dd>${content}</dd></dl>`;
  }
  const participationMetric = (title, served, total, unit) => `<dl class="bureau-metric"><dt>${title}<small>执裁 / 全部参与</small></dt><dd aria-label="执裁 ${count(served)} ${unit}，全部参与 ${count(total ?? served)} ${unit}"><span class="bureau-god-number">${count(served)}</span><i aria-hidden="true">/</i><span class="bureau-participation-total">${count(total ?? served)}</span><small>${unit}</small></dd></dl>`;
  const dateMetric = (title, meaning, value, divine = false) => `<dl class="bureau-metric bureau-metric-date"><dt>${title}<small>${meaning}</small></dt><dd>${date(value, divine)}</dd></dl>`;
  function render(data) {
    const list = data.judges;
    pagination = data.pagination;
    page = pagination.page;
    const filtered = $('bureau-search').value.trim() || $('bureau-level').value !== 'all';
    $('bureau-result-count').textContent = `共 ${pagination.totalItems} 位${filtered ? '匹配神明' : '持证神明'}`;
    $('bureau-list').innerHTML = list.map((judge, index) => {
      const seal = judge.level ? globalThis.ZooAchievementRenderer?.godServiceIcon(judge.level.id) || '' : '';
      const id = `bureau-${page}-${index}`, office = judge.divineOffice;
      const lastPlayedAt = judge.lastPlayedAt === undefined && judge.lastParticipationRole === 'player' ? judge.lastParticipatedAt : judge.lastPlayedAt;
      return `<article class="bureau-referee"${judge.level ? ` data-level="${escape(judge.level.id)}"` : ''}>
        <div class="bureau-referee-identity"><span class="bureau-seal${judge.level ? '' : ' bureau-seal-empty'}" aria-hidden="true">${seal || '✧'}</span><div class="bureau-referee-text"><a class="bureau-name" href="/p/${encodeURIComponent(judge.name)}" title="查看 ${escape(judge.name)} 的个人主页">${escape(judge.name)}</a><div class="bureau-referee-meta"><span class="bureau-level">${escape(judge.level?.title || '持证神明')}</span>${officeStatus(office, id)}</div><span class="bureau-license" aria-label="永久神明编号 ${escape(office?.license || '待记载')}">${escape(office?.license || '编号待记载')}</span></div></div>
        ${schedule(office, 'quiet', id)}
        ${schedule(office, 'available', id)}
        ${participationMetric('参与赛事', judge.completedTournaments, judge.totalParticipatedTournaments, '场')}
        ${participationMetric('参与局数', judge.completedRounds, judge.totalParticipatedRounds, '局')}
        ${dateMetric('神迹余晖', '上次执裁', judge.lastServedAt, true)}
        ${dateMetric('凡尘历练', '上次参赛', lastPlayedAt)}
        <button type="button" class="bureau-copy" data-copy-name="${escape(judge.name)}" aria-label="复制 ${escape(judge.name)} 的战网 ID"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V3H3v13h5"/></svg>复制 ID</button>
      </article>`;
    }).join('');
    $('bureau-state').hidden = list.length > 0;
    if (!list.length) $('bureau-state').innerHTML = filtered ? '<p>没有找到这位神明，试试其他战网 ID 或等级。</p>' : `<p>见证录尚待第一位持证神明入驻。</p><a class="account-button" href="/arena?demo=judge">前往裁判教程 V${globalThis.ZooAccount?.account?.tutorialVersions?.judge || globalThis.ZooTutorialVersions?.TUTORIAL_VERSIONS?.judge || 1}</a>`;
    $('bureau-pagination').hidden = pagination.totalPages <= 1;
    const first = pagination.totalItems ? (page - 1) * pagination.pageSize + 1 : 0;
    const last = Math.min(page * pagination.pageSize, pagination.totalItems);
    $('bureau-page-range').textContent = `${first}–${last} / ${pagination.totalItems} 位`;
    $('bureau-page-number').textContent = `第 ${page} / ${Math.max(1, pagination.totalPages)} 页`;
    $('bureau-prev').disabled = page <= 1;
    $('bureau-next').disabled = page >= pagination.totalPages;
  }
  function showLoading() {
    loading = true;
    $('bureau-directory').setAttribute('aria-busy', 'true');
    $('bureau-result-count').textContent = '正在读取名录…';
    $('bureau-list').innerHTML = '';
    $('bureau-state').hidden = false;
    $('bureau-state').innerHTML = '<p>正在翻阅神明履历…</p>';
    $('bureau-pagination').hidden = true;
    $('bureau-prev').disabled = true;
    $('bureau-next').disabled = true;
  }
  function invalidateRequest() {
    requestVersion++;
    controller?.abort();
    controller = null;
  }
  async function load({ focusPage = false } = {}) {
    clearTimeout(searchTimer);
    invalidateRequest();
    const version = requestVersion;
    controller = new AbortController();
    showLoading();
    const query = new URLSearchParams({ page: String(page), sort: $('bureau-sort').value });
    const search = $('bureau-search').value.trim().normalize('NFC');
    if (search) query.set('search', search);
    if ($('bureau-level').value !== 'all') query.set('level', $('bureau-level').value);
    try {
      const response = await fetch(`/api/god-bureau?${query}`, { credentials: 'same-origin', signal: controller.signal });
      if (version !== requestVersion) return;
      if (response.status === 401) { location.assign('/auth?returnTo=%2Fgod-bureau'); return; }
      if (!response.ok) throw new Error('名录暂时未能读取，请稍后重试。');
      const data = await response.json();
      if (version !== requestVersion) return;
      const level = $('bureau-level').value;
      $('bureau-total-judges').textContent = count(data.summary.qualifiedJudges);
      $('bureau-total-tournaments').textContent = count(data.summary.totalTournaments);
      $('bureau-level').innerHTML = '<option value="all">全部等级</option>' + data.tiers.map(tier => `<option value="${escape(tier.id)}">${escape(tier.title)}</option>`).join('');
      $('bureau-level').value = level;
      render(data);
      if (focusPage && !$('bureau-pagination').hidden) $('bureau-page-number').focus({ preventScroll: true });
    } catch (error) {
      if (version !== requestVersion) return;
      $('bureau-result-count').textContent = '读取失败';
      $('bureau-state').hidden = false;
      $('bureau-state').innerHTML = '<p>名录暂时未能读取，请稍后重试。</p><button class="account-button" type="button" data-retry>重新读取</button>';
    } finally {
      if (version === requestVersion) {
        loading = false;
        $('bureau-directory').setAttribute('aria-busy', 'false');
      }
    }
  }
  function resetFilters() { page = 1; load(); }
  function turnPage(offset) {
    if (loading || page + offset < 1 || page + offset > pagination.totalPages) return;
    page += offset;
    load({ focusPage: true });
  }
  $('bureau-filters').addEventListener('submit', event => event.preventDefault());
  $('bureau-search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    page = 1;
    invalidateRequest();
    showLoading();
    searchTimer = setTimeout(load, 250);
  });
  $('bureau-level').addEventListener('change', resetFilters);
  $('bureau-sort').addEventListener('change', resetFilters);
  $('bureau-prev').addEventListener('click', () => turnPage(-1));
  $('bureau-next').addEventListener('click', () => turnPage(1));
  $('bureau-state').addEventListener('click', event => { if (event.target.closest('[data-retry]')) load(); });
  $('bureau-list').addEventListener('click', async event => {
    const button = event.target.closest('[data-copy-name]');
    if (!button) return;
    let message;
    try { await navigator.clipboard.writeText(button.dataset.copyName); message = `已复制 ${button.dataset.copyName}`; }
    catch { message = '暂时无法复制，请选中战网 ID 手动复制。'; }
    clearTimeout(toastTimer); $('bureau-copy-status').textContent = message; $('bureau-copy-status').hidden = false;
    toastTimer = setTimeout(() => { $('bureau-copy-status').hidden = true; }, 3200);
  });
  globalThis.addEventListener?.('zoo:divine-office-updated', () => load());
  load();
})();
