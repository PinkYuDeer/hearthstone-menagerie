/* Shared visual primitives. Loading this file does not decorate real accounts. */
(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const defaults = Object.freeze({ intensity:85, period:18, palette:'silver', stars:true, geometry:true, paused:false });
  let ornamentSequence = 0;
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
    return `<span class="dimensional-ornament${compact ? ' is-compact' : ''}" aria-hidden="true">
      <span class="dimensional-nebula"></span><span class="dimensional-mist"></span><span class="dimensional-satin"></span><span class="dimensional-stardust"></span>
      <svg class="dimensional-space" viewBox="0 0 320 200" preserveAspectRatio="xMaxYMax slice" fill="none" focusable="false">
        <defs><radialGradient id="${glowId}" class="dimensional-glow-gradient" gradientUnits="userSpaceOnUse" cx="320" cy="200" r="225">
          <stop offset="0" stop-opacity=".85"/><stop offset=".28" stop-opacity=".55"/><stop offset=".55" stop-opacity=".23"/><stop offset=".8" stop-opacity=".06"/><stop offset="1" stop-opacity="0"/>
        </radialGradient></defs>
        <g class="dimensional-light-field">
          <circle class="dimensional-glow" cx="320" cy="200" r="225" fill="url(#${glowId})"/>
          <g class="dimensional-orbits">
            <circle class="dimensional-horizon" cx="320" cy="200" r="175" vector-effect="non-scaling-stroke"/>
            <circle class="dimensional-orbit-secondary" cx="320" cy="200" r="187" vector-effect="non-scaling-stroke"/>
          </g>
          <g class="dimensional-stars"><circle cx="196.3" cy="76.3" r=".8"/><circle cx="274.7" cy="31" r=".6"/></g>
          <circle class="dimensional-comet" cx="320" cy="200" r="175" pathLength="100" vector-effect="non-scaling-stroke"/>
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
  globalThis.ZooDimensionalIdentity = Object.freeze({ defaults, settings, nameMarkup, ornamentMarkup, applySettings });
})();
