(() => {
  'use strict';
  const resetDuration = 120, pauseDuration = 50, revealDuration = 730;
  const ease = progress => 1 - (1 - progress) ** 3;
  const formatNumber = (value, format) => {
    const text = Math.abs(value).toLocaleString('zh-CN', { maximumFractionDigits: format === 'integer' ? 0 : 2 });
    if (format === 'positive') return '+' + text;
    if (format === 'negative') return '−' + text;
    if (Number(text.replaceAll(',', '')) === 0) return '0';
    return (value < 0 ? format === 'signed' ? '−' : '-' : value > 0 && format === 'signed' ? '+' : '') + text;
  };
  function create(container) {
    let frame = 0, generation = 0;
    const displayed = new WeakMap();
    const collect = () => [
      ...[...container.querySelectorAll('[data-stat-value]')].map(element => ({
        element, target: Number(element.dataset.statValue), format: element.dataset.statFormat,
        finalText: element.textContent,
      })),
      ...[...container.querySelectorAll('[data-stat-width],[data-stat-height]')].map(element => ({
        element, target: Number(element.dataset.statWidth ?? element.dataset.statHeight),
        property: element.dataset.statWidth === undefined ? 'height' : 'width',
      })),
    ].map(item => ({ ...item, start: displayed.get(item.element) ?? item.target }));
    const draw = (items, progress, reveal) => {
      for (const item of items) {
        const value = reveal ? item.target * progress : item.start * (1 - progress);
        displayed.set(item.element, value);
        if (item.property) item.element.style[item.property] = value + '%';
        else item.element.textContent = reveal && progress === 1 ? item.finalText : formatNumber(value, item.format);
      }
    };
    const cancel = () => {
      generation++;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };
    function render(html, { animate = false } = {}) {
      cancel();
      if (!animate || typeof requestAnimationFrame !== 'function' || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        container.innerHTML = html;
        container.setAttribute('aria-busy', 'false');
        return;
      }
      const oldItems = collect(), current = generation, started = performance.now();
      let newItems;
      container.setAttribute('aria-busy', 'true');
      const tick = timestamp => {
        if (current !== generation) return;
        if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
          container.innerHTML = html;
          frame = 0;
          container.setAttribute('aria-busy', 'false');
          return;
        }
        const elapsed = timestamp - started;
        if (elapsed < resetDuration) {
          draw(oldItems, ease(Math.max(0, elapsed / resetDuration)), false);
        } else {
          if (!newItems) {
            container.innerHTML = html;
            newItems = collect();
            draw(newItems, 0, true);
          }
          const progress = Math.max(0, Math.min(1, (elapsed - resetDuration - pauseDuration) / revealDuration));
          draw(newItems, ease(progress), true);
          if (progress === 1) {
            frame = 0;
            container.setAttribute('aria-busy', 'false');
            return;
          }
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }
    return { render, cancel };
  }
  window.ZooAnimalStatsMotion = { create };
})();
