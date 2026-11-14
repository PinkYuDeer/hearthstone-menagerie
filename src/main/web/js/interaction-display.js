(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g,
    char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const titles = { targeting: '目标', immunity: '免疫', reflection: '反弹', armor: '护甲', copy: '复制', symbiosis: '共生' };
  const reference = (text, ownerId) => window.ZooAnimalReferences.render(text, ownerId);
  const texts = role => role.interactionDisplay?.texts ?? role.interactions ?? [];
  function tags(role) {
    const policies = role.interactionDisplay?.policies ?? [];
    if (!policies.length) return '';
    return `<nav class="interaction-policy-tags" aria-label="交互策略">${policies.map(row =>
      `<a class="interaction-policy-tag" data-interaction-policy="${escape(row.policy)}" data-mechanism-link
        href="#${escape(row.mechanismId)}" aria-controls="${escape(row.mechanismId)}"
        title="查看${escape(titles[row.policy])}机制：${escape(row.label)}">${escape(row.label)}</a>`).join('')}</nav>`;
  }
  function mechanisms() {
    const rows = window.ZOO_INTERACTION_MECHANISMS ?? [];
    if (!rows.length) return '';
    return `<details class="interaction-mechanisms" id="interaction-mechanisms">
      <summary>通用交互机制<span>点标签查看 · 只在此解释一次</span></summary>
      <div class="interaction-mechanism-grid">${rows.map(row =>
        `<article class="interaction-mechanism" id="${escape(row.id)}" tabindex="-1">
          <h3>${escape(titles[row.policy])} · ${escape(row.label)}</h3>
          <p>${reference(row.text)}</p></article>`).join('')}</div></details>`;
  }
  function reveal(hash) {
    if (!/^#interaction-mechanism-[a-z]+-[a-zA-Z]+$/.test(hash ?? '')) return false;
    const target = document.getElementById(hash.slice(1));
    if (!target) return false;
    for (let parent = target.parentElement; parent; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    target.scrollIntoView({ block: 'center', behavior: 'instant' });
    target.focus({ preventScroll: true });
    return true;
  }
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[data-mechanism-link]');
    if (!link || event.defaultPrevented || event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const hash = link.getAttribute('href');
    if (!reveal(hash)) return;
    event.preventDefault();
    if (location.hash !== hash) history.pushState(null, '', hash);
  });
  const revealHash = () => {
    if (!document.documentElement.classList.contains('homepage-loading')) reveal(location.hash);
  };
  window.addEventListener?.('hashchange', revealHash);
  window.addEventListener?.('homepage:ready', revealHash);
  window.ZooInteractionDisplay = { texts, tags, mechanisms, reveal };
})();
