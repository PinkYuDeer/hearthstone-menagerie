(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  if (!$('garden-data-results')) return;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
  const number = value => finite(value) ? new Intl.NumberFormat('zh-CN', {maximumFractionDigits:2}).format(Number(value)) : '—';
  const date = value => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('zh-CN', {year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}).format(new Date(value)) : '—';
  const rate = value => finite(value) ? number(value) + '%' : '—';
  const filters = ['all','played','multi-day-visits','multi-day-plays'];
  const identities = {developer:'网站开发者',management:'小酒馆管理',zoo_chair:'动物园议长',sponsor:'赞助者',beta:'初创园长',ordinary:'内测园长'};
  const memberSorts = ['lastSeenAt','lastPlayedAt','joinedAt','playedRounds','playedTournaments','played7dRounds','visitDays','playDays','discussion','checkIns'];
  let view, days, filter, identity, memberSort, direction, page, query, owner = '', controller = null, generation = 0, loading = false, animals = [], totalPages = 0;
  function readLocation() {
    const params = new URLSearchParams(location.search);
    view = params.get('view') === 'members' ? 'members' : 'animals';
    days = [7,30,90].includes(Number(params.get('days'))) ? Number(params.get('days')) : 7;
    filter = filters.includes(params.get('filter')) ? params.get('filter') : 'all';
    identity = Object.hasOwn(identities,params.get('identity')) ? params.get('identity') : 'all';
    memberSort = memberSorts.includes(params.get('sort')) ? params.get('sort') : 'lastSeenAt';
    direction = params.get('direction') === 'asc' ? 'asc' : 'desc';
    page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
    query = (params.get('q') || '').trim().slice(0,100);
  }
  function updateLocation() {
    const params = new URLSearchParams({view,days:String(days)});
    if (view === 'members') {
      params.set('filter',filter); params.set('identity',identity); params.set('sort',memberSort); params.set('direction',direction);
      if (page > 1) params.set('page',String(page));
      if (query) params.set('q',query);
    }
    history.replaceState(null,'', '/garden-data?' + params);
  }
  function sync() {
    $('account-main').setAttribute('aria-busy',String(loading));
    $('garden-data-animals-controls').hidden = view !== 'animals';
    $('garden-data-members-controls').hidden = view !== 'members';
    $('garden-data-filter').value = filter;
    $('garden-data-identity').value = identity;
    $('garden-data-member-sort').value = memberSort;
    $('garden-data-direction').value = direction;
    $('garden-data-query').value = query;
    $('garden-data-periods').querySelectorAll('[data-days]').forEach(button => button.setAttribute('aria-pressed',String(Number(button.dataset.days) === days)));
    $('garden-data-animals-link').href = '/garden-data?view=animals&days=' + days;
    $('garden-data-members-link').href = '/garden-data?view=members&filter=all&days=' + days;
    for (const item of ['animals','members']) {
      const link = $('garden-data-' + item + '-link');
      if (view === item) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current');
    }
    const memberView = view === 'members';
    $('garden-data-title').textContent = memberView ? '园长参与明细' : '每只动物，都有故事。';
    $('garden-data-description').textContent = memberView ? '从初次加入到跨日重逢，看见园长们的参与。' : '完整选择、禁用与技能计分，放在同一张表里。';
    $('garden-data-results-title').textContent = memberView ? '园长名册' : '全动物数据';
    document.title = (memberView ? '园长参与明细' : '动物数据详情') + ' · 全园大数据';
    $('garden-data-prev').disabled = loading || page <= 1;
    $('garden-data-next').disabled = loading || page >= totalPages;
    $('garden-data-login').href = '/auth?returnTo=' + encodeURIComponent(location.pathname + location.search);
  }
  function clear() {
    animals = []; totalPages = 0;
    $('garden-data-results').innerHTML = '';
    $('garden-data-summary').innerHTML = ''; $('garden-data-summary').hidden = true;
    $('garden-data-count').textContent = ''; $('garden-data-notes').textContent = '';
    $('garden-data-pagination').hidden = true;
  }
  function cancel() { controller?.abort(); controller = null; generation++; loading = false; }
  function status(message, error = false) {
    $('garden-data-status').textContent = message;
    $('garden-data-status').setAttribute('data-error',String(error));
    $('garden-data-retry').hidden = !error;
  }
  function score(value) {
    const sign = !finite(value) ? 'unknown' : Number(value) > 0 ? 'positive' : Number(value) < 0 ? 'negative' : 'zero';
    return `<span class="garden-data-score" data-sign="${sign}">${finite(value) && Number(value) > 0 ? '+' : ''}${number(value)}</span>`;
  }
  const average = (item, prefix) => `<strong>${score(item['average' + prefix + 'Delta'])}</strong><small>加分 ${score(item['average' + prefix + 'Positive'])} / 扣分 ${score(item['average' + prefix + 'Negative'])}</small>`;
  const table = (head, rows, label) => `<div class="garden-data-table-wrap" tabindex="0" role="region" aria-label="${label}，可横向滚动"><table class="garden-data-table"><thead><tr>${head.map(text => `<th scope="col">${text}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
  function renderAnimals() {
    const sort = $('garden-data-sort').value;
    const field = ['selectionRate','banRate','averageSelfDelta'].includes(sort) ? sort : 'selectionRate';
    const sorted = [...animals].sort((a,b) => {
      const av = finite(a[field]) ? Number(a[field]) : -Infinity, bv = finite(b[field]) ? Number(b[field]) : -Infinity;
      return (bv - av || 0) || Number(a.roleId) - Number(b.roleId);
    });
    $('garden-data-count').textContent = `${number(sorted.length)} 只动物 · 近 ${days} 天`;
    $('garden-data-results').innerHTML = sorted.length ? table(['#','动物','选择率','禁用率','自身技能 · 局均净分','影响他人 · 人均净分','技能样本'],sorted.map((item,index) => {
      const id = Number(item.roleId), name = escape(item.name), validId = Number.isSafeInteger(id) && id > 0;
      return `<tr><td class="garden-data-rank">${String(index + 1).padStart(2,'0')}</td><td>${validId ? `<a href="/animal.html?id=${id}">${name} ↗</a>` : name}<small>NO. ${validId ? id : '—'}</small></td><td><strong>${rate(item.selectionRate)}</strong><small>${number(item.selections)} 次 / ${number(item.selectionSamples)} 局</small></td><td><strong>${rate(item.banRate)}</strong><small>${number(item.bans)} 次 / ${number(item.banSamples)} 局</small></td><td>${average(item,'Self')}</td><td>${average(item,'Opponent')}<small>局均影响 ${number(item.averageOpponentCount)} 人</small></td><td><strong>${number(item.scoreSamples)} <small>个已知样本</small></strong><small>${number(item.unknownScoreSamples)} 个未知样本</small></td></tr>`;
    }).join(''),'动物数据表') : '<p class="garden-data-empty">这个周期还没有动物数据。</p>';
  }
  function renderMembers(data) {
    const summary = data.summary || {}, pagination = data.pagination || {}, members = data.members || [];
    totalPages = Math.max(0,Number(pagination.totalPages) || 0);
    page = Math.max(1,Number(pagination.page) || page);
    $('garden-data-summary').innerHTML = [
      ['注册园长',summary.registeredAccounts,null], ['有过游玩',summary.playedAccounts,summary.playRate],
      ['跨日来访',summary.multiDayVisitors,summary.multiDayVisitRate], ['跨日游玩',summary.multiDayPlayers,summary.multiDayPlayRate],
    ].map(([label,value,percent]) => `<div><span>${label}</span><strong>${number(value)}</strong><small>${percent === null ? '累计注册账户' : `占注册园长 ${rate(percent)}`}</small></div>`).join('');
    $('garden-data-summary').hidden = false;
    $('garden-data-count').textContent = `共 ${number(pagination.total)} 位 · 每页 20 位`;
    $('garden-data-results').innerHTML = members.length ? table(['战网 ID','加入时间','上次上线','上次游玩','游玩记录','跨日参与','议事厅参与'],members.map(member => {
      const discussion = member.discussion || {};
      const activity = [['议题',discussion.topics],['评论',discussion.comments],['议题投票',discussion.topicVotes],['评论投票',discussion.commentVotes],['助推',discussion.boosts],['签到',discussion.checkIns]];
      return `<tr><td><a href="/p/${escape(encodeURIComponent(member.name || ''))}">${escape(member.name)} ↗</a><small>${(member.identities || []).filter(id => Object.hasOwn(identities,id)).map(id => escape(identities[id])).join(' · ')}</small></td><td><small>${date(member.joinedAt)}</small></td><td><small>${date(member.lastSeenAt)}</small></td><td><small>${date(member.lastPlayedAt)}</small></td><td><strong>${number(member.playedRounds)} 局</strong><small>近 7 天 ${number(member.played7dRounds)} 局 · ${number(member.playedTournaments)} 场赛事</small></td><td><small>来访 ${number(member.visitDays)} 天</small><small>游玩 ${number(member.playDays)} 天</small>${member.pageFootprints?.length ? `<details class="garden-data-footprints"><summary>分页面足迹</summary>${member.pageFootprints.map(item => `<div><span>${escape(item.label)} · ${number(item.days)} 天</span><small>${date(item.lastSeenAt)}</small></div>`).join('')}</details>` : ''}</td><td><div class="garden-data-discussion">${activity.map(([label,value]) => `<span>${label}<b>${number(value)}</b></span>`).join('')}</div></td></tr>`;
    }).join(''),'园长参与表') : '<p class="garden-data-empty">没有符合条件的园长，试试调整范围或搜索词。</p>';
    $('garden-data-pagination').hidden = !totalPages;
    $('garden-data-page').textContent = `${page} / ${Math.max(1,totalPages)} 页`;
    const notes = Array.isArray(data.coverage?.notes) ? data.coverage.notes : [];
    $('garden-data-notes').textContent = ['跨日来访与游玩指至少两个不同日期；游玩统计按已确认对局计算。',...notes,'议事厅互动次数为议题、评论、投票与助推的合计，签到可单独排序。','时间均为北京时间；— 表示暂无记录。'].join('\n');
  }
  async function load() {
    if (!owner) return;
    cancel(); clear(); controller = new AbortController();
    const signal = controller.signal, currentGeneration = generation, expectedOwner = owner;
    const current = () => !signal.aborted && generation === currentGeneration && expectedOwner === owner;
    loading = true; status('正在读取' + (view === 'animals' ? '动物数据' : '园长名册') + '…'); sync();
    const params = new URLSearchParams({expectedAccountId:expectedOwner});
    if (view === 'animals') params.set('days',String(days));
    else { params.set('page',String(page)); params.set('pageSize','20'); params.set('filter',filter); params.set('identity',identity); params.set('sort',memberSort); params.set('direction',direction); if (query) params.set('q',query); }
    try {
      const response = await fetch('/api/account/analytics/' + view + '?' + params, {credentials:'same-origin',cache:'no-store',signal});
      const data = await response.json();
      if (!current()) return;
      if (!response.ok) {
        if ([401,403,409].includes(response.status)) { owner = ''; clear(); $('garden-data-authorized').hidden = true; }
        throw new Error(data.error || '数据暂时无法读取，请重试。');
      }
      if (view === 'animals') {
        animals = data.animals || []; renderAnimals();
        $('garden-data-notes').textContent = '选择率按已确认局数计算，包含随机分配；禁用率只计有禁用记录的对局。自身技能净分为已知计分样本的局均值；影响他人净分按实际受影响人次计算，影响人数为局均值。未知计分不按 0 计算。';
      } else renderMembers(data);
      status((view === 'animals' ? `${data.window?.startDay || '—'} — ${data.window?.endDay || '—'} · ` : '') + `更新于 ${date(data.asOf)} · 北京时间`);
    } catch (error) {
      if (!signal.aborted && generation === currentGeneration) status(error.message || '数据暂时无法读取，请重试。',true);
    } finally { if (!signal.aborted && generation === currentGeneration) { loading = false; sync(); } }
  }
  async function authenticate(useNavigation = false) {
    cancel(); clear(); owner = ''; $('garden-data-authorized').hidden = true; $('garden-data-login').hidden = true;
    controller = new AbortController(); const signal = controller.signal, currentGeneration = generation;
    loading = true; status('正在核验数据访问权限…'); sync();
    try {
      let data;
      if (useNavigation && globalThis.ZooAccountReady) {
        data = { enabled: true, account: await globalThis.ZooAccountReady };
      } else {
        const response = await fetch('/api/auth/me?achievementView=summary', {credentials:'same-origin',cache:'no-store',signal});
        data = await response.json();
        if (!response.ok) throw new Error(data.error || '暂时无法核验账户，请重试。');
      }
      if (signal.aborted || generation !== currentGeneration) return;
      const account = data.enabled !== false && data.authenticated !== false ? data.account : null;
      if (!account?.id || account.canViewGardenAnalytics !== true) {
        status(account ? '当前账户没有查看全园数据的权限。' : '登录有数据访问权限的账户后查看全园数据。');
        $('garden-data-login').hidden = !!account;
        $('garden-data-retry').hidden = false;
        loading = false; sync(); return;
      }
      owner = String(account.id); $('garden-data-authorized').hidden = false;
      await load();
    } catch (error) {
      if (!signal.aborted && generation === currentGeneration) { loading = false; status(error.message || '暂时无法核验账户，请重试。',true); sync(); }
    }
  }
  $('garden-data-sort').addEventListener('change',() => { if (owner) renderAnimals(); });
  $('garden-data-periods').addEventListener('click',event => {
    const button = event.target.closest?.('[data-days]'), next = Number(button?.dataset.days);
    if (!owner || ![7,30,90].includes(next) || next === days) return;
    days = next; updateLocation(); void load();
  });
  $('garden-data-filter').addEventListener('change',event => {
    if (!owner) return;
    filter = filters.includes(event.target.value) ? event.target.value : 'all'; page = 1; updateLocation(); void load();
  });
  for (const id of ['garden-data-identity','garden-data-member-sort','garden-data-direction']) {
    $(id).addEventListener('change',() => {
      if (!owner) return;
      identity = Object.hasOwn(identities,$('garden-data-identity').value) ? $('garden-data-identity').value : 'all';
      memberSort = memberSorts.includes($('garden-data-member-sort').value) ? $('garden-data-member-sort').value : 'lastSeenAt';
      direction = $('garden-data-direction').value === 'asc' ? 'asc' : 'desc';
      page = 1; updateLocation(); void load();
    });
  }
  $('garden-data-members-controls').addEventListener('submit',event => {
    event.preventDefault(); if (!owner) return;
    query = $('garden-data-query').value.trim().slice(0,100); page = 1; updateLocation(); void load();
  });
  $('garden-data-prev').addEventListener('click',() => { if (owner && !loading && page > 1) { page--; updateLocation(); void load(); } });
  $('garden-data-next').addEventListener('click',() => { if (owner && !loading && page < totalPages) { page++; updateLocation(); void load(); } });
  $('garden-data-retry').addEventListener('click',() => { void authenticate(); });
  addEventListener('pagehide',() => { cancel(); clear(); owner = ''; $('garden-data-authorized').hidden = true; sync(); });
  addEventListener('pageshow',event => { if (event.persisted) void authenticate(); });
  addEventListener('focus',() => { if (!document.hidden) void authenticate(); });
  addEventListener('storage',event => { if (event.key !== 'zoo_theme') void authenticate(); });
  document.addEventListener('visibilitychange',() => {
    if (document.hidden) { cancel(); clear(); owner = ''; $('garden-data-authorized').hidden = true; sync(); }
    else void authenticate();
  });
  addEventListener('popstate',() => { readLocation(); void authenticate(); });
  readLocation(); sync(); void authenticate(true);
})();
