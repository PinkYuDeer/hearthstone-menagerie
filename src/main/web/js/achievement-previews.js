(() => {
  'use strict';
  const section = document.getElementById('account-identity-achievements');
  if (!section) return;
  let active = null;
  const cardOf = target => target?.closest?.('[data-achievement-preview]');
  function position() {
    if (!active?.isConnected) { close(); return; }
    const panel = active.querySelector('.account-unlock-preview');
    panel.style.removeProperty('--achievement-preview-shift');
    delete panel.dataset.previewSide;
    const card = active.getBoundingClientRect();
    panel.style.setProperty('--achievement-preview-width', `${card.width}px`);
    panel.style.setProperty('--achievement-preview-height', `${card.height}px`);
    const box = panel.getBoundingClientRect();
    const above = card.top - box.height - 10;
    if (box.bottom > window.innerHeight - 16 && above >= 16) panel.dataset.previewSide = 'above';
    const shift = box.left < 16 ? 16 - box.left : box.right > window.innerWidth - 16 ? window.innerWidth - 16 - box.right : 0;
    panel.style.setProperty('--achievement-preview-shift', `${shift}px`);
  }
  function close() {
    if (!active) return;
    const panel = active.querySelector('.account-unlock-preview');
    if (panel) {
      panel.hidden = true; delete panel.dataset.previewActive;
      panel.querySelector('.account-unlock-preview-card')?.remove();
    }
    active = null;
    globalThis.ZooAchievementRenderer?.mount();
  }
  function show(card) {
    if (!card || card === active) return;
    close();
    const panel = card.querySelector('.account-unlock-preview'), template = panel?.querySelector('template');
    if (!panel || !template) return;
    panel.querySelector('.account-unlock-preview-visual').append(template.content.cloneNode(true));
    active = card; panel.hidden = false; panel.dataset.previewActive = 'true';
    position(); globalThis.ZooAchievementRenderer?.mount();
  }
  section.addEventListener('pointerover', event => {
    const card = cardOf(event.target);
    if (card && !card.contains(event.relatedTarget)) show(card);
  });
  section.addEventListener('pointerout', event => {
    if (active?.contains(event.target) && !active.contains(event.relatedTarget) && !active.contains(document.activeElement)) close();
  });
  section.addEventListener('focusin', event => show(cardOf(event.target)));
  section.addEventListener('focusout', event => {
    if (active && !active.contains(event.relatedTarget) && !active.matches(':hover')) close();
  });
  section.addEventListener('keydown', event => { if (event.key === 'Escape' && active) { event.preventDefault(); close(); } });
  window.addEventListener('resize', position);
  window.addEventListener('scroll', () => { if (active) position(); }, { passive:true });
  window.addEventListener('pagehide', close);
})();
