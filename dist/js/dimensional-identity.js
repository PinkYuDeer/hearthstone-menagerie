/* Shared visual primitives. Loading this file does not decorate real accounts. */
(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const defaults = Object.freeze({ intensity:85, period:18, palette:'silver', stars:true, geometry:true, paused:false });
  const orbitalRadii = [55, 65, 78, 93, 111, 132, 157, 187];
  const orbitalAngles = [18, 145, 283, 54, 199, 318, 103, 246];
  let ornamentSequence = 0;
  let materialsLoading;
  const bounded = (value, fallback, min, max) => value === '' || value == null || !Number.isFinite(Number(value)) ? fallback : Math.min(max, Math.max(min, Number(value)));
  function settings(value = {}) {
    return {
      intensity:bounded(value.intensity, defaults.intensity, 30, 140),
      period:bounded(value.period, defaults.period, 8, 30),
      palette:['silver','champagne','violet'].includes(value.palette) ? value.palette : defaults.palette,
      stars:typeof value.stars === 'boolean' ? value.stars : defaults.stars,
      geometry:typeof value.geometry === 'boolean' ? value.geometry : defaults.geometry,
      paused:typeof value.paused === 'boolean' ? value.paused : defaults.paused,
    };
  }
  function nameMarkup(name) {
    return `<span class="dimensional-name"><span class="dimensional-name-text">${escape(name)}</span><span class="dimensional-name-orbit" aria-hidden="true"></span></span>`;
  }
  function ornamentMarkup(context = 'seat') {
    const compact = context !== 'seat' && context !== 'champion';
    const glowId = `dimension-glow-${++ornamentSequence}`;
    const orbits = orbitalRadii.map((radius, index) => {
      const factor = Math.pow(radius / orbitalRadii[0], 1.5).toFixed(3);
      return `<g class="dimensional-orbit" data-orbit-index="${index}" style="--dimension-orbit-factor:${factor};--dimension-orbit-angle:${orbitalAngles[index]}deg">
        <circle class="dimensional-orbit-track" cx="320" cy="200" r="${radius}" vector-effect="non-scaling-stroke"/>
        <g class="dimensional-orbiter-path"><circle class="dimensional-orbiter-halo" cx="${320 - radius}" cy="200" r="3"/><circle class="dimensional-orbiter-core" cx="${320 - radius}" cy="200" r="1.1"/></g>
      </g>`;
    }).join('');
    // A rebuilt room continues on the same mobile animation timeline.
    const phase = Math.round(document.timeline?.currentTime ?? 0);
    return `<span class="dimensional-ornament${compact ? ' is-compact' : ''}" style="--dimension-phase:-${phase}ms" aria-hidden="true">
      <span class="dimensional-nebula"></span><span class="dimensional-mist"></span><span class="dimensional-satin"></span><span class="dimensional-stardust"></span>
      <svg class="dimensional-space" viewBox="0 0 320 200" preserveAspectRatio="xMaxYMax slice" fill="none" focusable="false">
        <defs><radialGradient id="${glowId}" class="dimensional-glow-gradient" gradientUnits="userSpaceOnUse" cx="320" cy="200" r="225">
          <stop offset="0" stop-opacity=".85"/><stop offset=".28" stop-opacity=".55"/><stop offset=".55" stop-opacity=".23"/><stop offset=".8" stop-opacity=".06"/><stop offset="1" stop-opacity="0"/>
        </radialGradient></defs>
        <g class="dimensional-light-field">
          <circle class="dimensional-glow" cx="320" cy="200" r="225" fill="url(#${glowId})"/>
          <g class="dimensional-orbits">${orbits}</g>
          <g class="dimensional-stars"><circle cx="196.3" cy="76.3" r=".8"/><circle cx="274.7" cy="31" r=".6"/></g>
        </g>
      </svg><span class="dimensional-hem"></span>
    </span>`;
  }
  function applySettings(element, value) {
    const normalized = settings(value);
    element.style.setProperty('--dimension-intensity', normalized.intensity / 100);
    element.style.setProperty('--dimension-period', normalized.period + 's');
    element.dataset.dimensionPalette = normalized.palette;
    element.dataset.dimensionStars = String(normalized.stars);
    element.dataset.dimensionGeometry = String(normalized.geometry);
    element.dataset.dimensionPaused = String(normalized.paused);
    return normalized;
  }
  function decorateHistoryRow(row) {
    if (!row?.cells || row.cells.length < 3) return;
    const playerCell = row.cells[1];
    if (!row.classList.contains('dimensional-history-row')) {
      row.classList.add('dimensional-identity', 'dimensional-history-row');
      playerCell.insertAdjacentHTML('afterbegin', `<span class="dimensional-row-surface" aria-hidden="true">${ornamentMarkup('table')}</span>`);
    }
    const lastCell = row.cells[row.cells.length - 1];
    const width = lastCell.getBoundingClientRect().right - playerCell.getBoundingClientRect().left;
    playerCell.style.setProperty('--dimension-row-width', `${Math.max(0, width)}px`);
  }
  function updateOrbitCount(container, context) {
    if (!container?.getBoundingClientRect || !container.querySelectorAll) return;
    const width = container.getBoundingClientRect().width;
    const count = context === 'leaderboard' ? (width >= 260 ? 8 : width >= 210 ? 6 : 3)
      : context === 'table' ? (width >= 800 ? 8 : width >= 460 ? 6 : 3)
      : context === 'champion' ? (width >= 700 ? 8 : width >= 400 ? 6 : 4)
      : (width >= 340 ? 6 : width >= 240 ? 5 : 3);
    const selected = new Set(Array.from({length:count}, (_, index) => Math.round(index * 7 / (count - 1))));
    container.dataset.dimensionOrbitCount = String(count);
    for (const orbit of container.querySelectorAll('.dimensional-orbit')) {
      orbit.style.display = selected.has(Number(orbit.dataset.orbitIndex)) ? '' : 'none';
    }
  }
  function installSponsorTooltip(root, { label = '赞助者' } = {}) {
    if (!root || typeof document.createElement !== 'function') return;
    const tooltip = document.createElement('span');
    tooltip.className = 'dimensional-sponsor-tooltip';
    tooltip.setAttribute('role', 'tooltip');
    tooltip.hidden = true;
    tooltip.innerHTML = '<span class="dimensional-sponsor-material" aria-hidden="true"><span></span><span></span><canvas class="account-material-canvas" data-material="liquid-gold"></canvas></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 8 4-5h10l4 5-9 13L3 8Zm0 0h18M7 3l5 18 5-18M7 3l5 5 5-5"/></svg><strong>' + escape(label) + '</strong>';
    document.body.append(tooltip);
    const showMaterial = () => {
      if (globalThis.ZooPrestigeMaterials) {
        globalThis.ZooPrestigeMaterials.mount(document.querySelectorAll('.account-material-canvas'));
        return;
      }
      if (!materialsLoading) materialsLoading = new Promise(resolve => {
        const script = document.createElement('script');
        script.src = '/js/prestige-materials.js';
        script.addEventListener('load', () => resolve(globalThis.ZooPrestigeMaterials), { once:true });
        script.addEventListener('error', () => resolve(null), { once:true });
        document.head.append(script);
      });
      materialsLoading.then(materials => materials?.mount(document.querySelectorAll('.account-material-canvas')));
    };
    const regionSelector = '.seat-card.dimensional-identity, .leaderboard li.dimensional-identity, .dimensional-history-row, .champion-panel.dimensional-identity';
    const hide = () => { tooltip.hidden = true; };
    let activeRegion = null;
    const resetRegion = () => {
      activeRegion?.style.removeProperty('--dimension-nebula-x');
      activeRegion?.style.removeProperty('--dimension-nebula-y');
      activeRegion = null;
    };
    const leave = () => { hide(); resetRegion(); };
    const textAtPoint = (target, region, x, y) => {
      const range = document.createRange();
      for (let element = target; element && region.contains(element); element = element.parentElement) {
        for (const node of element.childNodes) {
          if (node.nodeType !== 3 || !node.textContent.trim()) continue;
          range.selectNodeContents(node);
          for (const rect of range.getClientRects()) {
            if (x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - 2 && y <= rect.bottom + 2) return true;
          }
        }
      }
      return false;
    };
    root.addEventListener('pointermove', event => {
      if (event.pointerType === 'touch') return leave();
      const target = event.target;
      const region = target.closest?.(regionSelector);
      if (!region || !root.contains(region)) return leave();
      if (activeRegion !== region) resetRegion();
      activeRegion = region;
      const surface = region.querySelector('.dimensional-row-surface') || region;
      const rect = surface.getBoundingClientRect();
      const nx = Math.max(-1, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, (event.clientY - rect.top) / Math.max(1, rect.height) * 2 - 1));
      region.style.setProperty('--dimension-nebula-x', `${(nx * -4).toFixed(2)}px`);
      region.style.setProperty('--dimension-nebula-y', `${(ny * -2).toFixed(2)}px`);
      if (target.closest('a, button, input, select, textarea, summary, label, [role="button"], .round-animal, .tag')
        || textAtPoint(target, region, event.clientX, event.clientY)) return hide();
      const opening = tooltip.hidden;
      tooltip.hidden = false;
      if (opening) showMaterial();
      const x = Math.min(event.clientX + 15, window.innerWidth - tooltip.offsetWidth - 8);
      const y = Math.min(event.clientY + 17, window.innerHeight - tooltip.offsetHeight - 8);
      tooltip.style.left = `${Math.max(8, x)}px`;
      tooltip.style.top = `${Math.max(8, y)}px`;
    }, { passive:true });
    root.addEventListener('pointerleave', leave);
    root.addEventListener('pointerdown', hide);
    root.addEventListener('scroll', leave, true);
    window.addEventListener('blur', leave);
  }
  globalThis.ZooDimensionalIdentity = Object.freeze({ defaults, settings, nameMarkup, ornamentMarkup, applySettings, decorateHistoryRow, updateOrbitCount, installSponsorTooltip });
})();
