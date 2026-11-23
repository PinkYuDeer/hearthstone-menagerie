import { themeAssets } from './shared-scripts';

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
  const decoded = new Map<HTMLImageElement, string>();
  const failed = new Set<HTMLImageElement>();
  let catalogReady = false;
  let generation = 0;
  const frame = () => new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
  const images = () => [...document.querySelectorAll<HTMLImageElement>(
    '#zoo-scene .scene-layer img[src], #zoo-scene .sky-portrait[src]',
  )];
  function update(images: HTMLImageElement[]) {
    const completed = images.filter(image => decoded.get(image) === image.src).length;
    const percent = Math.round(100 * completed / Math.max(1, images.length));
    meter!.value = percent;
    meter!.setAttribute('aria-valuetext', `已解码 ${completed} / ${images.length} 张首屏图片`);
    percentage!.textContent = `${percent}%`;
  }
  function issue(message: string) {
    clearTimeout(slowTimer);
    root.dataset.homepageLoadState = 'error';
    loader!.setAttribute('aria-busy', 'false');
    caption!.textContent = message;
    actions!.hidden = false;
  }
  async function prepare(retryImages = false) {
    const attempt = ++generation;
    const active = () => !released && attempt === generation;
    const clouds = themeAssets();
    root.dataset.homepageLoadState = 'loading';
    loader!.setAttribute('aria-busy', 'true');
    caption!.textContent = '正在准备首屏景色。';
    actions!.hidden = true;
    if (retryImages) {
      for (const image of failed) {
        if (clouds && image.closest('.scene-world,.scene-clouds')) continue;
        const url = new URL(image.src);
        url.searchParams.set('image-retry', String(Date.now()));
        image.src = url.href;
      }
      failed.clear();
    }
    armSlowTimer();
    try {
      // The scene lays out its first arc on animation frame. Later portraits have only data-src.
      await frame();
      while (active()) {
        const batch = images();
        const pending = batch.filter(image => decoded.get(image) !== image.src);
        update(batch);
        const theme = clouds?.currentTheme();
        const sky = clouds?.prepare({ retry: retryImages });
        retryImages = false;
        await Promise.all([sky, ...pending.map(async image => {
          if (sky && image.closest('.scene-world,.scene-clouds')) await sky;
          if (!active()) return;
          const url = image.src;
          try {
            await image.decode();
          } catch (error) {
            if (!active() || url !== image.src) return;
            failed.add(image);
            throw error;
          }
          if (!active() || image.src !== url) return;
          decoded.set(image, url);
          update(batch);
        })]);
        await frame();
        if (!active()) return;
        if (theme === clouds?.currentTheme() && images().every(image => decoded.get(image) === image.src)) return release('ready');
      }
    } catch {
      if (active()) issue('首屏图片未能载入。你可以重试，或先进入主页。');
    }
  }
  function retry() {
    if (catalogReady) void prepare(true);
    else location.reload();
  }
  function skip() {
    release('continued');
  }
  let slowTimer: ReturnType<typeof setTimeout>;
  function armSlowTimer() {
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => {
      root.dataset.homepageLoadState = 'slow';
      caption!.textContent = '森林还在准备中。请稍候，也可以先进入主页。';
      actions!.hidden = false;
    }, 8000);
  }
  armSlowTimer();
  retryButton.addEventListener('click', retry);
  continueButton.addEventListener('click', skip);
  void scene.then(() => {
    if (released) return;
    catalogReady = true;
    void prepare();
  }, () => {
    if (!released) issue('动物资料还没有抵达。你可以重试，或先进入主页。');
  });
  return done;
}
