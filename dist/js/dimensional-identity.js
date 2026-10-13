/* Shared visual primitives. Loading this file does not decorate real accounts. */
(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const defaults = Object.freeze({ intensity:85, period:18, palette:'silver', stars:true, geometry:true, paused:false });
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
    return `<span class="dimensional-ornament${compact ? ' is-compact' : ''}" aria-hidden="true"><span class="dimensional-mist"></span><svg class="dimensional-space" viewBox="0 0 320 200" fill="none"><g class="dimensional-cube"><path class="dimensional-grid" d="m160 30 71 41v78l-71 41-71-41V71l71-41Zm0 0v78m71-37-71 37-71-37m71 37v82"/><path class="dimensional-inner" d="m160 64 41 24v44l-41 24-41-24V88l41-24Zm0 0v44m41-20-41 20-41-20m41 20v48"/><path class="dimensional-bridges" d="m160 30 0 34m71 7-30 17m30 61-30-17m-41 58v-34m-71-7 30-17M89 71l30 17"/></g><g class="dimensional-orbits"><ellipse cx="160" cy="110" rx="134" ry="35" transform="rotate(-24 160 110)"/><ellipse class="dimensional-orbit-secondary" cx="160" cy="110" rx="109" ry="48" transform="rotate(36 160 110)"/></g><g class="dimensional-stars"><circle cx="50" cy="87" r="1.6"/><circle cx="238" cy="54" r="1.2"/><circle cx="280" cy="125" r="1.6"/><circle cx="110" cy="173" r="1.1"/><path d="M242 149v8m-4-4h8M71 48v6m-3-3h6"/></g><path class="dimensional-comet" pathLength="100" d="M37 163C97 211 305 70 285 57S82 67 37 163Z"/></svg><span class="dimensional-hem"></span></span>`;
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
  globalThis.ZooDimensionalIdentity = Object.freeze({ defaults, settings, nameMarkup, ornamentMarkup, applySettings });
})();
