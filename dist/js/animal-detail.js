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
    return safe ? `<a href="${escape(safe)}"${new URL(safe).origin !== location.origin ? ' target="_blank" rel="noopener noreferrer"' : ''}>${escape(label)}</a>` : escape(label);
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
  const detailPhotoFocus = { 3: '50% 65%', 27: '50% 10%' };
  const roles = window.ZOO_ROLES || [];
  const linkedAnimals = [...roles].sort((a, b) => b.name.length - a.name.length);
  function interactionText(value, ownerId) {
    const text = String(value ?? '');
    let cursor = 0, result = '';
    while (cursor < text.length) {
      let found = null;
      for (const role of linkedAnimals) {
        const at = text.indexOf(role.name, cursor);
        if (at >= 0 && (!found || at < found.at)) found = { role, at };
      }
      if (!found) { result += escape(text.slice(cursor)); break; }
      result += escape(text.slice(cursor, found.at));
      result += found.role.id === ownerId ? escape(found.role.name) : link(found.role.name, `/animal.html?id=${found.role.id}`);
      cursor = found.at + found.role.name.length;
    }
    return result;
  }
  const histories = window.ZOO_ANIMAL_HISTORY;
  const params = new URLSearchParams(location.search);
  const currentVersion = String(window.ZOO_VERSION || '1013');
  const versionLabel = version => /^\d+$/.test(String(version)) ? `${version} 版本` : String(version);
  const dateLabel = value => {
    if (!value) return '日期待确认';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? String(value) : new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Singapore' }).format(date);
  };
  const pendingRows = () => roles.flatMap(role => {
    const data = histories?.[role.id];
    const pending = [...(data?.pending || [])];
    if (!data && !histories) pending.push({ field: '历史资料', reason: '历史资料未能加载，请重新载入后查看。' });
    if (!data?.author?.name && !pending.some(item => /作者/.test(item.field))) pending.unshift({ field: '作者', reason: '现有历史未能确认原创作者，需要原始提案或作者说明。' });
    return pending.map(item => ({ name: role.name, id: role.id, field: item.field, reason: item.reason }));
  });
  function showError(title, message) {
    main.innerHTML = `<section class="detail-error"><h1>${escape(title)}</h1><p>${escape(message)}</p><p class="detail-supplement"><a href="/catalog#animals">返回动物图鉴</a></p></section>`;
    main.setAttribute('aria-busy', 'false');
  }
  function renderPending() {
    document.title = '动物资料待确认表 · 萌友小酒馆';
    const rows = pendingRows();
    main.innerHTML = `<div class="detail-breadcrumb"><a href="/catalog#animals">动物图鉴</a><span aria-hidden="true">/</span><span>待确认资料</span></div><h1>动物资料待确认表</h1><p class="pending-intro">已按现有版本记录与议事厅意见补齐可确认的内容。下列信息缺少可靠证据，暂不推定作者或早期改动；提供原始规则、提案链接或战网 ID 后即可补全。</p>${!histories ? '<p class="detail-status">历史资料加载失败，当前列表尚不完整。<button type="button" id="history-retry">重新载入</button></p>' : ''}<div class="pending-toolbar"><p>${rows.length} 项待确认 · ${new Set(rows.map(row => row.id)).size} 只动物</p><a id="pending-download" href="/assets/animal-history-pending.csv" download="animal-history-pending-${escape(currentVersion)}.csv">下载 CSV 待确认表</a></div><div class="pending-table-wrap"><table class="pending-table"><caption>目前首页展示的全部动物</caption><thead><tr><th scope="col">动物</th><th scope="col">待确认字段</th><th scope="col">缺少的信息／依据</th></tr></thead><tbody>${rows.length ? rows.map(row => `<tr><td><a href="/animal.html?id=${row.id}">${escape(row.name)}</a></td><td>${escape(row.field)}</td><td>${escape(row.reason)}</td></tr>`).join('') : '<tr><td colspan="3">目前没有待确认资料。</td></tr>'}</tbody></table></div>`;
    document.getElementById('history-retry')?.addEventListener('click', () => location.reload());
    main.setAttribute('aria-busy', 'false');
  }
  function diffHtml(before, after) {
    const parts = window.ZOO_ANIMAL_DIFF ? window.ZOO_ANIMAL_DIFF(before, after) : [{ kind: 'equal', text: String(after ?? '') }];
    return parts.map(part => part.kind === 'delete' ? `<del aria-label="删除：${escape(part.text)}">${escape(part.text)}</del>` : part.kind === 'insert' ? `<ins aria-label="新增：${escape(part.text)}">${escape(part.text)}</ins>` : escape(part.text)).join('');
  }
  function timelineHtml(events) {
    if (!histories) return '<p class="detail-status">历史资料加载失败。<button type="button" id="history-retry">重新载入</button></p>';
    if (!events.length) return '<p class="detail-status">尚未找到可确认的历史记录。早期信息见待确认表。</p>';
    // Keep source archives intact; omit unchanged September snapshots from the timeline.
    const initial = events.find(event => event.pdfArchive === 'initial');
    const visibleEvents = events.filter(event => event.pdfArchive !== '0930' || !initial ||
      ['skill', 'tagline', 'rules', 'positioning'].some(field => {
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
    return `<p class="detail-diff-key"><span class="diff-old">红色删除旧文</span> · <span class="diff-new">绿色新增文字</span> · 共同部分保留原色</p><ol class="detail-timeline">${ordered.map(event => {
      const primaryBefore = String(event.before ?? ''), primaryAfter = String(event.after ?? '');
      const extra = (event.diffs || []).filter(item => String(item.before ?? '') !== primaryBefore || String(item.after ?? '') !== primaryAfter);
      const sources = discussionSources(event.sources || []);
      const sourceHtml = sources.length ? '<div class="detail-sources"><span>议事厅记录</span>' + sources.map(source => link(source.label, source.url)).join('') + '</div>' : '';
      const knownVersion = event.certainty === 'confirmed' && /^\d+$/.test(String(event.version || ''));
      const eventStats = knownVersion ? `<p class="detail-event-stats" data-stats-version="${escape(event.version)}">${escape(versionLabel(event.version))}对局数据正在加载……</p>` : '<p class="detail-event-stats">版本未确认，无可归属的版本对局数据。</p>';
      return `<li class="detail-event"><div class="detail-event-meta"><strong>${escape(versionLabel(event.version || '版本待确认'))}</strong><time${event.date && !Number.isNaN(new Date(event.date).valueOf()) ? ` datetime="${escape(new Date(event.date).toISOString())}"` : ''}>${escape(dateLabel(event.date))}</time>${event.dateKind ? `<span>${escape(event.dateKind)}</span>` : ''}${['inferred', 'pending', 'uncertain'].includes(event.certainty) ? '<span class="detail-badge">待核实</span>' : ''}</div><h3>${escape(event.summary || '规则记录')}</h3>${eventStats}${primaryAfter || primaryBefore ? `${event.comparisonLabel ? `<p class="detail-note">${escape(event.comparisonLabel)}</p>` : ''}<div class="detail-diff">${primaryBefore ? diffHtml(primaryBefore, primaryAfter) : escape(primaryAfter)}</div>` : ''}${extra.length ? `<details class="detail-supplement"><summary>完整改动 · ${extra.length} 项</summary>${extra.map(item => `<p class="detail-note">${escape(item.label || '规则')}</p><div class="detail-diff">${item.before ? diffHtml(item.before, item.after) : escape(item.after)}</div>`).join('')}</details>` : ''}${sourceHtml}</li>`;
    }).join('')}</ol>`;
  }
  function renderRole(role) {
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
    const discussionRecords = discussionSources([
      ...(data.history || []).flatMap(event => event.sources || []),
      { url: author.sourceUrl }, { url: optimizer.sourceUrl },
    ]);
    const provenance = discussionRecords.length ? '<div class="detail-sources"><span>议事厅记录</span>' + discussionRecords.map(record => link(record.label, record.url)).join('') + '</div>' : '';
    const photo = (window.ZOO_PHOTOS || []).find(item => Number(item.id) === role.id);
    document.title = `${role.name} · 动物详情 · 萌友小酒馆`;
    main.innerHTML = `<div class="detail-breadcrumb"><a href="/catalog#animals">动物图鉴</a><span aria-hidden="true">/</span><span>${escape(role.name)}</span></div><section class="detail-hero" aria-labelledby="animal-name">${photo ? `<figure class="detail-photo"><img src="${escape(safeUrl(photo.src))}" alt="${escape(role.name)}的真实摄影" style="object-position:${escape(/^[\d.%\s]+$/.test(detailPhotoFocus[role.id] || photo.position || '') ? detailPhotoFocus[role.id] || photo.position : '50% 50%')}" width="600" height="450"><figcaption>摄影：${escape(photo.author)} · ${link(photo.license || '授权信息', photo.licenseUrl || photo.source)} · ${link('原图来源', photo.source)}</figcaption></figure>` : '<p class="detail-status">动物摄影资料暂不可用。</p>'}<div class="detail-identity"><p class="detail-kicker">THE ZOO / ${escape(currentVersion)} 版本</p><h1 id="animal-name">${escape(role.name)}<small>${escape(role.title)}</small></h1><p class="detail-effect">${escape(role.effect)}</p>${creditHtml(author, '原创作者')}${showOptimizer ? creditHtml(optimizer, '最终优化者') : ''}${provenance}</div></section><section class="detail-section" aria-labelledby="skill-title"><h2 id="skill-title">${escape(role.skill)} · 当前机制</h2><div class="detail-panel"><p class="detail-core">${escape(role.brief || role.effect)}</p><p class="detail-timing">发动时机：${escape(role.when)}</p><details class="detail-supplement" id="animal-skill-full" open><summary>完整技能与局内登记</summary><p class="detail-rules">${escape(role.rules)}</p>${role.note ? `<p class="detail-note">${escape(role.note)}</p>` : ''}</details><details class="detail-supplement" id="animal-interactions-current" open><summary>${escape(role.name)}与其他动物的交互</summary><ul class="detail-interactions">${(role.interactions || []).map(text => `<li>${interactionText(text, role.id)}</li>`).join('')}</ul><p class="detail-note"><a href="/manual.html#animal-interaction-${role.id}">交互补充资料与规则来源 ↗</a></p></details></div></section><section class="detail-section" aria-labelledby="stats-title"><div class="detail-stat-heading"><h2 id="stats-title">版本对局数据</h2><label for="animal-stat-version">统计版本<select id="animal-stat-version" disabled><option value="${escape(currentVersion)}">${escape(versionLabel(currentVersion))}</option></select></label></div><div id="animal-stats" aria-live="polite" aria-busy="true"><p class="detail-status">正在读取真实对局统计……</p></div><p class="detail-stat-note">按已确认的真实对局统计：禁用按每轮每动物去重，选用统计原生动物。均分统计可归因于该动物技能的真实积分增减，分别列出自己与对手的净变化、加分和扣分；对手按每个样本中受到非零积分影响的人数去重，人均变化按受影响人数计算。名次基础分、裁判调整与教程不计；非积分限制和名次改变不折算。技能记录不完整的样本列为待补。旧对局缺少版本记录时单独列为“版本未知”，不根据日期推断。</p><div id="animal-stats-unknown"></div></section><section class="detail-section" aria-labelledby="history-title"><h2 id="history-title">动物历史时间线</h2>${timelineHtml(data.history || [])}<p class="detail-confirmation"><a href="/animal.html?pending=1">查看全部动物待确认资料</a>${data.pending?.length ? ` · 本动物 ${data.pending.length} 项待确认` : ''}</p></section>`;
    main.setAttribute('aria-busy', 'false');
    document.getElementById('history-retry')?.addEventListener('click', () => location.reload());
    loadStats(role.id);
  }
  let statRequest = 0;
  async function loadStats(roleId) {
    const container = document.getElementById('animal-stats');
    const selector = document.getElementById('animal-stat-version');
    const unknownContainer = document.getElementById('animal-stats-unknown');
    const request = ++statRequest;
    container.setAttribute('aria-busy', 'true');
    container.innerHTML = '<p class="detail-status">正在读取真实对局统计……</p>';
    selector.disabled = true;
    document.querySelectorAll('[data-stats-version]').forEach(element => { element.textContent = `${versionLabel(element.dataset.statsVersion)}对局数据正在加载……`; });
    try {
      const response = await fetch(`/api/animals/${roleId}/stats`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('无法读取统计');
      const data = await response.json();
      if (!Array.isArray(data.versions)) throw new Error('统计数据不完整');
      if (request !== statRequest) return;
      const versions = new Map(data.versions.map(item => [String(item.version), item]));
      const historicalVersions = (histories?.[roleId]?.history || []).filter(event => event.certainty === 'confirmed' && /^\d+$/.test(String(event.version || ''))).map(event => String(event.version));
      for (const version of [currentVersion, ...historicalVersions]) {
        if (!versions.has(version)) versions.set(version, { version, bans: 0, selections: 0, scoreSamples: 0, unknownScoreSamples: 0, opponentSamples: 0, averageSelfDelta: null, averageOpponentCount: null });
      }
      const versionNames = [...versions.keys()].sort((a, b) => Number(b) - Number(a));
      selector.innerHTML = versionNames.map(version => `<option value="${escape(version)}">${escape(versionLabel(version))}</option>`).join('');
      selector.value = currentVersion;
      const count = value => Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : 0;
      const numeric = value => value !== null && value !== undefined && Number.isFinite(Number(value));
      const number = value => Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
      const signed = value => numeric(value) ? `${Number(value) > 0 ? '+' : Number(value) < 0 ? '−' : ''}${number(Math.abs(Number(value)))}` : '—';
      const component = (value, sign) => numeric(value) ? `${sign}${number(Math.abs(Number(value)))}` : '—';
      const self = row => count(row.scoreSamples) ? signed(Object.hasOwn(row, 'averageSelfDelta') ? row.averageSelfDelta : row.averageScore) : '—';
      const selfBreakdown = row => count(row.scoreSamples) ? `平均 ${component(row.averageSelfPositive, '+')} / ${component(row.averageSelfNegative, '−')}` : '平均加分 — / 扣分 —';
      const opponents = row => count(row.scoreSamples) && numeric(row.averageOpponentCount) ? number(row.averageOpponentCount) : '—';
      const opponent = row => count(row.opponentSamples) ? signed(row.averageOpponentDelta) : '—';
      const opponentBreakdown = row => count(row.opponentSamples) ? `平均 ${component(row.averageOpponentPositive, '+')} / ${component(row.averageOpponentNegative, '−')}` : '平均加分 — / 扣分 —';
      const samples = row => `${count(row.scoreSamples)} 个可还原样本 · ${count(row.unknownScoreSamples)} 个待补技能记录`;
      const render = () => {
        const row = versions.get(selector.value);
        container.innerHTML = `<div class="detail-stats"><article class="detail-stat"><span>禁用</span><b>${count(row.bans)}</b><small>每轮去重</small></article><article class="detail-stat"><span>选用</span><b>${count(row.selections)}</b><small>原生动物</small></article><article class="detail-stat detail-stat-delta"><span>自己 · 技能平均积分变化</span><b>${self(row)}</b><small>${selfBreakdown(row)}</small></article><article class="detail-stat detail-stat-delta"><span>对手 · 平均影响 ${opponents(row)} 人</span><b>${opponent(row)}</b><small>每人积分变化 · ${opponentBreakdown(row)}</small></article></div><p class="detail-stat-samples">${samples(row)} · ${count(row.opponentSamples)} 人次对手影响</p>`;
      };
      selector.onchange = render;
      selector.disabled = false;
      render();
      document.querySelectorAll('[data-stats-version]').forEach(element => {
        const row = versions.get(element.dataset.statsVersion);
        element.textContent = row ? `${versionLabel(element.dataset.statsVersion)} · 禁用 ${count(row.bans)} 次 · 选用 ${count(row.selections)} 次 · 自己 ${self(row)} · 对手平均 ${opponents(row)} 人，每人 ${opponent(row)}（${samples(row)}）` : '版本未确认，无可归属的版本对局数据。';
      });
      const unknown = data.unversioned;
      unknownContainer.innerHTML = unknown && (count(unknown.bans) || count(unknown.selections) || count(unknown.scoreSamples) || count(unknown.unknownScoreSamples)) ? `<aside class="detail-unknown"><strong>版本未知 · 旧对局单列</strong><p>禁用 ${count(unknown.bans)} 次 · 选用 ${count(unknown.selections)} 次</p><p>自己：${self(unknown)}（${selfBreakdown(unknown)}）</p><p>对手：平均 ${opponents(unknown)} 人，每人 ${opponent(unknown)}（${opponentBreakdown(unknown)}）</p><p>${samples(unknown)} · ${count(unknown.opponentSamples)} 人次对手影响</p></aside>` : '';
    } catch {
      if (request !== statRequest) return;
      container.innerHTML = '<p class="detail-status">对局统计暂时无法读取。<button id="animal-stat-retry" type="button">重试</button></p>';
      document.getElementById('animal-stat-retry').addEventListener('click', () => loadStats(roleId));
      unknownContainer.innerHTML = '';
      document.querySelectorAll('[data-stats-version]').forEach(element => { element.textContent = '版本对局数据暂时无法读取，请在上方重试。'; });
    } finally {
      if (request === statRequest) container.setAttribute('aria-busy', 'false');
    }
  }
  if (!roles.length) { showError('动物资料加载失败', '请重新载入页面，或返回主页查看当前图鉴。'); return; }
  if (params.get('pending') === '1') { renderPending(); return; }
  const rawId = params.get('id');
  const role = /^\d+$/.test(rawId || '') ? roles.find(item => item.id === Number(rawId)) : null;
  if (!role) { showError('未找到这只动物', '动物编号无效，请从首页图鉴选择动物。'); return; }
  renderRole(role);
})();
