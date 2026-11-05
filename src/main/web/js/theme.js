(() => {
  'use strict';
  const root = document.documentElement;
  const storageKey = 'zoo_theme';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const validTheme = value => value === 'dark' || value === 'light' ? value : null;
  let preference = null;
  try { preference = validTheme(localStorage.getItem(storageKey)); } catch {}

  function applyTheme() {
    const theme = preference || (system.matches ? 'dark' : 'light');
    const changed = root.dataset.theme !== theme;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#141524' : '#0b1732');
    if (changed) window.dispatchEvent(new CustomEvent('zoo:theme-change', { detail: { theme } }));
    const button = document.getElementById('theme-toggle');
    if (!button) return;
    const dark = theme === 'dark';
    const label = `切换为${dark ? '亮' : '暗'}色模式`;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(dark));
    button.title = label;
    button.querySelector('.theme-toggle-label').textContent = dark ? '亮色' : '暗色';
  }

  // This small head script applies the saved palette before the first paint.
  applyTheme();
  function initialize() {
    const button = document.getElementById('theme-toggle');
    if (!button) return;
    button.addEventListener('click', () => {
      preference = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(storageKey, preference); } catch {}
      applyTheme();
    });
    applyTheme();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
  system.addEventListener('change', () => { if (!preference) applyTheme(); });
  window.addEventListener('storage', event => {
    if (event.key !== storageKey && event.key !== null) return;
    preference = validTheme(event.newValue);
    applyTheme();
  });
})();
