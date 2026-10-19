import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../dist/js/god-bureau.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../dist/god-bureau.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../dist/css/god-bureau.css', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const tiers = [
  { id: 'god_service_apprentice', title: '见习上帝', minTournaments: 1 },
  { id: 'god_service_junior', title: '初级上帝', minTournaments: 5 },
  { id: 'god_service_senior', title: '资深上帝', minTournaments: 15 },
  { id: 'god_service_master', title: '宗师上帝', minTournaments: 30 },
];
const judge = (index = 1, extra = {}) => {
  const completedTournaments = 46 - index;
  return { name: `神明 ${String(index).padStart(2, '0')}#1234`, completedRounds: completedTournaments * 6,
    completedTournaments, primaryTournaments: completedTournaments - 1, auxiliaryTournaments: 1,
    totalParticipatedTournaments: completedTournaments + 5, totalParticipatedRounds: completedTournaments * 6 + 30,
    lastServedAt: new Date(Date.UTC(2026, 9, index)).toISOString(),
    lastPlayedAt: new Date(Date.UTC(2026, 9, index + 1)).toISOString(),
    lastParticipatedAt: new Date(Date.UTC(2026, 9, index + 1)).toISOString(), lastParticipationRole: 'player',
    divineOffice: { license: 'GOD-龘靐齉爩', status: 'ready', preferredStatus: 'ready', configuredAt: '2026-10-17T00:00:00Z', weekly: [] },
    level: tiers.findLast(tier => completedTournaments >= tier.minTournaments), ...extra };
};
const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
function directory(judges, query = new URLSearchParams()) {
  let rows = judges.filter(item => (!query.get('search') || item.name.includes(query.get('search')))
    && (!query.get('level') || item.level?.id === query.get('level')));
  rows = [...rows].sort(query.get('sort') === 'recent'
    ? (a, b) => Date.parse(b.lastServedAt) - Date.parse(a.lastServedAt)
    : (a, b) => b.completedTournaments - a.completedTournaments);
  const page = Number(query.get('page') || 1);
  return { tiers, summary: { qualifiedJudges: judges.length, totalTournaments: judges.reduce((sum, row) => sum + row.completedTournaments, 0) },
    judges: rows.slice((page - 1) * 20, page * 20),
    pagination: { page, pageSize: 20, totalItems: rows.length, totalPages: Math.ceil(rows.length / 20) } };
}
class Element {
  constructor() { this.value = ''; this.hidden = false; this.disabled = false; this.innerHTML = ''; this.textContent = ''; this.listeners = new Map(); this.attributes = new Map(); }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  focus() { this.focused = true; }
}
function harness({ judges = Array.from({ length: 45 }, (_, index) => judge(index + 1)), handler, clipboardError = false } = {}) {
  const elements = new Map(), requests = [], assigned = [], copied = [], timers = new Map(), events = new Map(); let timerId = 0;
  const get = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  get('bureau-sort').value = 'tournaments'; get('bureau-level').value = 'all';
  const context = vm.createContext({
    document: { getElementById: get }, Intl, Date, URLSearchParams, AbortController,
    addEventListener: (name, callback) => events.set(name, callback),
    location: { assign: path => assigned.push(path) },
    navigator: { clipboard: { async writeText(value) { if (clipboardError) throw new Error('Unavailable'); copied.push(value); } } },
    ZooAchievementRenderer: { godServiceIcon: () => '<svg aria-hidden="true"></svg>' },
    setTimeout(fn, ms) { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    async fetch(path, options) {
      const query = new URL(path, 'https://test.local').searchParams;
      requests.push({ path, query, options });
      const custom = handler && await handler({ path, query, options, number: requests.length });
      return custom || response(directory(judges, query));
    },
  });
  vm.runInContext(client, context, { filename: 'god-bureau.js' });
  return { get, requests, assigned, copied, timers, events,
    async click(id, target = { closest: () => null }) { await get(id).listeners.get('click')({ target }); await settle(); },
    async change(id, value) { get(id).value = value; await get(id).listeners.get('change')(); await settle(); },
    input(value) { get('bureau-search').value = value; get('bureau-search').listeners.get('input')(); },
    async debounce() { const callbacks = [...timers].filter(([, timer]) => timer.ms === 250); for (const [id, timer] of callbacks) { timers.delete(id); await timer.fn(); } await settle(); },
  };
}
const rowCount = h => (h.get('bureau-list').innerHTML.match(/<article class="bureau-referee"/g) || []).length;
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

test('45 certified gods are requested as three pages of 20, 20 and 5 with service and full participation metrics', async () => {
  const h = harness(); await settle();
  assert.equal(rowCount(h), 20);
  assert.equal(h.requests[0].query.get('page'), '1');
  assert.equal(h.requests[0].query.get('sort'), 'tournaments');
  assert.equal(h.requests[0].options.credentials, 'same-origin');
  assert.equal(h.get('bureau-pagination').hidden, false);
  assert.equal(h.get('bureau-prev').disabled, true);
  assert.equal(h.get('bureau-page-number').textContent, '第 1 / 3 页');
  assert.equal(h.get('bureau-page-range').textContent, '1–20 / 45 位');
  assert.match(h.get('bureau-list').innerHTML, /<dt>参与赛事<small>执裁 \/ 全部参与<\/small><\/dt><dd aria-label="执裁 45 场，全部参与 50 场"/);
  assert.match(h.get('bureau-list').innerHTML, /<dt>参与局数<small>执裁 \/ 全部参与<\/small><\/dt><dd aria-label="执裁 270 局，全部参与 300 局"/);
  assert.match(h.get('bureau-list').innerHTML, /<span class="bureau-god-number">45<\/span>/);
  assert.match(h.get('bureau-list').innerHTML, /<span class="bureau-participation-total">50<\/span>/);
  assert.match(h.get('bureau-list').innerHTML, /<dt>神迹余晖<small>上次执裁<\/small><\/dt>/);
  assert.match(h.get('bureau-list').innerHTML, /<dt>凡尘历练<small>上次参赛<\/small><\/dt>/);
  assert.doesNotMatch(h.get('bureau-list').innerHTML, /已结算局数|待首次执裁|<dt>上帝 \/ 辅助<\/dt>/);
  const summary = [h.get('bureau-total-judges').textContent, h.get('bureau-total-tournaments').textContent];
  await h.click('bureau-next');
  assert.equal(rowCount(h), 20);
  assert.equal(h.get('bureau-page-range').textContent, '21–40 / 45 位');
  assert.equal(h.get('bureau-page-number').focused, true);
  assert.doesNotMatch(h.get('bureau-list').innerHTML, /神明 01#1234/);
  await h.click('bureau-next');
  assert.equal(rowCount(h), 5);
  assert.equal(h.get('bureau-next').disabled, true);
  assert.equal(h.get('bureau-page-range').textContent, '41–45 / 45 位');
  await h.click('bureau-next');
  assert.equal(h.requests.length, 3, 'last-page clicks never request a fourth page');
  await h.click('bureau-prev');
  assert.equal(rowCount(h), 20);
  assert.deepEqual(h.requests.map(item => item.query.get('page')), ['1', '2', '3', '2']);
  assert.deepEqual([h.get('bureau-total-judges').textContent, h.get('bureau-total-tournaments').textContent], summary);
});

test('filter changes reset the server page and search waits 250ms for the final input', async () => {
  const h = harness(); await settle(); await h.click('bureau-next');
  await h.change('bureau-level', 'god_service_senior');
  assert.equal(h.requests.at(-1).query.get('page'), '1');
  assert.equal(h.requests.at(-1).query.get('level'), 'god_service_senior');
  assert.equal(h.get('bureau-level').value, 'god_service_senior');
  assert.equal(rowCount(h), 15);
  assert.equal(h.get('bureau-pagination').hidden, true);
  await h.change('bureau-level', 'all'); await h.click('bureau-next');
  await h.change('bureau-sort', 'recent');
  assert.equal(h.requests.at(-1).query.get('page'), '1');
  assert.equal(h.requests.at(-1).query.get('sort'), 'recent');
  assert.match(h.get('bureau-list').innerHTML, /神明 45#1234/);
  const before = h.requests.length;
  h.input('神明 0'); h.input('神明 01#1234');
  assert.equal(h.requests.length, before);
  assert.equal(h.get('bureau-directory').attributes.get('aria-busy'), 'true');
  assert.equal(rowCount(h), 0);
  assert.equal([...h.timers.values()].filter(timer => timer.ms === 250).length, 1);
  await h.debounce();
  assert.equal(h.requests.length, before + 1);
  assert.equal(h.requests.at(-1).query.get('search'), '神明 01#1234');
  assert.equal(h.requests.at(-1).query.get('page'), '1');
  assert.equal(h.requests.at(-1).query.get('sort'), 'recent');
  assert.equal(rowCount(h), 1);
  assert.equal(h.get('bureau-result-count').textContent, '共 1 位匹配神明');
  h.input('ID#1234 &?'); await h.debounce();
  assert.equal(h.requests.at(-1).query.get('search'), 'ID#1234 &?');
  assert.match(h.get('bureau-state').innerHTML, /没有找到这位神明/);
});

test('older successes, errors and authentication responses stay stale during the search debounce', async () => {
  for (const outcome of ['success', 'failure', 'unauthorized', 'network']) {
    const pending = deferred(), judges = [judge(1, { name: '最新裁判#1234' })];
    const h = harness({ judges, handler: ({ number }) => number === 1 ? pending.promise : null });
    const signal = h.requests[0].options.signal;
    h.input('最新');
    assert.equal(signal.aborted, true);
    if (outcome === 'network') pending.reject(new Error('Old failure'));
    else pending.resolve(response(directory([judge(1, { name: '过时裁判#1234' })]), outcome === 'failure' ? 503 : outcome === 'unauthorized' ? 401 : 200));
    await settle();
    assert.equal(h.get('bureau-directory').attributes.get('aria-busy'), 'true', outcome);
    assert.equal(h.get('bureau-result-count').textContent, '正在读取名录…', outcome);
    assert.match(h.get('bureau-state').innerHTML, /正在翻阅神明履历/, outcome);
    assert.equal(rowCount(h), 0, outcome);
    assert.deepEqual(h.assigned, [], outcome);
    await h.debounce();
    assert.match(h.get('bureau-list').innerHTML, /最新裁判#1234/, outcome);
    assert.doesNotMatch(h.get('bureau-list').innerHTML, /过时裁判/, outcome);
    assert.equal(h.get('bureau-directory').attributes.get('aria-busy'), 'false', outcome);
  }
});

test('a response still decoding JSON cannot overwrite a newer failure or its retry', async () => {
  const pending = deferred(); let fail = true;
  const h = harness({ handler: ({ number }) => number === 1 ? { ok: true, status: 200, json: () => pending.promise } : fail ? response(null, 503) : null });
  await settle();
  await h.change('bureau-sort', 'recent');
  assert.equal(h.get('bureau-result-count').textContent, '读取失败');
  pending.resolve(directory([judge(1, { name: '过时裁判#1234' })])); await settle();
  assert.equal(h.get('bureau-result-count').textContent, '读取失败');
  assert.equal(rowCount(h), 0);
  assert.equal(h.get('bureau-directory').attributes.get('aria-busy'), 'false');
  fail = false;
  await h.click('bureau-state', { closest: selector => selector === '[data-retry]' ? {} : null });
  assert.equal(h.requests.at(-1).query.get('sort'), 'recent');
  assert.equal(rowCount(h), 20);
  assert.equal(h.get('bureau-state').hidden, true);
});

test('paging stays disabled while loading and a filter cancels that page request', async () => {
  const pending = deferred();
  const h = harness({ handler: ({ query }) => query.get('page') === '2' ? pending.promise : null });
  await settle(); await h.click('bureau-next');
  assert.equal(h.get('bureau-prev').disabled, true);
  assert.equal(h.get('bureau-next').disabled, true);
  await h.click('bureau-next');
  assert.equal(h.requests.length, 2);
  const signal = h.requests[1].options.signal;
  await h.change('bureau-level', 'god_service_apprentice');
  assert.equal(signal.aborted, true);
  assert.equal(rowCount(h), 4);
  pending.reject(new Error('Old page unavailable')); await settle();
  assert.equal(h.get('bureau-result-count').textContent, '共 4 位匹配神明');
  assert.equal(h.get('bureau-state').hidden, true);
  assert.equal(h.get('bureau-directory').attributes.get('aria-busy'), 'false');
});

test('names, tier text and profile destinations remain escaped while copy preserves the exact ID', async () => {
  const name = '<img src=x onerror="bad">#1234';
  const maliciousTier = { id: 'tier" onclick="bad', title: '<script>bad</script>' };
  const data = directory([judge(1, { name, level: maliciousTier })]); data.tiers = [maliciousTier];
  const h = harness({ handler: () => response(data) }); await settle();
  const markup = h.get('bureau-list').innerHTML;
  assert.match(markup, /&lt;img src=x onerror=&quot;bad&quot;&gt;#1234/);
  assert.ok(markup.includes(`href="/p/${encodeURIComponent(name)}"`));
  assert.doesNotMatch(markup, /<img|<script>| onclick="bad/);
  assert.match(h.get('bureau-level').innerHTML, /&lt;script&gt;bad&lt;\/script&gt;/);
  assert.doesNotMatch(h.get('bureau-level').innerHTML, /<script>| onclick="bad/);
  const button = { dataset: { copyName: name } };
  await h.click('bureau-list', { closest: selector => selector === '[data-copy-name]' ? button : null });
  assert.deepEqual(h.copied, [name]);
  assert.equal(h.get('bureau-copy-status').textContent, `已复制 ${name}`);
  assert.equal(h.get('bureau-copy-status').hidden, false);
  const failed = harness({ clipboardError: true }); await settle();
  await failed.click('bureau-list', { closest: () => button });
  assert.equal(failed.get('bureau-copy-status').textContent, '暂时无法复制，请选中战网 ID 手动复制。');
});

test('an empty directory and an expired session have clear states without pagination', async () => {
  const empty = harness({ judges: [] }); await settle();
  assert.equal(empty.get('bureau-pagination').hidden, true);
  assert.match(empty.get('bureau-state').innerHTML, /第一位持证神明/);
  assert.equal(empty.get('bureau-result-count').textContent, '共 0 位持证神明');
  const expired = harness({ handler: () => response(null, 401) }); await settle();
  assert.deepEqual(expired.assigned, ['/auth?returnTo=%2Fgod-bureau']);
  assert.equal(rowCount(expired), 0);
});

test('the page explains all certified gods, dual metrics and fixes the orbit to the SVG center', () => {
  for (const threshold of [1, 5, 15, 30]) assert.ok(html.includes(`${threshold} 场赛事`));
  assert.match(html, /上帝与辅助执裁/);
  assert.match(html, /同一赛事计 1 场/);
  assert.match(html, /每页展示 20 位/);
  assert.match(html, /神迹见证录/);
  assert.match(html, /众生相邀，诸神赴约。/);
  assert.match(html, /神迹有数，善意无量。诸神来去随心，所赐皆被铭记。/);
  assert.match(html, /尚未留下赛场足迹的神明也在其中/);
  assert.match(html, /参与赛事<small>执裁 \/ 全部参与<\/small>/);
  assert.match(html, /参与局数<small>执裁 \/ 全部参与<\/small>/);
  assert.match(html, /神迹余晖<small>上次执裁<\/small>/);
  assert.match(html, /凡尘历练<small>上次参赛<\/small>/);
  assert.match(html, /<span>活跃时段<\/span>/);
  assert.doesNotMatch(html, /应愿应许/);
  assert.ok(html.indexOf('data-nav-icon="bureau"') < html.indexOf('data-nav-icon="discussions"'));
  assert.match(html, /data-nav-icon="bureau"[^>]*aria-current="page"/);
  assert.match(css, /\.bureau-body \.account-header nav>a\[aria-current="page"\]\{color:var\(--bureau-accent\)\}/);
  assert.doesNotMatch(html, /已结算局数|辅助裁判不计入|待首次执裁|value="rounds"/);
  assert.match(html, /viewBox="0 0 240 240"/);
  assert.match(html, /<ellipse cx="120" cy="120" rx="100" ry="33" transform="rotate\(-30 120 120\)"/);
  const orbit = css.match(/\.bureau-orbit svg\{([^}]+)\}/)[1];
  assert.match(orbit, /transform-box:view-box/);
  assert.match(orbit, /transform-origin:50% 50%/);
  assert.match(orbit, /animation:bureau-orbit-drift/);
  assert.doesNotMatch(css, /svg>ellipse\{[^}]*animation/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\.bureau-orbit svg\{animation:none\}/);
});

test('zero-service certificates remain visible with a permanent license and an empty footprint', async () => {
  const h = harness({ judges: [judge(1, { completedTournaments: 0, completedRounds: 0,
    totalParticipatedTournaments: 0, totalParticipatedRounds: 0, level: null,
    lastServedAt: null, lastPlayedAt: null, lastParticipatedAt: null, lastParticipationRole: null })] }); await settle();
  const markup = h.get('bureau-list').innerHTML;
  assert.equal(rowCount(h), 1);
  assert.match(markup, /持证神明/);
  assert.match(markup, /GOD-龘靐齉爩/);
  assert.match(markup, /执裁 0 场，全部参与 0 场/);
  assert.match(markup, /执裁 0 局，全部参与 0 局/);
  assert.equal((markup.match(/尚无足迹/g) || []).length, 2);
  assert.match(markup, /神迹余晖/);
  assert.match(markup, /凡尘历练/);
  assert.equal(h.get('bureau-result-count').textContent, '共 1 位持证神明');
});

test('office status uses the effective server state including an idle override, with keyboard accessible descriptions', async () => {
  const h = harness({ judges: ['ready', 'roaming', 'idle'].map((status, index) => judge(index + 1, {
    divineOffice: { license: `GOD-${['龘靐齉爩', '麤鱻羴猋', '驫灥飝馫'][index]}`, status, preferredStatus: 'ready', weekly: [] },
  })) }); await settle();
  const markup = h.get('bureau-list').innerHTML;
  for (const [status, title, sentences] of [
    ['ready', '神迹可期', ['这位神明愿意回应众生的邀约。', '至于神迹何时降临，还要看神明的心意。']],
    ['roaming', '星河漫游', ['神明暂时收起了神力，在星河享受自己的时光。', '众生不必催促，重逢自有其时。']],
    ['idle', '下凡摸鱼中', ['神明遨游得远了，已有些时日未曾回望此间。', '众生无需等候，待神明归来，再续未完的邀约。']],
  ]) {
    assert.ok(markup.includes(`bureau-office-${status}`));
    assert.ok(markup.includes(title));
    assert.ok(markup.includes(sentences.map(sentence => `<span class="bureau-status-sentence">${sentence}</span>`).join('')), `${status} description keeps each sentence in its own span`);
  }
  assert.equal((markup.match(/class="bureau-status-sentence"/g) || []).length, 6);
  assert.match(css, /\.bureau-status-sentence\{display:block\}/);
  assert.match(css, /\.bureau-referee-meta \.bureau-tooltip\{width:max-content\}/);
  const ids = [...markup.matchAll(/aria-describedby="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.ok(markup.includes(`id="${id}" class="bureau-tooltip" role="tooltip"`));
  assert.match(css, /\.bureau-office-idle\{[^}]*background:#ffffffa6/);
  assert.match(css, /html\[data-theme=dark\] \.bureau-office-idle\{color:#f2f3f5/);
});

const schedulePart = (markup, kind) => markup.match(new RegExp(`<dl class="bureau-schedule bureau-schedule-${kind}">([\\s\\S]*?)<\\/dl>`))?.[1] || '';
const scheduleButton = markup => markup.match(/<button class="bureau-hint bureau-schedule-label"[^>]*>([\s\S]*?)<\/button>/)?.[1] || '';
const scheduleLines = markup => [...markup.matchAll(/class="bureau-schedule-line"><b>(.*?)<\/b><span>(.*?)<\/span>/g)].map(match => [match[1], match[2]]);

test('separate schedule columns show two rows and retain every valid interval in their tooltip', async () => {
  const h = harness({ judges: [judge(1, { divineOffice: { license: 'GOD-龘靐齉爩', status: 'ready', configuredAt: '2026-10-17T00:00:00Z', weekly: [
    { day: 7, available: [{ start: '18:00', end: '20:00' }], quiet: [] },
    { day: 1, available: [{ start: '19:00', end: '22:00' }, { start: '23:00', end: '24:00' }], quiet: [{ start: '00:00', end: '09:00' }] },
    { day: 3, available: [], quiet: [{ start: '12:00', end: '14:00' }, { start: '<script>', end: '24:00' }] },
    { day: 8, available: [{ start: '10:00', end: '11:00' }], quiet: [] },
  ] } })] }); await settle();
  const markup = h.get('bureau-list').innerHTML;
  const quiet = schedulePart(markup, 'quiet'), available = schedulePart(markup, 'available');
  assert.match(quiet, /<dt>绝对勿扰<\/dt>/);
  assert.match(available, /<dt>活跃时段<\/dt>/);
  assert.match(available, /role="tooltip"><strong>活跃时段<\/strong>/);
  assert.doesNotMatch(markup, /应愿应许/);
  assert.deepEqual(scheduleLines(scheduleButton(quiet)), [['周一', '00:00–09:00'], ['周三', '12:00–14:00']]);
  assert.deepEqual(scheduleLines(scheduleButton(available)), [['周一', '19:00–22:00'], ['周一', '23:00–24:00']]);
  assert.match(scheduleButton(available), /bureau-schedule-more">\+1/);
  assert.match(scheduleButton(available), /^<span class="bureau-schedule-line"><b>周一<\/b><span>19:00–22:00<\/span><\/span><span class="bureau-schedule-line"><b>周一<\/b><span>23:00–24:00<\/span><small class="bureau-schedule-more">\+1<\/small><\/span>$/, 'the overflow badge belongs only to the second visible pill');
  assert.doesNotMatch(available.split('</button>')[1], /bureau-schedule-more|\+1/, 'the tooltip lists all ranges without an overflow badge');
  assert.match(css, /\.bureau-schedule-label>\.bureau-schedule-line\{[^}]*position:relative/);
  assert.match(css, /\.bureau-schedule-line>\.bureau-schedule-more\{[^}]*top:50%;[^}]*transform:translateY\(-50%\)/);
  assert.match(available, /role="tooltip"[\s\S]*周日<\/b><span>18:00–20:00/);
  assert.doesNotMatch(quiet + available, /北京时间|<script>|10:00–11:00/);
  assert.doesNotMatch(html, /北京时间/);
  assert.ok(markup.indexOf('bureau-referee-identity') < markup.indexOf('bureau-schedule-quiet'));
  assert.ok(markup.indexOf('bureau-schedule-available') < markup.indexOf('参与赛事'));
  assert.match(markup, /这些时段请勿打扰神明/);
  assert.doesNotMatch(markup, /<script>|10:00–11:00/);
});

test('separate date columns omit clock times and highlight only officiating dates, including legacy and missing dates', async () => {
  const h = harness({ judges: [judge(1, { lastServedAt: '2026-10-18T17:00:00Z',
      lastPlayedAt: '2026-10-16T16:05:00Z', lastParticipatedAt: '2026-10-18T17:00:00Z', lastParticipationRole: 'auxiliary' }),
    judge(2, { totalParticipatedTournaments: undefined, totalParticipatedRounds: undefined,
      lastPlayedAt: undefined, lastParticipatedAt: undefined, lastParticipationRole: undefined, divineOffice: undefined }),
    judge(3, { lastPlayedAt: undefined, lastParticipatedAt: '2026-10-18T16:05:00Z', lastParticipationRole: 'player' }),
    judge(4, { lastServedAt: null, lastPlayedAt: null, lastParticipatedAt: '2026-10-18T16:05:00Z', lastParticipationRole: 'player' })] }); await settle();
  const markup = h.get('bureau-list').innerHTML;
  const rows = [...markup.matchAll(/<article class="bureau-referee"[\s\S]*?<\/article>/g)].map(match => match[0]);
  assert.match(rows[0], /<dt>神迹余晖<small>上次执裁<\/small><\/dt><dd><time class="bureau-god-number" datetime="2026-10-18T17:00:00.000Z" title="2026-10-19" aria-label="2026-10-19">10.19<\/time>/);
  assert.match(rows[0], /<dt>凡尘历练<small>上次参赛<\/small><\/dt><dd><time datetime="2026-10-16T16:05:00.000Z" title="2026-10-17" aria-label="2026-10-17">10.17<\/time>/);
  assert.doesNotMatch(markup, /北京时间|bureau-afterglow-label|群星引路|百兽同行|<time[^>]*>[^<]*<small>/);
  assert.equal((rows[1].match(/尚无足迹/g) || []).length, 1);
  assert.match(rows[1], /<time class="bureau-god-number" datetime="2026-10-02T00:00:00.000Z"/);
  assert.match(rows[2], /<dt>凡尘历练<small>上次参赛<\/small><\/dt><dd><time datetime="2026-10-18T16:05:00.000Z" title="2026-10-19"/);
  assert.equal((rows[3].match(/尚无足迹/g) || []).length, 2, 'explicit null dates never borrow a different activity timestamp');
  assert.match(markup, /执裁 44 场，全部参与 44 场/);
  assert.match(markup, /执裁 264 局，全部参与 264 局/);
  assert.match(markup, /编号待记载/);
  assert.match(markup, /bureau-schedule-unset">未设置/);
  assert.doesNotMatch(markup, /暂未开放|时段未设/);
});

test('available hours require an explicitly configured ready office, while existing quiet hours remain visible', async () => {
  const weekly = [{ day: 2, available: [{ start: '18:00', end: '22:00' }], quiet: [{ start: '00:00', end: '09:00' }] }];
  for (const office of [
    { status: 'roaming', configuredAt: '2026-10-17T00:00:00Z' },
    { status: 'idle', configuredAt: '2026-10-17T00:00:00Z', preferredStatus: 'ready' },
    { status: 'ready', configuredAt: null },
    { status: 'ready' },
    { configuredAt: '2026-10-17T00:00:00Z' },
  ]) {
    const h = harness({ judges: [judge(1, { divineOffice: { ...office, weekly } })] }); await settle();
    const markup = h.get('bureau-list').innerHTML;
    assert.doesNotMatch(schedulePart(markup, 'available'), /18:00–22:00/, JSON.stringify(office));
    assert.match(schedulePart(markup, 'available'), /bureau-schedule-unset">未设置/);
    assert.deepEqual(scheduleLines(scheduleButton(schedulePart(markup, 'quiet'))), [['周二', '00:00–09:00']]);
  }
});

test('all empty or unavailable schedule columns consistently show not configured', async () => {
  for (const office of [undefined,
    { status: 'roaming', configuredAt: null, weekly: [] },
    { status: 'roaming', configuredAt: '2026-10-17T00:00:00Z', weekly: [{ day: 2, available: [{ start: '18:00', end: '22:00' }], quiet: [] }] },
    { status: 'idle', configuredAt: '2026-10-17T00:00:00Z', weekly: [] },
    { status: 'ready', configuredAt: null, weekly: [] },
  ]) {
    const h = harness({ judges: [judge(1, { divineOffice: office })] }); await settle();
    const markup = h.get('bureau-list').innerHTML;
    for (const kind of ['quiet', 'available']) assert.match(schedulePart(markup, kind), /bureau-schedule-unset">未设置/);
    assert.doesNotMatch(markup, /bureau-referee-schedule|bureau-schedule-zone|时段未设|暂未开放/);
    assert.equal(rowCount(h), 1);
  }
  const ready = harness({ judges: [judge(1)] }); await settle();
  assert.equal((ready.get('bureau-list').innerHTML.match(/bureau-schedule-unset">未设置/g) || []).length, 2);
});

test('weekly intervals merge whole weeks, workdays, weekends and adjacent irregular days before truncation', async () => {
  const period = { start: '19:00', end: '22:00' };
  const weekly = Array.from({ length: 7 }, (_, index) => ({ day: index + 1,
    quiet: [{ start: '00:00', end: '09:00' }],
    available: index < 5 ? [period] : [{ start: '14:00', end: '20:00' }],
  }));
  const render = async week => {
    const h = harness({ judges: [judge(1, { divineOffice: { status: 'ready', configuredAt: '2026-10-17T00:00:00Z', weekly: week } })] });
    await settle(); return h.get('bureau-list').innerHTML;
  };
  let markup = await render(weekly);
  assert.deepEqual(scheduleLines(scheduleButton(schedulePart(markup, 'quiet'))), [['全周', '00:00–09:00']]);
  assert.deepEqual(scheduleLines(scheduleButton(schedulePart(markup, 'available'))), [['工作日', '19:00–22:00'], ['休息日', '14:00–20:00']]);
  assert.doesNotMatch(markup, /bureau-schedule-more/);
  const irregular = [7, 3, 2, 1, 5].map(day => ({ day, quiet: [period, period], available: [] }));
  markup = await render(irregular);
  const quiet = schedulePart(markup, 'quiet');
  assert.deepEqual(scheduleLines(scheduleButton(quiet)), [['周一–周三', '19:00–22:00'], ['周五', '19:00–22:00']]);
  assert.match(scheduleButton(quiet), /bureau-schedule-more">\+1/);
  assert.equal(scheduleLines(quiet).length, 5, 'two visible rows plus all three tooltip ranges, without duplicate inputs');
  const mixed = weekly.map(day => ({ ...day, quiet: [...day.quiet, ...(day.day <= 5 ? [period] : [])] }));
  markup = await render(mixed.reverse());
  assert.deepEqual(scheduleLines(scheduleButton(schedulePart(markup, 'quiet'))), [['全周', '00:00–09:00'], ['工作日', '19:00–22:00']]);
});

test('a divine office update reloads the current page and preserves its filters', async () => {
  const h = harness(); await settle();
  await h.change('bureau-sort', 'recent'); await h.click('bureau-next');
  const before = h.requests.length;
  await h.events.get('zoo:divine-office-updated')(); await settle();
  assert.equal(h.requests.length, before + 1);
  assert.equal(h.requests.at(-1).query.get('page'), '2');
  assert.equal(h.requests.at(-1).query.get('sort'), 'recent');
  assert.equal(h.get('bureau-page-number').textContent, '第 2 / 3 页');
});
