/* Public tournament cosmetics follow each account's saved skin selection. */
(() => {
  'use strict';
  const effect = globalThis.ZooDimensionalIdentity;
  const app = document.getElementById('app');
  if (!effect || !app) return;

  const selected = new Map(), attempted = new Map();
  const refreshPeriod = 30000;
  let loading = null, suspended = false, timer;
  effect.applySettings(document.body, { palette:'violet', period:8, intensity:100 });
  const nameOf = link => link?.textContent?.trim().normalize('NFC') || '';
  const disabled = link => link?.dataset?.skinDisabled === 'true' || link?.dataset?.accountStatus === 'deleted';
  const identityOf = link => disabled(link) ? '' : link?.dataset?.accountId ? 'id:' + link.dataset.accountId : nameOf(link) ? 'name:' + nameOf(link) : '';
  const enabled = link => !disabled(link) && selected.get(identityOf(link))?.skinId === 'starry-god';
  const simulated = () => Boolean(app.querySelector('[data-demo-mode]'));

  function regions() {
    const result = new Map();
    function add(node, context, links) {
      if (!node) return;
      const entry = result.get(node) || { node, context, links:[] };
      entry.links.push(...links.filter(Boolean));
      result.set(node, entry);
    }
    for (const seat of app.querySelectorAll('.seat-card')) {
      add(seat, 'seat', [seat.querySelector('.player-name .profile-name-link')]);
    }
    for (const entry of app.querySelectorAll('.leaderboard > li')) {
      add(entry, 'leaderboard', [entry.querySelector(':scope > div > strong > .profile-name-link')]);
    }
    for (const person of app.querySelectorAll('.history-person')) {
      add(person.closest('tr'), 'table', [person.querySelector('strong > .profile-name-link')]);
    }
    for (const row of app.querySelectorAll('.dimensional-history-row')) add(row, 'table', []);
    for (const champion of app.querySelectorAll('.champion-panel')) {
      add(champion, 'champion', [...champion.querySelectorAll('.champion-name .profile-name-link')]);
    }
    return [...result.values()];
  }

  function decorateName(link, active) {
    if (active && !link.querySelector('.dimensional-name')) {
      link.innerHTML = effect.nameMarkup(nameOf(link));
      link.dataset.skinName = 'starry-god';
    } else if (!active && link.dataset.skinName === 'starry-god') {
      link.textContent = nameOf(link);
      delete link.dataset.skinName;
    }
  }
  function clearRegion(node, context) {
    if (node.dataset.skinAppearance !== 'starry-god') return;
    const surface = context === 'table' ? node.cells?.[1] : node;
    const selector = context === 'table' ? ':scope > .dimensional-row-surface' : ':scope > .dimensional-ornament';
    for (const ornament of surface?.querySelectorAll(selector) || []) ornament.remove();
    surface?.style.removeProperty('--dimension-row-width');
    node.classList.remove('dimensional-identity', 'dimensional-history-row');
    node.style.removeProperty('--dimension-nebula-x');
    node.style.removeProperty('--dimension-nebula-y');
    delete node.dataset.skinAppearance;
    delete node.dataset.dimensionOrbitCount;
  }
  function decorate() {
    if (suspended) return;
    const entries = regions(), demo = simulated();
    // Disconnect while applying our own surfaces so mutation delivery cannot
    // turn a cosmetic update into another observer/render cycle.
    observer.disconnect();
    try {
      for (const { node, context, links } of entries) {
        const active = !demo && links.some(enabled);
        for (const link of links) decorateName(link, !demo && enabled(link));
        if (!active) { clearRegion(node, context); continue; }
        if (context === 'table') effect.decorateHistoryRow(node);
        else if (!node.classList.contains('dimensional-identity')) {
          node.classList.add('dimensional-identity');
          node.insertAdjacentHTML('afterbegin', effect.ornamentMarkup(context));
        }
        node.dataset.skinAppearance = 'starry-god';
        effect.updateOrbitCount(node, context);
      }
    } finally {
      observer.observe(app, { childList:true, subtree:true });
    }
    if (!demo) void refresh(entries, false);
  }

  async function refresh(entries, force) {
    if (loading || suspended || document.hidden || simulated()) return;
    const now = Date.now();
    const names = [...new Set(entries.flatMap(entry => entry.links.map(identityOf)).filter(Boolean))];
    const pending = names.filter(name => force || now - (attempted.get(name) ?? -Infinity) >= refreshPeriod);
    if (!pending.length) return;
    const controller = new AbortController();
    loading = controller;
    try {
      for (let index = 0; index < pending.length; index += 100) {
        const batch = pending.slice(index, index + 100);
        for (const name of batch) attempted.set(name, now);
        const query = new URLSearchParams();
        for (const identity of batch) query.append(identity.startsWith('id:') ? 'accountId' : 'name', identity.slice(identity.indexOf(':') + 1));
        const response = await fetch('/api/skins/appearances?' + query, { credentials:'same-origin', signal:controller.signal });
        if (!response.ok) throw new Error('皮肤状态暂时不可用');
        const payload = await response.json();
        if (!Array.isArray(payload?.appearances)) throw new Error('皮肤状态格式无效');
        if (suspended || controller.signal.aborted) return;
        const requested = new Set(batch);
        for (const item of payload.appearances) {
          const identity = item?.accountId && requested.has('id:' + item.accountId) ? 'id:' + item.accountId : 'name:' + item?.name;
          if (requested.has(identity) && ['default', 'starry-god'].includes(item.skinId)) {
            selected.set(identity, { skinId:item.skinId, refreshedAt:now });
          }
        }
      }
    } catch {
      // Keep the last confirmed choice on temporary network/authentication
      // failure. The next focus/foreground poll retries without guessing.
    } finally {
      if (loading === controller) loading = null;
      for (const [name, time] of attempted) {
        if (!names.includes(name) && now - time > 300000) { attempted.delete(name); selected.delete(name); }
      }
      decorate();
    }
  }
  const observer = new MutationObserver(decorate);
  observer.observe(app, { childList:true, subtree:true });
  const refreshVisible = () => { if (!document.hidden) void refresh(regions(), true); };
  document.addEventListener('visibilitychange', () => {
    document.body.dataset.dimensionBackgrounded = String(document.hidden);
    refreshVisible();
  });
  window.addEventListener('focus', refreshVisible);
  let layoutWidth = document.documentElement.clientWidth;
  window.addEventListener('resize', () => {
    const width = document.documentElement.clientWidth;
    if (width === layoutWidth) return;
    layoutWidth = width;
    decorate();
  });
  window.addEventListener('pagehide', () => {
    suspended = true;
    clearInterval(timer);
    loading?.abort();
    observer.disconnect();
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    suspended = false;
    timer = setInterval(refreshVisible, refreshPeriod);
    decorate();
    refreshVisible();
  });
  timer = setInterval(refreshVisible, refreshPeriod);
  effect.installSponsorTooltip(app, { label:'星空之神' });
  decorate();
})();
