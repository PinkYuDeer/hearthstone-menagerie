/* The forest entrance: the page shell paints the loader at once and locks the page; this controller waits for the scene's
   pictures (and the theme's cloud pictures and the headline fonts), shows progress, offers retry or skip, then releases. */
import { themeAssets } from './shared-scripts';

interface Entry {
  original: string;
  active: string;
  ready: boolean;
  mirrors: HTMLImageElement[];
  sync: ((url: string) => void)[];
}
export type Release = 'ready' | 'continued';

const aborted = () => new DOMException('加载已重试', 'AbortError');
const fontText = '动物园里有什么？穿过密林，一场对战，二十七种可能。';

async function decode(image: HTMLImageElement, signal: AbortSignal) {
  if (signal.aborted) throw aborted();
  if (!image.complete) {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        image.removeEventListener('load', loaded);
        image.removeEventListener('error', failed);
        signal.removeEventListener('abort', stop);
      };
      const loaded = () => {
        cleanup();
        resolve();
      };
      const failed = () => {
        cleanup();
        reject(new Error('图片尚未抵达'));
      };
      const stop = () => {
        cleanup();
        reject(aborted());
      };
      image.addEventListener('load', loaded, { once: true });
      image.addEventListener('error', failed, { once: true });
      signal.addEventListener('abort', stop, { once: true });
      if (image.complete) {
        if (image.naturalWidth) loaded();
        else failed();
      }
    });
  }
  if (signal.aborted) throw aborted();
  if (!image.naturalWidth) throw new Error('图片尚未抵达');
  await image.decode?.();
  if (signal.aborted) throw aborted();
  if (!image.complete || !image.naturalWidth) throw new Error('图片尚未就绪');
}

