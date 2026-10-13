/* Tournament-only presentation for the account that owns this visual identity. */
(() => {
  'use strict';
  const effect = globalThis.ZooDimensionalIdentity;
  const app = document.getElementById('app');
  if (!effect || !app) return;

  const battleTag = '四维#51547';
  effect.applySettings(document.body, { palette:'violet', period:8, intensity:100 });
  const matches = node => node?.textContent?.trim().normalize('NFC') === battleTag;
  function decorateName(link) {
    if (!matches(link) || link.querySelector('.dimensional-name')) return false;
    link.innerHTML = effect.nameMarkup(battleTag);
    return true;
  }
  function decorateContainer(container, context, link) {
    if (!link || !matches(link)) return;
    if (!container.classList.contains('dimensional-identity')) {
      container.classList.add('dimensional-identity');
      container.insertAdjacentHTML('afterbegin', effect.ornamentMarkup(context));
    }
    decorateName(link);
  }
  function decorate() {
    for (const seat of app.querySelectorAll('.seat-card.occupied')) {
      decorateContainer(seat, 'seat', seat.querySelector('.player-name .profile-name-link'));
    }
    for (const entry of app.querySelectorAll('.leaderboard > li')) {
      decorateContainer(entry, 'leaderboard', entry.querySelector(':scope > div > strong > .profile-name-link'));
    }
    for (const person of app.querySelectorAll('.history-person')) {
      decorateContainer(person, 'table', person.querySelector('strong > .profile-name-link'));
    }
    for (const champion of app.querySelectorAll('.champion-panel')) {
      const links = [...champion.querySelectorAll('.champion-name .profile-name-link')];
      const target = links.find(matches);
      if (!target) continue;
      if (!champion.classList.contains('dimensional-identity')) {
        champion.classList.add('dimensional-identity');
        champion.insertAdjacentHTML('afterbegin', effect.ornamentMarkup('champion'));
      }
      decorateName(target);
    }
  }

  const observer = new MutationObserver(decorate);
  observer.observe(app, { childList:true, subtree:true });
  document.addEventListener('visibilitychange', () => {
    document.body.dataset.dimensionBackgrounded = String(document.hidden);
  });
  decorate();
})();
