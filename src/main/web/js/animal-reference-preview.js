(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const animals = () => [...(window.ZOO_ROLES || []), ...(window.ZOO_GOD ? [window.ZOO_GOD] : [])]
    .filter(role => role.name && (Number.isSafeInteger(role.id) && role.id > 0 || role.id === 'god'));
  const roleFor = id => animals().find(role => String(role.id) === String(id));
  function render(value, ownerId, { preserveLabel = false } = {}) {
    const text = String(value ?? ''), roles = animals().sort((a, b) => b.name.length - a.name.length);
    let cursor = 0, html = '';
    while (cursor < text.length) {
      let found;
      for (const role of roles) {
        const at = text.indexOf(role.name, cursor);
        if (at >= 0 && (!found || at < found.at)) found = { role, at };
      }
      if (!found) { html += escape(text.slice(cursor)); break; }
      const { role, at } = found;
      html += escape(text.slice(cursor, at));
      if (!preserveLabel && text[at - 1] !== ' ') html += ' ';
      cursor = at + role.name.length;
      if (String(role.id) === String(ownerId)) { html += escape(role.name); continue; }
      const skill = String(role.skill || '');
      // Current database descriptions already include the canonical skill.
      // Bare names from older saved descriptions use the same presentation.
      let label = role.name;
      if (preserveLabel) {
        const suffix = text.slice(cursor).match(/^「[^」\n]+」/)?.[0] || '';
        label += suffix;
        cursor += suffix.length;
      } else {
        if (skill && text.startsWith(`「${skill}」`, cursor)) cursor += skill.length + 2;
        else if (skill && text.startsWith(skill, cursor)) cursor += skill.length;
        label += skill ? `「${skill}」` : '';
      }
      const url = role.id === 'god' ? '/manual.html#god-role' : `/animal.html?id=${role.id}`;
      html += `<strong><a class="animal-reference" data-animal-preview="${escape(role.id)}" data-animal="${escape(role.id)}" href="${url}">${escape(label)}</a></strong>`;
    }
    return html;
  }
  window.ZooAnimalReferences = { render };

  let preview, active, closeTimer, previousDescription;
  const selector = 'a[data-animal-preview]';
  const reference = target => target?.closest?.(selector);
  const hovering = () => window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
  function cancelClose() { clearTimeout(closeTimer); }
  function hide() {
    cancelClose();
    if (!preview) return;
    preview.hidden = true;
    if (active) {
      if (previousDescription === null) active.removeAttribute('aria-describedby');
      else active.setAttribute('aria-describedby', previousDescription);
    }
    active = null;
  }
  function closeSoon() { cancelClose(); closeTimer = setTimeout(hide, 100); }
  function ensurePreview() {
    if (preview) return;
    preview = document.createElement('aside');
    preview.id = 'animal-reference-preview';
    preview.className = 'animal-reference-preview';
    preview.setAttribute('role', 'tooltip');
    preview.hidden = true;
    preview.addEventListener('pointerenter', cancelClose);
    preview.addEventListener('pointerleave', () => {
      if (document.activeElement !== active) closeSoon();
    });
    document.body.append(preview);
  }
  function show(link) {
    const role = roleFor(link.dataset.animalPreview);
    if (!role || !window.ZooAnimalCards?.front) return;
    cancelClose();
    if (active === link && !preview.hidden) return;
    hide();
    ensurePreview();
    active = link;
    previousDescription = link.getAttribute('aria-describedby');
    link.setAttribute('aria-describedby', [previousDescription, preview.id].filter(Boolean).join(' '));
    preview.innerHTML = `<article class="role-card animal-platform" data-animal="${escape(role.id)}"><div class="platform-turn">${window.ZooAnimalCards.front(role, { preview: true })}</div></article>`;
    preview.hidden = false;
    const margin = 12, gap = 14;
    const viewWidth = document.documentElement?.clientWidth || window.innerWidth;
    const viewHeight = document.documentElement?.clientHeight || window.innerHeight;
    preview.style.maxWidth = `${Math.max(0, viewWidth - margin * 2)}px`;
    const rect = link.getBoundingClientRect(), bounds = preview.getBoundingClientRect();
    let left, top;
    if (rect.right + gap + bounds.width <= viewWidth - margin) {
      left = rect.right + gap; top = rect.top - 24;
    } else if (rect.left - gap - bounds.width >= margin) {
      left = rect.left - gap - bounds.width; top = rect.top - 24;
    } else {
      left = rect.left;
      top = rect.bottom + gap + bounds.height <= viewHeight - margin ? rect.bottom + gap : rect.top - bounds.height - gap;
    }
    preview.style.left = `${Math.max(margin, Math.min(left, viewWidth - bounds.width - margin))}px`;
    preview.style.top = `${Math.max(margin, Math.min(top, viewHeight - bounds.height - margin))}px`;
  }
  document.addEventListener?.('pointerover', event => {
    const link = reference(event.target);
    if (link && hovering() && event.pointerType !== 'touch' && !link.contains(event.relatedTarget)) show(link);
  });
  document.addEventListener?.('pointerout', event => {
    const link = reference(event.target);
    if (link !== active || link?.contains(event.relatedTarget)) return;
    if (preview?.contains(event.relatedTarget) || document.activeElement === active) return;
    closeSoon();
  });
  document.addEventListener?.('focusin', event => {
    const link = reference(event.target);
    if (link) show(link);
  });
  document.addEventListener?.('focusout', event => { if (reference(event.target) === active) hide(); });
  document.addEventListener?.('click', event => {
    if (reference(event.target) || !preview?.contains(event.target)) hide();
  });
  document.addEventListener?.('keydown', event => { if (event.key === 'Escape') hide(); });
  document.addEventListener?.('scroll', event => { if (!preview?.contains(event.target)) hide(); }, { capture: true, passive: true });
  window.addEventListener?.('resize', hide, { passive: true });
})();
