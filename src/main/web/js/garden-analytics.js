(() => {
  'use strict';
  const $ = id => globalThis.ZooProfilePanels?.get(id) || document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const number = value => new Intl.NumberFormat('zh-CN', {maximumFractionDigits:2}).format(Number(value) || 0);
  const percent = (value, total) => total > 0 ? number(value / total * 100) + '%' : '—';
  const date = value => Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('zh-CN', {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}).format(new Date(value)) : '—';
  const key = account => String(account?.id || account?.name || '');
  let context = {account:null,allowed:false,active:false}, owner = '', days = 7, generation = 0;
  let controller = null, loadedAt = 0, loading = false, coinEconomy = null;
  const entry = (label, value, unit = '') => `<div><dt>${escape(label)}</dt><dd>${number(value)}${unit ? `<span>${escape(unit)}</span>` : ''}</dd></div>`;
  const heading = (index, title, detail = '') => `<header class="garden-section-heading"><h3><span>${index}</span>${title}</h3>${detail ? `<small>${detail}</small>` : ''}</header>`;
  function sync() {
    $('garden-reload').disabled = !context.allowed || loading;
    $('coin-economy-reload').disabled = !context.allowed || loading;
    $('account-panel-garden-analytics').setAttribute('aria-busy', String(loading));
    $('coin-economy').setAttribute('aria-busy', String(loading));
    $('account-panel-garden-analytics').querySelectorAll('[data-garden-days]').forEach(button => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.gardenDays) === days));
    });
  }
  function trendMarkup(trend, field, label, unit, tone, summaryUnit = unit) {
    const max = Math.max(1,...trend.map(day => Number(day[field]) || 0));
    const total = trend.reduce((sum, day) => sum + (Number(day[field]) || 0), 0);
    const bars = trend.map(day => {
      const count = Math.max(0,Number(day[field]) || 0), title = `${day.day} · ${label} ${number(count)} ${unit}`;
      return `<span class="garden-day" title="${escape(title)}" role="img" aria-label="${escape(title)}"><i style="--bar-height:${count / max * 100}%"${count ? '' : ' class="is-zero"'}></i></span>`;
    }).join('');
    return `<div class="garden-trend-row" data-tone="${tone}"><div class="garden-trend-name"><span>${label}</span><strong>${number(total)}<small>${summaryUnit}</small></strong></div><div class="garden-bars${trend.length > 30 ? ' is-dense' : ''}" style="--days:${Math.max(1,trend.length)}">${bars}</div></div>`;
  }
  function distributionMarkup(items, labels, total, tone = '') {
    const max = Math.max(1,...items.map(item => Number(item.count) || 0));
    return `<ol class="garden-distribution"${tone ? ` data-tone="${tone}"` : ''}>${items.map(item => `<li><div><span>${escape(labels[item.kind ?? item.status] || item.kind || item.status)}</span><strong>${number(item.count)}<small>${percent(item.count,total)}</small></strong></div><span class="garden-track" aria-hidden="true"><i style="width:${Math.max(0,Number(item.count) || 0) / max * 100}%"></i></span></li>`).join('') || '<li class="account-muted">暂无议题记录。</li>'}</ol>`;
  }
  function animalRanking(items, title, field, direction) {
    const empty = field === 'selection' ? '暂无已确认对局。' : '暂无有效禁用记录。';
    return `<section class="garden-animal-ranking" data-tone="${field === 'selection' ? 'blue' : 'purple'}"><h4>${title}<span>${direction === 'top' ? 'MOST' : 'LEAST'}</span></h4><ol>${(items || []).map((item, index) => {
      const id = Number(item.roleId), rate = Math.max(0,Math.min(100,Number(item.rate) || 0));
      const href = Number.isSafeInteger(id) && id > 0 ? `/animal.html?id=${id}` : '#';
      return `<li><a class="garden-animal-row" href="${href}"><span class="garden-animal-index">0${index + 1}</span><span class="garden-animal-name">${escape(item.name)}<small>${number(item.count)} / ${number(item.samples)} 局</small></span><strong>${number(rate)}<small>%</small></strong><span class="garden-animal-track" aria-hidden="true"><i style="width:${rate}%"></i></span></a></li>`;
    }).join('') || `<li class="garden-animal-empty">${empty}</li>`}</ol></section>`;
  }
  function render(data) {
    const overview = data.overview || {}, tournaments = data.tournaments || {}, tw = tournaments.window || {};
    const discussions = data.discussions || {}, dw = discussions.window || {}, trend = data.trend || [];
    const engagement = data.engagement || {};
    const coverage = data.coverage || {}, inWindow = `近 ${days} 天`, animals = data.animals || {};
    const sources = {new:'新动物',change:'动物调整',achievement:'成就',mechanism:'玩法机制',website:'网站'};
    const statuses = {pending:'待采纳',accepted:'待应用',applied:'已应用',expired:'已过期',voided:'已作废'};
    const coverageNotes = coverage.notes || [];
    const metrics = [
      ['园长总数',overview.registeredAccounts,'人',`${inWindow}加入 ${number(overview.newAccounts)} 人`],
      ['近期来访',overview.activeInWindow,'人',`占全园 ${percent(overview.activeInWindow,overview.registeredAccounts)}`],
      ['赛事结算',tw.settledRounds,'局',`${number(tw.completedTournaments)} 场赛事完赛`],
      ['参与游玩',engagement.playedAccounts,'人',`占入园园长 ${number(engagement.playRate)}%`],
    ];
    $('garden-content').innerHTML = `
      <section class="garden-overview garden-surface" aria-label="全园概览"><div class="garden-overview-caption"><span>${escape(inWindow)} / OVERVIEW</span><small>截至 ${date(data.asOf)}</small></div><dl>${metrics.map(([label,value,unit,note],i) => `<div class="garden-kpi"><dt><span>0${i+1}</span>${label}</dt><dd>${number(value)}<small>${unit}</small></dd><p>${note}</p></div>`).join('')}</dl></section>
      <div class="garden-pulse-grid">
        <section class="garden-surface garden-trends">${heading('01','热闹的轨迹',`每日记录 · ${escape(inWindow)}`)}<div class="garden-trend-list">${trendMarkup(trend,'newAccounts','新园长','人','gold')}${trendMarkup(trend,'checkIns','签到人数','人','green','人次')}${trendMarkup(trend,'settledRounds','结算对局','局','blue')}</div><div class="garden-chart-axis"><time>${escape(trend[0]?.day || '—')}</time><span>北京时间 · 每列一天</span><time>${escape(trend.at(-1)?.day || '—')}</time></div><p class="garden-note">签到按每日账户去重，跨日合计为人次。</p></section>
        <section class="garden-surface garden-visits">${heading('02','有人常来')}<dl class="garden-visit-numbers">${entry('24 小时内来访',overview.active24h,'人')}${entry('近 7 天来访',overview.active7d,'人')}${entry('近 30 天来访',overview.active30d,'人')}</dl><div class="garden-visit-ratio"><span>近 7 天 / 近 30 天</span><strong>${percent(overview.active7d,overview.active30d)}</strong></div><p class="garden-note">按每位园长最后一次访问计算，以上窗口互相包含。已记录访问时间 ${number(overview.activityCoverageAccounts)} 人。</p></section>
      </div>
      <section class="garden-surface garden-engagement">${heading('03','入园之后', '累计参与 · 北京时间自然日')}<div class="garden-engagement-grid">${[
        ['played','入园园长游玩比例',engagement.playRate,engagement.playedAccounts,'至少参与一次有效结算'],
        ['multi-day-visits','二日以上来访比例',engagement.multiDayVisitRate,engagement.multiDayVisitors,'至少两个自然日留下来访记录'],
        ['multi-day-plays','二日以上游玩比例',engagement.multiDayPlayRate,engagement.multiDayPlayers,'至少两个自然日参与有效结算'],
      ].map(([filter,label,rate,count,note]) => `<a href="/garden-data?view=members&filter=${filter}" class="garden-engagement-card"><span>${label}<span aria-hidden="true">↗</span></span><strong>${number(rate)}<small>%</small></strong><span>${number(count)} / ${number(engagement.registeredAccounts)} 人</span><small>${note}</small></a>`).join('')}</div><p class="garden-note">游玩包含参赛与执裁，并计入来访；已用结算、签到、登录与议事厅记录补齐可追溯日期。</p><div class="garden-engagement-footer"><a class="garden-detail-link" href="/garden-data?view=members">查看全部园长与参与明细 <span aria-hidden="true">↗</span></a><details><summary>园长身份分布</summary><section><h4>一起建设动物园<span>身份可同时拥有</span></h4><ol class="garden-identities">${(data.identities || []).map(item => `<li><span>${escape(item.label)}</span><strong>${number(item.accounts)}<small>人</small></strong><span class="garden-track" aria-hidden="true"><i style="width:${Math.max(0,Math.min(100,Number(item.percentage)||0))}%"></i></span></li>`).join('') || '<li class="account-muted">暂无身份记录。</li>'}</ol></section></details></div></section>
      <section class="garden-surface garden-tournaments">${heading('04','一场场相遇',`累计 ${number(tournaments.completedTournaments)} 场完赛 · ${number(tournaments.settledRounds)} 局结算`)}<div class="garden-match-groups"><div><h4>比赛现场</h4><dl>${entry('平均每日房间数',tw.averageDailyRooms,'间')}${entry(inWindow+'完赛',tw.completedTournaments,'场')}${entry(inWindow+'结算',tw.settledRounds,'局')}</dl></div><div><h4>选手登场</h4><dl>${entry(inWindow+'参赛人数',tw.uniquePlayers,'人')}${entry(inWindow+'参赛人次',tw.playerSeats,'人次')}${entry('累计参赛人数',tournaments.uniquePlayers,'人')}</dl></div><div><h4>神明在场</h4><dl>${entry(inWindow+'执裁人数',tw.uniqueReferees,'人')}${entry('累计执裁人数',tournaments.uniqueReferees,'人')}${entry('累计结算对局',tournaments.settledRounds,'局')}</dl></div></div><a class="garden-archive-entry" href="/arena?view=history"><span class="garden-archive-copy"><small>THE ZOO / MATCH ARCHIVE</small><strong>全园历史对局</strong><span>查阅全服赛事、历局动物与计分明细</span></span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></a></section>
      <section class="garden-surface garden-animals">${heading('05','动物数据透视',`${escape(inWindow)} · ${number(animals.rounds)} 局已确认 · ${number(animals.banRounds)} 局有禁用记录`)}<div class="garden-animal-grid">${animalRanking(animals.selection?.top,'选择率前三','selection','top')}${animalRanking(animals.selection?.bottom,'选择率后三','selection','bottom')}${animalRanking(animals.ban?.top,'禁用率前三','ban','top')}${animalRanking(animals.ban?.bottom,'禁用率后三','ban','bottom')}</div><p class="garden-note">按已确认局数计算，选择包含随机分配；禁用只计有记录的对局，同率按动物编号排列。点击动物查看图鉴。</p><a class="garden-detail-link" href="/garden-data?view=animals&days=${days}">查看所有动物与技能分数 <span aria-hidden="true">↗</span></a></section>
      <section class="garden-surface garden-discussions">${heading('06','动物议事厅',`累计 ${number(discussions.topics)} 条议题 · ${number(discussions.comments)} 条留言`)}<dl class="garden-discussion-metrics">${entry(inWindow+'支持与反对',(dw.topicVotes || 0)+(dw.commentVotes || 0),'票')}${entry(inWindow+'参与人数',dw.participants,'人')}${entry(inWindow+'发起议题',dw.topics,'条')}${entry(inWindow+'留言回复',dw.comments,'条')}${entry(inWindow+'助推次数',dw.boosts,'次')}</dl><div class="garden-discussion-trends"><h4>议事厅每日记录</h4><div class="garden-trend-list">${trendMarkup(trend,'topics','发起议题','条','gold')}${trendMarkup(trend,'comments','留下评论','条','purple')}</div><div class="garden-chart-axis"><time>${escape(trend[0]?.day || '—')}</time><span>北京时间 · 每列一天</span><time>${escape(trend.at(-1)?.day || '—')}</time></div></div><div class="garden-community-grid"><section><h4>都在聊些什么<span>累计议题分类</span></h4>${distributionMarkup(discussions.byKind || [],sources,discussions.topics)}</section><section><h4>每个想法的去向<span>累计议题状态</span></h4>${distributionMarkup(discussions.byStatus || [],statuses,discussions.topics,'blue')}</section></div></section>
      `;
    $('garden-method-notes').innerHTML = `${coverageNotes.map(note => `<li>${escape(note)}</li>`).join('')}<li>活跃人数是最后访问时间的当前快照；历史图表展示当天产生的记录。</li><li>身份允许重叠，人数合计可能超过园长总数；本页仅展示汇总。</li>`;
    $('garden-methods').hidden = false;
    coinEconomy = data.coinEconomy || null;
    $('coin-economy').hidden = !coinEconomy;
    if (coinEconomy) globalThis.ZooCoinEconomy?.render(coinEconomy);
    else $('coin-economy-content').innerHTML = '';
    $('garden-status').textContent = `${escape(data.window?.startDay || '')} — ${escape(data.window?.endDay || '')} · 更新于 ${date(data.asOf)} · 北京时间`;
  }
  async function load({force = false} = {}) {
    if (!context.allowed || !context.active || (!force && loadedAt && Date.now()-loadedAt < 30000)) return;
    controller?.abort();
    controller = new AbortController();
    const read = ++generation, expectedOwner = owner, signal = controller.signal;
    const current = () => !signal.aborted && read === generation && owner === expectedOwner && context.allowed && context.active;
    loading = true; sync();
    $('garden-status').textContent = '正在读取全园数据…';
    try {
      const query = new URLSearchParams({days:String(days),expectedAccountId:context.account.id});
      const response = await fetch('/api/account/analytics?' + query, {credentials:'same-origin',cache:'no-store',signal});
      const data = await response.json();
      if (!current()) return;
      if (!response.ok) {
        if ([401,403,409].includes(response.status)) {
          $('garden-content').innerHTML = ''; $('coin-economy-content').innerHTML = ''; $('coin-economy').hidden = true;
          $('garden-method-notes').innerHTML = ''; $('garden-methods').hidden = true;
        }
        throw new Error(data.error || '暂时无法读取，请稍后重试。');
      }
      render(data); loadedAt = Date.now();
    } catch (error) { if (current()) $('garden-status').textContent = `${error.message} 可点击“更新数据”重试。`; }
    finally { if (current()) { loading = false; sync(); } }
  }
  $('account-panel-garden-analytics').addEventListener('click', event => {
    const button = event.target.closest?.('[data-garden-days]');
    if (!button || !context.active || !context.allowed) return;
    const next = Number(button.dataset.gardenDays);
    if (![7,30,90].includes(next) || next === days) return;
    days = next; loadedAt = 0; void load({force:true});
  });
  $('garden-reload').addEventListener('click', () => { void load({force:true}); });
  $('coin-economy-reload').addEventListener('click', () => { void load({force:true}); });
  globalThis.addEventListener?.('pagehide', event => {
    if (loading) loadedAt = 0;
    controller?.abort(); controller = null; generation++; loading = false;
    if (event.persisted) sync();
  });
  globalThis.addEventListener?.('pageshow', event => {
    if (event.persisted && context.active && context.allowed) void load();
  });
  globalThis.ZooGardenAnalytics = {
    setContext(value) {
      const nextOwner = key(value.account), changed = nextOwner !== owner || context.allowed !== value.allowed;
      if (changed || !value.active) {
        controller?.abort(); controller = null; generation++; loading = false;
      }
      if (changed) {
        owner = nextOwner; loadedAt = 0; coinEconomy = null; days = 7;
        $('garden-content').innerHTML = ''; $('coin-economy-content').innerHTML = ''; $('coin-economy').hidden = true;
        $('garden-method-notes').innerHTML = ''; $('garden-methods').hidden = true;
        $('garden-status').textContent = '打开此页时读取全园数据。';
      }
      context = value; sync();
      if (context.allowed && context.active && !loading) void load();
    },
  };
})();
