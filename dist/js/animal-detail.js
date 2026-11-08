(() => {
  'use strict';
  const main = document.getElementById('animal-content');
  if (!main) return;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const safeUrl = value => {
    if (value === null || value === undefined || !String(value).trim()) return '';
    try {
      const url = new URL(String(value), location.origin);
      return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
    } catch { return ''; }
  };
  const link = (label, url) => {
    const safe = safeUrl(url);
    return safe ? `<a href="${escape(safe)}"${new URL(safe).origin !== location.origin ? ' target="_blank" rel="noopener noreferrer"' : ''}>${escape(versionText(label))}</a>` : escape(versionText(label));
  };
  // Public provenance comes only from recorded discussion topics.
  const discussionSources = sources => {
    const records = new Map();
    for (const source of sources) {
      const safe = safeUrl(source?.url);
      if (!safe) continue;
      const url = new URL(safe);
      if (url.origin !== location.origin && url.origin !== 'https://web.pinkyudeer.asia') continue;
      const topic = url.searchParams.get('topic');
      if (url.pathname !== '/discussions' || !topic?.trim()) continue;
      if (!records.has(topic)) records.set(topic, { label: source.label || '查看议事厅记录', url: '/discussions?topic=' + encodeURIComponent(topic) });
    }
    return [...records.values()];
  };
  // Detail heroes crop wide; keep faces visible independently of sky tiles.
  const detailPhotoFocus = { 3: '50% 65%', 27: '50% 10%', 28: '50% 50%' };
  const roles = window.ZOO_ROLES || [];
  function interactionText(value, ownerId) {
    return window.ZooAnimalReferences.render(value, ownerId);
  }
  let histories = window.ZOO_ANIMAL_HISTORY;
  let historyRequest;
  const params = new URLSearchParams(location.search);
  const currentVersion = String(window.ZOO_VERSION || '1107');
  const versionLabel = window.ZooRulesVersions.format;
  const versionText = window.ZooRulesVersions.formatText;
  const dateLabel = value => {
    if (!value) return '日期待确认';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? String(value) : new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Shanghai' }).format(date);
  };
  function showError(title, message) {
    main.innerHTML = `<section class="detail-error"><h1>${escape(title)}</h1><p>${escape(message)}</p><p class="detail-supplement"><a href="/catalog#animals">返回动物图鉴</a></p></section>`;
    main.setAttribute('aria-busy', 'false');
  }
  function diffHtml(before, after) {
    const parts = window.ZOO_ANIMAL_DIFF ? window.ZOO_ANIMAL_DIFF(before, after) : [{ kind: 'equal', text: String(after ?? '') }];
    return parts.map(part => part.kind === 'delete' ? `<del aria-label="删除：${escape(part.text)}">${escape(part.text)}</del>` : part.kind === 'insert' ? `<ins aria-label="新增：${escape(part.text)}">${escape(part.text)}</ins>` : escape(part.text)).join('');
  }
  function timelineHtml(events, animalId) {
    if (!histories) return '<p class="detail-status">历史资料加载失败。<button type="button" id="history-retry">重新载入</button></p>';
    if (!events.length) return '<p class="detail-status">暂无历史修订记录。</p>';
    // Keep source archives intact; omit unchanged September snapshots from the timeline.
    const initial = events.find(event => event.pdfArchive === 'initial');
    const visibleEvents = events.filter(event => event.pdfArchive !== '0930' || !initial ||
      ['skill', 'rules'].some(field => {
        const value = record => record.diffs?.find(diff => diff.field === field)?.after || '';
        return value(event) !== value(initial);
      }));
    const ordered = visibleEvents.map((event, index) => ({ event, index })).sort((a, b) => {
      const version = value => /^\d+$/.test(String(value)) ? Number(value) : -1;
      const versionDifference = version(b.event.version) - version(a.event.version);
      if (versionDifference) return versionDifference;
      const timestamp = value => Number.isFinite(Date.parse(value)) ? Date.parse(value) : -1;
      const dateDifference = timestamp(b.event.date) - timestamp(a.event.date);
      if (dateDifference) return dateDifference;
      return b.index - a.index;
    }).map(item => item.event);
    const origin = ordered[ordered.length - 1];
    const groups = new Map();
    for (const event of ordered) {
      if (event === origin) continue;
      const version = String(event.version || '早期记录');
      if (!groups.has(version)) groups.set(version, []);
      groups.get(version).push(event);
    }
    // The introduction has its own version marker, even on a revision's day.
    const eras = [...groups];
    if (origin) eras.push([String(origin.version || '早期记录'), [origin]]);
    const eventHtml = event => {
      const primaryBefore = String(event.before ?? ''), primaryAfter = String(event.after ?? '');
      const extra = (event.diffs || []).filter(item => String(item.before ?? '') !== String(item.after ?? '') && (String(item.before ?? '') !== primaryBefore || String(item.after ?? '') !== primaryAfter));
      const sources = discussionSources(event.sources || []);
      const person = event.revisionAuthor || { name: '待确认', status: 'pending', label: '修订作者' };
      const credit = window.ZooAnimalCredits?.render(person, animalId, 'revision', {
        revisionId: event.revisionId,
        revisionVersion: String(event.version || '早期记录'),
        revisionSummary: event.summary || '规则记录',
      }) || escape(person.name || '待确认');
      const fieldLabel = item => item.field === 'effect' || item.label === '一句话口号' ? '核心介绍' : versionText(item.label || '规则');
      const date = event.date && !Number.isNaN(new Date(event.date).valueOf()) ? `<time datetime="${escape(new Date(event.date).toISOString())}">${escape(dateLabel(event.date))}</time>` : '';
      const isOrigin = event === origin;
      const summary = versionText(event.summary || '规则记录');
      const introduction = isOrigin && summary.startsWith(versionLabel(event.version))
        ? summary.slice(versionLabel(event.version).length).replace(/^\s*(?:版本|版)?\s*[：:·-]?\s*/, '')
        : summary;
      const title = isOrigin && !introduction.includes('新增') ? introduction + '新增' : introduction;
      return `<li class="detail-event${isOrigin ? ' detail-event-origin' : ''}"><div class="detail-event-meta"><span>${isOrigin ? '新增 · 动物起点' : event.kind === 'editorial' ? '资料修订' : '规则修订'}</span>${date}${['inferred', 'pending', 'uncertain'].includes(event.certainty) ? '<span class="detail-badge">待核实</span>' : ''}</div><h3>${escape(title)}</h3><p class="detail-event-credit"><span>${escape(person.label || '修订作者')}</span>${credit}</p>${primaryAfter || primaryBefore ? `<div class="detail-diff">${primaryBefore ? diffHtml(primaryBefore, primaryAfter) : escape(primaryAfter)}</div>` : ''}${extra.length || sources.length ? `<details class="detail-revision-details"><summary>改动明细与记录<span aria-hidden="true">＋</span></summary>${extra.map(item => `<div class="detail-revision-field"><h4>${escape(fieldLabel(item))}</h4><div class="detail-diff">${item.before ? diffHtml(item.before, item.after) : escape(item.after)}</div></div>`).join('')}${sources.length ? `<div class="detail-sources"><span>相关记录</span>${sources.map(source => link(source.label || '规则记录', source.url)).join('')}</div>` : ''}${event.dateKind ? `<p class="detail-note">以上日期为${escape(event.dateKind)}。</p>` : ''}</details>` : ''}</li>`;
    };
    return `<div class="detail-history-intro"><p>每一次调整，都留有来处。</p><p class="detail-diff-key"><del>移除</del><ins>新增</ins><span>由新到旧</span></p></div><ol class="detail-timeline">${eras.map(([version, revisions], index) => `<li class="detail-era${index === 0 ? ' is-latest' : ''}${revisions.includes(origin) ? ' is-origin' : ''}"><div class="detail-era-meta"><span class="detail-era-label">${revisions.includes(origin) ? '首次加入' : index === 0 ? '最近记录' : '历史版本'}</span><strong>${escape(versionLabel(version))}</strong>${revisions.some(event => event.certainty === 'confirmed') && /^\d+$/.test(version) ? `<button type="button" class="detail-version-link" data-history-version="${escape(version)}" aria-label="查看 ${escape(versionLabel(version))} 版本对局">查看对局 <span aria-hidden="true">↗</span></button>` : ''}</div><ol class="detail-era-events">${revisions.map(eventHtml).join('')}</ol></li>`).join('')}</ol>`;
  }
  const sectionHeading = (number, english, title, id) => `<header class="detail-section-heading"><p class="detail-section-index"><span>${number}</span>${english}</p><h2 id="${id}">${title}</h2></header>`;
  function skillHtml(role) {
    const reference = text => window.ZooAnimalReferences.render(text, role.id, { preserveLabel:true });
    return `<div class="detail-skill-heading"><h3 class="detail-skill-name">${escape(role.skill)}</h3><div class="detail-timing"><span>发动时机</span><strong>${escape(role.when)}</strong></div></div><div class="detail-description"><p class="detail-description-label">核心介绍</p><p class="detail-core">${reference(role.brief || role.effect)}</p><div id="animal-skill-full" class="detail-skill-full"><p class="detail-rules">${reference(role.rules)}</p>${role.note ? `<aside class="detail-execution"><span>执行提示</span><p>${reference(role.note)}</p></aside>` : ''}</div></div>`;
  }
  function interactionsHtml(role) {
    return (role.interactions || []).length ? `<ol class="detail-interactions">${role.interactions.map((text, index) => `<li><span class="detail-interaction-index" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span><p>${interactionText(text, role.id)}</p></li>`).join('')}</ol>` : '<p class="detail-empty-copy">这只动物暂时没有额外的交互规则。</p>';
  }
  function provenanceHtml(data) {
    const discussionRecords = discussionSources([
      { url: data.author?.sourceUrl }, { url: data.optimizer?.sourceUrl },
      ...(data.history || []).flatMap(event => event.sources || []),
    ]);
    return discussionRecords.length ? '<div class="detail-sources"><span>议事厅记录</span>' + discussionRecords.map(record => link(record.label, record.url)).join('') + '</div>' : '';
  }
  // Historical catalog payloads predate animalKey. Keep the reference's legacy
  // wire mapping scoped to the versions recorded in tournament/animal-identity.js.
  const referenceKeysByVersion = Object.fromEntries(
    ['宗师初版手册', '0930', '1007', '1011', '1012', '1013', '1107'].map(version => [version, { 12:'skunk' }]),
  );
  function renderRole(role) {
    const animalKey = role.animalKey || referenceKeysByVersion[currentVersion]?.[role.id];
    const reflection = animalKey === 'skunk' ? document.getElementById('skunk-reflection-reference')?.innerHTML || '' : '';
    const data = histories?.[role.id] || {};
    const author = data.author || {};
    const optimizer = data.optimizer || {};
    const showOptimizer = !optimizer.sameAsAuthor && optimizer.status === 'confirmed' && optimizer.name && optimizer.name !== '待确认'
      && optimizer.name.trim().normalize('NFC') !== String(author.name || '').trim().normalize('NFC');
    const creditHtml = (person, label) => {
      const field = label === '原创作者' ? 'author' : 'optimizer';
      const name = window.ZooAnimalCredits?.render(person, role.id, field) || (person.name && person.status === 'confirmed' ? link(person.name, `/p/${encodeURIComponent(person.name)}`) : escape(person.name || '待确认'));
      return `<div class="detail-author"><strong>${label}：${name}</strong>${!person.name || person.status === 'pending' ? '<span class="detail-badge">待补充</span>' : ''}</div>`;
    };
    const provenance = provenanceHtml(data);
    const photo = (window.ZOO_PHOTOS || []).find(item => Number(item.id) === role.id);
    document.title = `${role.name} · 动物详情 · 萌友小酒馆`;
    main.innerHTML = `<div class="detail-breadcrumb"><a href="/catalog#animals">动物图鉴</a><span aria-hidden="true">/</span><span>${escape(role.name)}</span></div>
      <section class="detail-hero" aria-labelledby="animal-name">${photo ? `<figure class="detail-photo"><img src="${escape(safeUrl(photo.src))}" alt="${escape(role.name)}的真实摄影" style="object-position:${escape(/^[\d.%\s]+$/.test(detailPhotoFocus[role.id] || photo.position || '') ? detailPhotoFocus[role.id] || photo.position : '50% 50%')}" width="600" height="450"><figcaption>摄影：${escape(photo.author)} · ${link(photo.license || '授权信息', photo.licenseUrl || photo.source)} · ${link('原图来源', photo.source)}</figcaption></figure>` : '<p class="detail-status">动物摄影资料暂不可用。</p>'}<div class="detail-identity"><p class="detail-kicker">THE ZOO / ${escape(versionLabel(currentVersion))}</p><h1 id="animal-name">${escape(role.name)}<small>${escape(role.title)}</small></h1><p class="detail-effect">${escape(role.effect)}</p>${creditHtml(author, '原创作者')}${showOptimizer ? creditHtml(optimizer, '最终优化者') : ''}<div id="animal-provenance"${provenance ? '' : ' hidden'}>${provenance}</div></div></section>
      <nav class="detail-index${reflection ? ' has-reflection' : ''}" aria-label="图鉴详情目录"><a href="#mechanics"><span>01</span>技能机制<span aria-hidden="true">↘</span></a><a href="#interactions"><span>02</span>动物交互<span aria-hidden="true">↘</span></a>${reflection ? '<a href="#reflection-rules"><span>03</span>反弹规则<span aria-hidden="true">↘</span></a>' : ''}<a href="#performance"><span>${reflection ? '04' : '03'}</span>对局表现<span aria-hidden="true">↘</span></a><a href="#history"><span>${reflection ? '05' : '04'}</span>版本沿革<span aria-hidden="true">↘</span></a></nav>
      <section id="mechanics" class="detail-section" aria-labelledby="skill-title">${sectionHeading('01', 'ABILITY', '技能机制', 'skill-title')}<div class="detail-section-content"><div id="animal-mechanics" aria-busy="true">${skillHtml(role)}</div><div id="animal-role-status" role="status"></div></div></section>
      <section id="interactions" class="detail-section" aria-labelledby="interactions-title">${sectionHeading('02', 'INTERACTIONS', '动物交互', 'interactions-title')}<div id="animal-interactions-current" class="detail-section-content" aria-busy="true">${interactionsHtml(role)}</div></section>
      ${reflection}
      <section id="performance" class="detail-section" aria-labelledby="stats-title">${sectionHeading(reflection ? '04' : '03', 'PERFORMANCE', '对局表现', 'stats-title')}<div class="detail-section-content"><div class="detail-stat-heading"><p>用真实对局，认识一种打法。</p><label for="animal-stat-version">规则版本<select id="animal-stat-version" disabled><option value="${escape(currentVersion)}">${escape(versionLabel(currentVersion))}</option></select></label></div><div id="animal-stats" aria-live="polite" aria-busy="true"><p class="detail-status">正在读取对局数据……</p></div><details class="detail-methodology"><summary>统计口径<span aria-hidden="true">＋</span></summary><ul><li>仅统计本版本已确认的真实对局，教程不计入。选用统计原生动物，复制与借用不另计出场。</li><li>出场率按出场局数 ÷ 本版总局数计算；禁用率按禁用局数 ÷ 有禁用记录的局数计算。同局分别去重。</li><li>名次和总分按有效结算记录分别统计。技能影响只计算该动物产生的积分变化，排除名次基础分与裁判调整；非积分效果不折算。</li><li>自己按技能记录完整的出场样本取均值；对手按实际受影响人次取均值，同场同人去重。记录不足时显示「—」。</li></ul></details></div></section>
      <section id="history" class="detail-section" aria-labelledby="history-title">${sectionHeading(reflection ? '05' : '04', 'EVOLUTION', '版本沿革', 'history-title')}<div id="animal-history-content" class="detail-section-content" aria-busy="${!Array.isArray(data.history)}">${Array.isArray(data.history) ? timelineHtml(data.history, role.id) : '<p class="detail-status">正在读取历史资料……</p>'}</div></section>`;
    main.setAttribute('aria-busy', 'false');
    if (reflection) {
      // Keep the table's emphasis and wording while colouring its animal mentions.
      document.querySelectorAll('#reflection-rules p, #reflection-rules td, #reflection-rules th strong').forEach(container => {
        const walker = document.createTreeWalker(container, 4), nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        for (const node of nodes) {
          const fragment = document.createElement('template');
          fragment.innerHTML = window.ZooAnimalReferences.render(node.textContent, role.id, { preserveLabel:true });
          node.replaceWith(fragment.content);
        }
      });
      const revealReflection = () => {
        if (location.hash === '#reflection-rules') document.getElementById('reflection-rules').scrollIntoView({ behavior:'instant', block:'start' });
      };
      window.addEventListener('hashchange', revealReflection);
      revealReflection();
    }
    if (!Array.isArray(data.history)) historyRequest = loadHistory(role);
    loadRole(role.id);
    loadStats(role.id);
  }
  async function loadHistory(role, retry = false) {
    const container = document.getElementById('animal-history-content');
    container.setAttribute('aria-busy', 'true');
    container.innerHTML = '<p class="detail-status">正在读取历史资料……</p>';
    try {
      histories = await window.ZooAnimalHistory.load();
      const data = histories[role.id];
      if (!Array.isArray(data?.history)) throw new Error('缺少动物历史资料');
      container.innerHTML = timelineHtml(data.history, role.id);
      const provenance = document.getElementById('animal-provenance');
      provenance.innerHTML = provenanceHtml(data);
      provenance.hidden = !provenance.innerHTML;
      if (retry) loadStats(role.id);
    } catch {
      container.innerHTML = '<p class="detail-status">历史资料加载失败。<button type="button" id="history-retry">重新载入</button></p>';
      document.getElementById('history-retry')?.addEventListener('click', () => { historyRequest = loadHistory(role, true); });
    } finally { container.setAttribute('aria-busy', 'false'); }
  }
  let roleRequest = 0;
  async function loadRole(roleId) {
    const request = ++roleRequest;
    const mechanics = document.getElementById('animal-mechanics');
    const interactions = document.getElementById('animal-interactions-current');
    const status = document.getElementById('animal-role-status');
    mechanics.setAttribute('aria-busy', 'true');
    interactions.setAttribute('aria-busy', 'true');
    status.innerHTML = '';
    try {
      const response = await fetch(`/api/animals/${roleId}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('资料暂不可用');
      const { animal } = await response.json();
      if (!animal || Number(animal.id) !== roleId || !['skill', 'rules', 'when'].every(key => typeof animal[key] === 'string') || !Array.isArray(animal.interactions) || animal.interactions.some(text => typeof text !== 'string')) throw new Error('资料不完整');
      if (request !== roleRequest) return;
      mechanics.innerHTML = skillHtml(animal);
      interactions.innerHTML = interactionsHtml(animal);
    } catch {
      if (request !== roleRequest) return;
      status.innerHTML = '<p class="detail-status">最新资料暂时无法读取，当前显示已保存的内容。<button id="animal-role-retry" type="button">重新读取</button></p>';
      document.getElementById('animal-role-retry')?.addEventListener('click', () => loadRole(roleId));
    } finally {
      if (request === roleRequest) {
        mechanics.setAttribute('aria-busy', 'false');
        interactions.setAttribute('aria-busy', 'false');
      }
    }
  }
  let statRequest = 0, statMotion;
  const count = value => Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : 0;
  const numeric = value => value !== null && value !== undefined && Number.isFinite(Number(value));
  const number = value => Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  const statNumber = (value, format = 'number') => {
    const text = format === 'positive' ? `+${number(Math.abs(value))}` : format === 'negative' ? `−${number(Math.abs(value))}`
      : format === 'signed' ? `${value > 0 ? '+' : value < 0 ? '−' : ''}${number(Math.abs(value))}` : number(value);
    return `<span data-stat-value="${Number(value)}" data-stat-format="${format}">${text}</span>`;
  };
  const statCount = value => statNumber(count(value), 'integer');
  const signed = value => numeric(value) ? statNumber(Number(value), 'signed') : '—';
  const percent = value => numeric(value) ? `${statNumber(Number(value))}<span class="detail-unit">%</span>` : '—';
  const average = (value, samples) => count(samples) && numeric(value) ? statNumber(Number(value)) : '—';
  const width = value => numeric(value) ? Math.max(0, Math.min(100, Number(value))) : 0;
  function statsHtml(row) {
    const placementSamples = count(row.placementSamples);
    const scoreSamples = count(row.scoreSamples);
    const opponentSamples = count(row.opponentSamples);
    const distribution = Array.from({ length: 8 }, (_, index) => count(row.placementDistribution?.[index]));
    const maximum = Math.max(1, ...distribution);
    const metric = (label, value, caption) => `<div class="detail-stat"><dt>${label}</dt><dd>${value}</dd><dd class="detail-stat-caption">${caption}</dd></div>`;
    const delta = (value, samples) => count(samples) ? signed(value) : '—';
    const breakdown = (positive, negative, samples, includeReach = false) => `<dl class="detail-impact-breakdown"><div><dt>平均加分</dt><dd>${count(samples) && numeric(positive) ? statNumber(Math.abs(Number(positive)), 'positive') : '—'}</dd></div><div><dt>平均扣分</dt><dd>${count(samples) && numeric(negative) ? statNumber(-Math.abs(Number(negative)), 'negative') : '—'}</dd></div>${includeReach ? `<div><dt>场均影响</dt><dd>${average(row.averageOpponentCount, scoreSamples)} <span class="detail-unit">人</span></dd></div>` : ''}</dl>`;
    const tone = value => numeric(value) && Number(value) > 0 ? ' is-positive' : numeric(value) && Number(value) < 0 ? ' is-negative' : '';
    const selfDelta = Object.hasOwn(row, 'averageSelfDelta') ? row.averageSelfDelta : row.averageScore;
    const heat = (label, rate, occurrences, caption) => `<div class="detail-heat-row"><dt>${label}</dt><dd class="detail-heat-value">${percent(rate)}</dd><dd class="detail-heat-count"><strong>${statCount(occurrences)}</strong> ${caption}</dd><dd class="detail-heat-track" aria-hidden="true"><span data-stat-width="${width(rate)}" style="width:${width(rate)}%"></span></dd></div>`;
    return `<p class="detail-stat-sampleline">${count(row.rounds) ? `本版 <strong>${statCount(row.rounds)}</strong> 局已确认对局<span aria-hidden="true"> / </span><strong>${statCount(row.selections)}</strong> 次出场` : '本版尚无已确认对局，结算后将更新表现。'}</p>
      <dl class="detail-stats">${metric('平均名次', average(row.averagePlacement, placementSamples), placementSamples ? `${statCount(placementSamples)} 场有效名次` : '等待名次记录')}${metric('前四率', placementSamples ? percent(row.topFourRate) : '—', `${statCount(row.topFour)} 次进入前四`)}${metric('夺冠率', placementSamples ? percent(row.winRate) : '—', `${statCount(row.wins)} 次夺冠`)}${metric('场均总分', average(row.averageFinalScore, row.totalScoreSamples), count(row.totalScoreSamples) ? `${statCount(row.totalScoreSamples)} 场有效结算` : '等待积分结算')}</dl>
      <div class="detail-performance-grid"><figure class="detail-placement"><figcaption><h3>名次分布</h3><span>${placementSamples ? '最终名次 · 第 1–8 名' : '尚无名次样本'}</span></figcaption><ol class="detail-placement-bars">${distribution.map((value, index) => `<li aria-label="第 ${index + 1} 名：${placementSamples ? `${value} 次` : '暂无数据'}"><span class="detail-bar-count">${placementSamples ? statCount(value) : '—'}</span><div class="detail-bar-track" aria-hidden="true"><span class="detail-bar${index < 4 ? ' is-top-four' : ''}" data-stat-height="${value / maximum * 100}" style="height:${value / maximum * 100}%"></span></div><span class="detail-bar-rank">${index + 1}<small>名</small></span></li>`).join('')}</ol></figure><div class="detail-heat"><h3>选禁热度</h3><dl>${heat('出场率', row.selectionRate, row.selectedRounds ?? row.selections, '局出场')}${heat('禁用率', row.banRate, row.bans, '局被禁用')}</dl></div></div>
      <div class="detail-impact"><div class="detail-impact-heading"><h3>技能影响</h3><p>${scoreSamples ? `基于 ${statCount(scoreSamples)} 场完整技能记录` : '等待完整技能记录'}${count(row.unknownScoreSamples) ? ` · ${statCount(row.unknownScoreSamples)} 场待补全` : ''}</p></div><div class="detail-impact-grid"><article><div class="detail-impact-label"><h4>对自己</h4><span>场均净收益</span></div><p class="detail-impact-value${scoreSamples ? tone(selfDelta) : ''}">${delta(selfDelta, scoreSamples)}<span class="detail-unit">分</span></p>${breakdown(row.averageSelfPositive, row.averageSelfNegative, scoreSamples)}</article><article><div class="detail-impact-label"><h4>对其他玩家</h4><span>受影响者人均变化</span></div><p class="detail-impact-value${opponentSamples ? tone(row.averageOpponentDelta) : ''}">${delta(row.averageOpponentDelta, opponentSamples)}<span class="detail-unit">分</span></p>${breakdown(row.averageOpponentPositive, row.averageOpponentNegative, opponentSamples, true)}</article></div></div>`;
  }
  async function loadStats(roleId) {
    const container = document.getElementById('animal-stats');
    const selector = document.getElementById('animal-stat-version');
    statMotion ||= window.ZooAnimalStatsMotion.create(container);
    statMotion.cancel();
    const request = ++statRequest;
    container.setAttribute('aria-busy', 'true');
    container.innerHTML = '<p class="detail-status">正在读取真实对局统计……</p>';
    selector.disabled = true;
    try {
      const response = await fetch(`/api/animals/${roleId}/stats`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('无法读取统计');
      const data = await response.json();
      if (!Array.isArray(data.versions)) throw new Error('统计数据不完整');
      await historyRequest;
      if (request !== statRequest) return;
      const versions = new Map(data.versions.filter(item => /^\d+$/.test(String(item.version))).map(item => [String(item.version), item]));
      const historicalVersions = (histories?.[roleId]?.history || []).filter(event => event.certainty === 'confirmed' && /^\d+$/.test(String(event.version || ''))).map(event => String(event.version));
      for (const version of [currentVersion, ...historicalVersions]) {
        if (!versions.has(version)) versions.set(version, { version });
      }
      const versionNames = [...versions.keys()].sort((a, b) => Number(b) - Number(a));
      selector.innerHTML = versionNames.map(version => `<option value="${escape(version)}">${escape(versionLabel(version))}</option>`).join('');
      selector.value = currentVersion;
      let displayedVersion;
      const render = (animate = true) => {
        const row = versions.get(selector.value);
        statMotion.render(statsHtml(row || {}), { animate: animate && displayedVersion !== selector.value });
        displayedVersion = selector.value;
      };
      selector.onchange = () => render();
      selector.disabled = false;
      render(false);
      document.querySelectorAll('[data-history-version]').forEach(button => {
        button.disabled = false;
        button.onclick = () => {
          selector.value = button.dataset.historyVersion;
          render();
          document.getElementById('performance')?.scrollIntoView({ block: 'start' });
          selector.focus({ preventScroll: true });
        };
      });
    } catch {
      if (request !== statRequest) return;
      container.innerHTML = '<p class="detail-status">对局统计暂时无法读取。<button id="animal-stat-retry" type="button">重试</button></p>';
      document.getElementById('animal-stat-retry').addEventListener('click', () => loadStats(roleId));
      document.querySelectorAll('[data-history-version]').forEach(button => { button.disabled = true; });
    } finally {
      if (request === statRequest) container.setAttribute('aria-busy', 'false');
    }
  }
  if (params.get('pending') === '1') { location.replace('/catalog#animals'); return; }
  if (!roles.length) { showError('动物资料加载失败', '请重新载入页面，或返回主页查看当前图鉴。'); return; }
  const rawId = params.get('id');
  const role = /^\d+$/.test(rawId || '') ? roles.find(item => item.id === Number(rawId)) : null;
  if (!role) { showError('未找到这只动物', '动物编号无效，请从首页图鉴选择动物。'); return; }
  renderRole(role);
})();