async function loadFonts() {
  const selector = '.forest-copy h1, .forest-copy .hero-description, .cloud-ui h2, .sky-card strong, .topbar .brand';
  const nodes = [document.body, ...document.querySelectorAll<HTMLElement>(selector)];
  const specs = [...new Set(nodes.map(node => {
    const style = window.getComputedStyle(node);
    return style.font || `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  }))];
  await Promise.all(specs.map(font => document.fonts.load(font, fontText)));
  await document.fonts.ready;
  if (!specs.every(font => document.fonts.check(font, fontText))) throw new Error('文字尚未就绪');
}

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
  const records = new Map<string, Entry>();
  const known = new WeakMap<HTMLImageElement, Entry>();
  const clouds = themeAssets();
  const cloudCount = clouds ? 2 : 0;
  let attempt = 0;
  let released = false;
  let slowTimer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;
  let completed = 0;
  let fontsReady = !document.fonts;
  let sceneFailed = false;
  const nextFrame = () => new Promise(resolve => window.requestAnimationFrame(resolve));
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

  function register(image: HTMLImageElement, sync?: (url: string) => void) {
    const existing = known.get(image);
    if (existing) return existing;
    const original = new URL(image.currentSrc || image.src, document.baseURI).href;
    let record = records.get(original);
    if (!record) {
      record = { original, active: original, ready: false, mirrors: [], sync: [] };
      records.set(original, record);
    }
    if (!record.mirrors.includes(image)) record.mirrors.push(image);
    if (sync) record.sync.push(sync);
    known.set(image, record);
    image.fetchPriority = 'high';
    return record;
  }
  const poster = document.createElement('img');
  poster.src = '/assets/forest-entry/loader-poster.webp';
  register(poster, url => loader.style.setProperty('--homepage-loader-poster', `url(${JSON.stringify(url)})`));
  function registerScene() {
    const scene = document.getElementById('zoo-scene');
    if (!scene) return;
    scene.querySelectorAll<HTMLImageElement>('.scene-layer img').forEach(image => {
      if (!clouds || !image.closest('.scene-world,.scene-clouds')) register(image);
    });
    scene.querySelectorAll<HTMLImageElement>('img[src*="god-question.svg"]').forEach(image => register(image));
  }
  // The first arc of portraits, plus one more that covers its edge while it reveals; reduced motion needs two.
  function includeFirstPhotos() {
    const cards = [...document.querySelectorAll<HTMLElement>('#zoo-scene .sky-card')];
    const placed = cards.filter(card => card.style.left && card.style.bottom);
    const visible = placed.filter(card => {
      const rect = card.getBoundingClientRect();
      return card.style.visibility !== 'hidden' && rect.right > 0 && rect.left < window.innerWidth && rect.bottom > 0
        && rect.top < window.innerHeight;
    });
    const last = Math.max(0, ...visible.map(card => cards.indexOf(card)));
    const batch = placed.length ? last + 2 : 2;
    cards.slice(0, Math.min(cards.length, batch)).forEach(card => {
      const image = card.querySelector<HTMLImageElement>('img.sky-portrait');
      if (image) register(image);
    });
  }
  function progress() {
    const total = records.size + (document.fonts ? 1 : 0) + cloudCount;
    const value = total ? Math.round(completed / total * 100) : 100;
    meter!.value = value;
    percentage!.textContent = `${value}%`;
    meter!.setAttribute('aria-valuetext', `${completed} / ${total} 项已就绪`);
    root.dataset.homepageLoadCompleted = String(completed);
    root.dataset.homepageLoadTotal = String(total);
  }
  function issue(message: string) {
    clearTimeout(slowTimer);
    root.dataset.homepageLoadState = 'error';
    caption!.textContent = message;
    actions!.hidden = false;
  }
  function release(reason: Release) {
    if (released) return;
    released = true;
    attempt++;
    controller?.abort();
    clearTimeout(slowTimer);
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
  async function load(retry = false) {
    if (released) return;
    const generation = ++attempt;
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal;
    const valid = () => !released && generation === attempt;
    root.dataset.homepageLoadState = 'loading';
    loader!.setAttribute('aria-busy', 'true');
    actions!.hidden = true;
    caption!.textContent = '稍等片刻，云端就在前方。';
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => {
      if (!valid()) return;
      root.dataset.homepageLoadState = 'slow';
      caption!.textContent = '森林还在准备中。请稍候，也可以先进入主页。';
      actions!.hidden = false;
    }, 8000);
    try {
      await scene;
    } catch {
      sceneFailed = true;
      if (valid()) issue('动物资料还没有抵达。你可以重试，或先进入主页。');
      return;
    }
    registerScene();
    // Let the scene lay out its arc before choosing visible portraits.
    await nextFrame();
    if (!valid()) return;
    includeFirstPhotos();
    completed = [...records.values()].filter(record => record.ready).length + (document.fonts && fontsReady ? 1 : 0);
    progress();
    const run = async (record: Entry) => {
      if (record.ready) return;
      if (retry) {
        const url = new URL(record.original);
        url.searchParams.set('homepage-retry', `${Date.now()}-${generation}`);
        record.active = url.href;
        record.mirrors.forEach(image => {
          image.src = record.active;
        });
        record.sync.forEach(sync => sync(record.active));
      }
      try {
        await Promise.all(record.mirrors.map(image => decode(image, signal)));
        if (!valid()) return;
        record.ready = true;
        completed++;
        progress();
      } catch (error) {
        if (valid() && !(error instanceof DOMException && error.name === 'AbortError')) issue('还有一些景色没有抵达。你可以重试，或先进入主页。');
        throw error;
      }
    };
    const pending: Promise<unknown>[] = [...records.values()].map(run);
    if (document.fonts && !fontsReady) pending.push(loadFonts().then(() => {
      if (!valid()) return;
      fontsReady = true;
      completed++;
      progress();
    }, error => {
      if (valid()) issue('文字还没有准备好。你可以重试，或先进入主页。');
      throw error;
    }));
    if (clouds) pending.push(clouds.prepare({ retry, signal }).then(() => {
      if (!valid()) return;
      completed += cloudCount;
      progress();
    }, error => {
      if (valid() && !(error instanceof DOMException && error.name === 'AbortError')) issue('云端景色尚未就绪。你可以重试，或先进入主页。');
      throw error;
    }));
    let results = await Promise.allSettled(pending);
    if (!valid()) return;
    while (results.every(result => result.status === 'fulfilled')) {
      // A resize during loading can reveal more cards in the first arc.
      await nextFrame();
      if (!valid()) return;
      const before = records.size;
      includeFirstPhotos();
      if (records.size === before) {
        clearTimeout(slowTimer);
        caption!.textContent = '森林已就绪，向前遇见动物伙伴。';
        progress();
        return release('ready');
      }
      progress();
      results = await Promise.allSettled([...records.values()].filter(record => !record.ready).map(run));
      if (!valid()) return;
    }
    issue('还有一些景色没有抵达。你可以重试，或先进入主页。');
    loader!.setAttribute('aria-busy', 'false');
  }
  retryButton.addEventListener('click', () => {
    // Without the catalog there is no scene to finish; read the page again.
    if (sceneFailed) location.reload();
    else void load(true);
  });
  continueButton.addEventListener('click', () => release('continued'));
  window.addEventListener('zoo:theme-change', () => {
    if (!released) void load();
  });
  void load();
  return done;
}
