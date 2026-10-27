/* Tournament-only presentation for accounts sharing this visual identity. */
(() => {
  'use strict';
  const effect = globalThis.ZooDimensionalIdentity;
  const app = document.getElementById('app');
  if (!effect || !app) return;

  const battleTags = new Set(['四维#51547', '唛唛唛朴#5320', '天道啊啊啊#5541', '闪亮培根#5713']);
  effect.applySettings(document.body, { palette:'violet', period:8, intensity:100 });
  const matches = node => battleTags.has(node?.textContent?.trim().normalize('NFC'));
  function decorateName(link) {
    if (!matches(link) || link.querySelector('.dimensional-name')) return false;
    link.innerHTML = effect.nameMarkup(link.textContent.trim().normalize('NFC'));
    return true;
  }
  function decorateContainer(container, context, link) {
    if (!link || !matches(link)) return;
    if (!container.classList.contains('dimensional-identity')) {
      container.classList.add('dimensional-identity');
      container.insertAdjacentHTML('afterbegin', effect.ornamentMarkup(context));
    }
    decorateName(link);
    effect.updateOrbitCount(container, context);
  }
  function decorate() {
    for (const seat of app.querySelectorAll('.seat-card.occupied')) {
      decorateContainer(seat, 'seat', seat.querySelector('.player-name .profile-name-link'));
    }
    for (const entry of app.querySelectorAll('.leaderboard > li')) {
      decorateContainer(entry, 'leaderboard', entry.querySelector(':scope > div > strong > .profile-name-link'));
    }
    for (const person of app.querySelectorAll('.history-person')) {
      const link = person.querySelector('strong > .profile-name-link');
      if (!matches(link)) continue;
      decorateName(link);
      effect.decorateHistoryRow(person.closest('tr'));
      effect.updateOrbitCount(person.closest('tr'), 'table');
    }
    for (const champion of app.querySelectorAll('.champion-panel')) {
      const links = [...champion.querySelectorAll('.champion-name .profile-name-link')];
      const targets = links.filter(matches);
      if (!targets.length) continue;
      if (!champion.classList.contains('dimensional-identity')) {
        champion.classList.add('dimensional-identity');
        champion.insertAdjacentHTML('afterbegin', effect.ornamentMarkup('champion'));
      }
      targets.forEach(decorateName);
      effect.updateOrbitCount(champion, 'champion');
    }
  }

  const observer = new MutationObserver(decorate);
  observer.observe(app, { childList:true, subtree:true });
  document.addEventListener('visibilitychange', () => {
    document.body.dataset.dimensionBackgrounded = String(document.hidden);
  });
  window.addEventListener('resize', () => {
    for (const row of app.querySelectorAll('.dimensional-history-row')) {
      effect.decorateHistoryRow(row);
      effect.updateOrbitCount(row, 'table');
    }
    for (const seat of app.querySelectorAll('.seat-card.dimensional-identity')) effect.updateOrbitCount(seat, 'seat');
    for (const entry of app.querySelectorAll('.leaderboard li.dimensional-identity')) effect.updateOrbitCount(entry, 'leaderboard');
    for (const champion of app.querySelectorAll('.champion-panel.dimensional-identity')) effect.updateOrbitCount(champion, 'champion');
  });
  effect.installSponsorTooltip(app);
  decorate();
})();
