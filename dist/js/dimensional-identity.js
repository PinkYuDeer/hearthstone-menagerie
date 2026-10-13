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
    return `<span class="dimensional-ornament${compact ? ' is-compact' : ''}" aria-hidden="true"><span class="dimensional-mist"></span><span class="dimensional-satin"></span><svg class="dimensional-space" viewBox="0 0 320 200" fill="none"><g class="dimensional-orbits"><path d="M-26 155C69 202 279 23 356 46"/><path class="dimensional-orbit-secondary" d="M-26 166C85 205 278 39 356 59"/></g><g class="dimensional-stars"><circle cx="64" cy="157" r="1"/><circle cx="263" cy="61" r="1.2"/><circle cx="204" cy="174" r=".7"/></g><path class="dimensional-comet" pathLength="100" d="M-26 155C69 202 279 23 356 46"/></svg><span class="dimensional-hem"></span></span>`;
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
