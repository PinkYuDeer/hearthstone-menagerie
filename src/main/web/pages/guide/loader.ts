export type Release = 'ready' | 'continued';

/** Start at once; `scene` resolves after the scene has rendered (or rejects when the catalog never arrived). */
export function startLoader(scene: Promise<void>): Promise<Release> {
  const root = document.documentElement;
  const loader = document.getElementById('homepage-loader');
  const caption = document.getElementById('homepage-load-caption');
  const meter = document.getElementById('homepage-load-progress') as HTMLProgressElement | null;
  const percentage = document.getElementById('homepage-load-percent');
  const actions = loader?.querySelector<HTMLElement>('.homepage-loader-actions');
  const retryButton = document.getElementById('homepage-load-retry');
  const continueButton = document.getElementById('homepage-load-continue');
  if (!loader || !caption || !meter || !percentage || !actions || !retryButton || !continueButton) {
    root.classList.remove('homepage-loading');
    return Promise.resolve('continued');
  }
  let finish: (reason: Release) => void = () => undefined;
  const done = new Promise<Release>(resolve => {
    finish = resolve;
  });
  const contents = [...document.querySelectorAll<HTMLElement>('body > .skip, body > .topbar, body > main, body > footer')];
  const start = { left: window.scrollX, top: window.scrollY, behavior: 'auto' as ScrollBehavior };
  let released = false;
  contents.forEach(element => {
    element.inert = true;
  });
  document.querySelector('main')?.setAttribute('aria-busy', 'true');
  const keepScroll = () => {
    if (!released && (window.scrollX !== start.left || window.scrollY !== start.top)) window.scrollTo(start);
  };
  const block = (event: Event) => {
    if (!released) event.preventDefault();
  };
  const movement = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ']);
  const keyboard = (event: KeyboardEvent) => {
    if (released) return;
    const focused = document.activeElement;
    if (event.key === 'Tab') {
      const buttons = actions.hidden ? [] : [...actions.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
      if (!buttons.length) {
        event.preventDefault();
        return loader.focus({ preventScroll: true });
      }
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      const outside = !buttons.includes(focused as HTMLButtonElement);
      if (event.shiftKey && (focused === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (focused === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    } else if (movement.has(event.key) && focused?.tagName !== 'BUTTON') event.preventDefault();
  };
  window.addEventListener('wheel', block, { capture: true, passive: false });
  window.addEventListener('touchmove', block, { capture: true, passive: false });
  window.addEventListener('keydown', keyboard, true);
  window.addEventListener('scroll', keepScroll, { capture: true, passive: true });
  if (!document.activeElement || document.activeElement === document.body) loader.focus({ preventScroll: true });

  function release(reason: Release) {
    if (released) return;
    released = true;
    clearTimeout(slowTimer);
    retryButton?.removeEventListener('click', retry);
    continueButton?.removeEventListener('click', skip);
    const focusWasInLoader = loader!.contains(document.activeElement);
    loader!.setAttribute('aria-busy', 'false');
    contents.forEach(element => {
      element.inert = false;
    });
    document.querySelector('main')?.setAttribute('aria-busy', 'false');
    root.dataset.homepageLoadState = reason;
    root.classList.remove('homepage-loading');
    loader!.hidden = true;
    window.removeEventListener('wheel', block, true);
    window.removeEventListener('touchmove', block, true);
    window.removeEventListener('keydown', keyboard, true);
    window.removeEventListener('scroll', keepScroll, true);
    // Native anchor scrolling may have been blocked while the root was locked; card addresses reveal themselves.
    if (location.hash && !/^#role-\d+$/.test(location.hash)) {
      let id = location.hash.slice(1);
      try {
        id = decodeURIComponent(id);
      } catch {
        // Keep an unescaped fragment.
      }
      document.getElementById(id)?.scrollIntoView({ behavior: 'instant', block: 'start' });
    }
    if (focusWasInLoader && !location.hash) document.getElementById('hero-title')?.focus({ preventScroll: true });
    performance.mark?.(`homepage-loader:${reason}`);
    finish(reason);
  }
  function retry() {
    location.reload();
  }
  function skip() {
    release('continued');
  }
  // The usable page is ready as soon as the catalog renders. Scene art streams independently.
  const slowTimer = setTimeout(() => {
    root.dataset.homepageLoadState = 'slow';
    caption.textContent = '森林还在准备中。请稍候，也可以先进入主页。';
    actions.hidden = false;
  }, 8000);
  retryButton.addEventListener('click', retry);
  continueButton.addEventListener('click', skip);
  void scene.then(() => {
    if (released) return;
    meter.value = 100;
    percentage.textContent = '100%';
    release('ready');
  }, () => {
    if (released) return;
    clearTimeout(slowTimer);
    root.dataset.homepageLoadState = 'error';
    loader.setAttribute('aria-busy', 'false');
    caption.textContent = '动物资料还没有抵达。你可以重试，或先进入主页。';
    actions.hidden = false;
  });
  return done;
}
