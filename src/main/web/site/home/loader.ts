import { themeAssets } from '../legacy';

interface ImageRecord {
  originalURL: string;
  activeURL: string;
  ready: boolean;
  mirrors: HTMLImageElement[];
  sync: ((url: string) => void)[];
}

const abort = () => new DOMException('加载已重试', 'AbortError');
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const mark = (name: string) => performance.mark(`homepage-loader:${name}`);

async function decode(image: HTMLImageElement, signal: AbortSignal) {
  if (signal.aborted) throw abort();
  if (!image.complete) {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        image.removeEventListener('load', loaded);
        image.removeEventListener('error', failed);
        signal.removeEventListener('abort', aborted);
      };
      const loaded = () => {
        cleanup();
        resolve();
      };
      const failed = () => {
        cleanup();
        reject(new Error('图片尚未抵达'));
      };
      const aborted = () => {
        cleanup();
        reject(abort());
      };
      image.addEventListener('load', loaded, { once: true });
      image.addEventListener('error', failed, { once: true });
      signal.addEventListener('abort', aborted, { once: true });
      if (image.complete) {
        if (image.naturalWidth) loaded();
        else failed();
      }
    });
  }
  if (signal.aborted) throw abort();
  if (!image.naturalWidth) throw new Error('图片尚未抵达');
  await image.decode?.();
  if (signal.aborted) throw abort();
  if (!image.complete || !image.naturalWidth) throw new Error('图片尚未就绪');
}

async function loadFonts() {
  const selector = '.forest-copy h1, .forest-copy .hero-description, .cloud-ui h2, .sky-card strong, .topbar .brand';
  const nodes = [document.body, ...document.querySelectorAll(selector)];
  const specs = [...new Set(nodes.map(node => {
    const style = getComputedStyle(node);
    return style.font || `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  }))];
  const text = '动物园里有什么？穿过密林，一场对战，二十七种可能。';
  await Promise.all(specs.map(font => document.fonts.load(font, text)));
  await document.fonts.ready;
  if (!specs.every(font => document.fonts.check(font, text))) throw new Error('文字尚未就绪');
}

/** The forest curtain over the home page: it holds scrolling and focus until the scene's first pictures, the fonts and the
 * cloud assets are decoded, shows progress, and offers retry or “先进入主页” when slow. prepare() mounts the page content. */
export function startHomepageLoader(prepare: () => Promise<void>) {
  const root = document.documentElement;
  const loader = document.getElementById('homepage-loader');
  const scene = document.getElementById('zoo-scene');
  const caption = document.getElementById('homepage-load-caption');
  const meter = document.getElementById('homepage-load-progress') as HTMLProgressElement | null;
  const percentage = document.getElementById('homepage-load-percent');
  const actions = loader?.querySelector<HTMLElement>('.homepage-loader-actions');
  const retryButton = document.getElementById('homepage-load-retry');
  const continueButton = document.getElementById('homepage-load-continue');
  if (!loader || !scene || !caption || !meter || !percentage || !actions || !retryButton || !continueButton) {
    void prepare();
    return;
  }
  const contentRoots = [...document.querySelectorAll<HTMLElement>('body > .skip, body > .topbar, body > main, body > footer')];
  const initialScroll: ScrollToOptions = { left: scrollX, top: scrollY, behavior: 'auto' };
  const records = new Map<string, ImageRecord>();
  const imageRecords = new WeakMap<HTMLImageElement, ImageRecord>();
  const cloudAssets = themeAssets();
  const cloudAssetCount = cloudAssets ? 2 : 0;
  let attempt = 0;
  let released = false;
  let slowTimer = 0;
  let controller: AbortController | undefined;
  let completed = 0;
  let fontsReady = !document.fonts;
  contentRoots.forEach(element => {
    element.inert = true;
  });
  document.querySelector('main')?.setAttribute('aria-busy', 'true');

  const keepScroll = () => {
    if (!released && (scrollX !== initialScroll.left || scrollY !== initialScroll.top)) scrollTo(initialScroll);
  };
  const blockMovement = (event: Event) => {
    if (!released) event.preventDefault();
  };
  function keyboard(event: KeyboardEvent) {
    if (released) return;
    if (event.key === 'Tab') {
      const buttons = actions!.hidden ? [] : [...actions!.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
      if (!buttons.length) {
        event.preventDefault();
        loader!.focus({ preventScroll: true });
        return;
      }
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      const inside = buttons.includes(document.activeElement as HTMLButtonElement);
      if (event.shiftKey && (document.activeElement === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    } else if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '].includes(event.key)
      && document.activeElement?.tagName !== 'BUTTON') event.preventDefault();
  }
  addEventListener('wheel', blockMovement, { capture: true, passive: false });
  addEventListener('touchmove', blockMovement, { capture: true, passive: false });
  addEventListener('keydown', keyboard, true);
  addEventListener('scroll', keepScroll, { capture: true, passive: true });
  if (!document.activeElement || document.activeElement === document.body) loader.focus({ preventScroll: true });

  function register(image: HTMLImageElement, sync?: (url: string) => void) {
    const existing = imageRecords.get(image);
    if (existing) return existing;
    const originalURL = new URL(image.currentSrc || image.src, document.baseURI).href;
    let record = records.get(originalURL);
    if (!record) {
      record = { originalURL, activeURL: originalURL, ready: false, mirrors: [], sync: [] };
      records.set(originalURL, record);
    }
    if (!record.mirrors.includes(image)) record.mirrors.push(image);
    if (sync) record.sync.push(sync);
    imageRecords.set(image, record);
    image.fetchPriority = 'high';
    return record;
  }
  const poster = new Image();
  poster.src = 'assets/forest-entry/loader-poster.webp';
  register(poster, url => loader.style.setProperty('--homepage-loader-poster', `url(${JSON.stringify(url)})`));
  scene.querySelectorAll<HTMLImageElement>('.scene-layer img').forEach(image => {
    if (!cloudAssets || !image.closest('.scene-world,.scene-clouds')) register(image);
  });
  function includeFirstPhotos() {
    scene!.querySelectorAll<HTMLImageElement>('img[src*="god-question.svg"]').forEach(image => {
      register(image);
    });
    const cards = [...scene!.querySelectorAll<HTMLElement>('.sky-card')];
    const positioned = cards.filter(card => card.style.left && card.style.bottom);
    const visible = positioned.filter(card => {
      const rect = card.getBoundingClientRect();
      return card.style.visibility !== 'hidden' && rect.right > 0 && rect.left < innerWidth && rect.bottom > 0 && rect.top < innerHeight;
    });
    const last = Math.max(0, ...visible.map(card => cards.indexOf(card)));
    // One further portrait covers the edge of the first arc while it reveals.
    // Reduced motion leaves the arc unpositioned; two photographs are enough.
    const batchSize = positioned.length ? last + 2 : 2;
    cards.slice(0, Math.min(cards.length, batchSize)).forEach(card => {
      const image = card.querySelector<HTMLImageElement>('img.sky-portrait');
      if (image) register(image);
    });
  }
  function updateProgress() {
    const total = records.size + (document.fonts ? 1 : 0) + cloudAssetCount;
    const value = total ? Math.round(completed / total * 100) : 100;
    meter!.value = value;
    percentage!.textContent = `${value}%`;
    meter!.setAttribute('aria-valuetext', `${completed} / ${total} 项已就绪`);
    root.dataset.homepageLoadCompleted = String(completed);
    root.dataset.homepageLoadTotal = String(total);
  }
  function showIssue(message: string) {
    clearTimeout(slowTimer);
    root.dataset.homepageLoadState = 'error';
    caption!.textContent = message;
    actions!.hidden = false;
  }
  function release(reason: 'ready' | 'continued') {
    if (released) return;
    released = true;
    attempt++;
    controller?.abort();
    clearTimeout(slowTimer);
    const focusWasInLoader = loader!.contains(document.activeElement);
    loader!.setAttribute('aria-busy', 'false');
    contentRoots.forEach(element => {
      element.inert = false;
    });
    document.querySelector('main')?.setAttribute('aria-busy', 'false');
    root.dataset.homepageLoadState = reason;
    root.classList.remove('homepage-loading');
    loader!.hidden = true;
    removeEventListener('wheel', blockMovement, true);
    removeEventListener('touchmove', blockMovement, true);
    removeEventListener('keydown', keyboard, true);
    removeEventListener('scroll', keepScroll, true);
    dispatchEvent(new CustomEvent('homepage:ready', { detail: { reason } }));
    // Native anchor scrolling may have been blocked while the root was locked.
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
    mark(reason);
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
    slowTimer = window.setTimeout(() => {
      if (!valid()) return;
      root.dataset.homepageLoadState = 'slow';
      caption!.textContent = '森林还在准备中。请稍候，也可以先进入主页。';
      actions!.hidden = false;
    }, 8000);
    mark('loading');
    try {
      await prepare();
    } catch {
      if (valid()) showIssue('动物资料还没有抵达。你可以重试，或先进入主页。');
      return;
    }
    // Let the scene lay out its arc before choosing visible portraits.
    await nextFrame();
    if (!valid()) return;
    includeFirstPhotos();
    completed = [...records.values()].filter(record => record.ready).length + (document.fonts && fontsReady ? 1 : 0);
    updateProgress();
    const runRecord = async (record: ImageRecord) => {
      if (record.ready) return;
      if (retry) {
        const url = new URL(record.originalURL);
        url.searchParams.set('homepage-retry', `${Date.now()}-${generation}`);
        record.activeURL = url.href;
        record.mirrors.forEach(image => {
          image.src = record.activeURL;
        });
        record.sync.forEach(sync => sync(record.activeURL));
      }
      try {
        await Promise.all(record.mirrors.map(image => decode(image, signal)));
        if (!valid()) return;
        record.ready = true;
        completed++;
        updateProgress();
      } catch (error) {
        if (valid() && (error as Error).name !== 'AbortError') showIssue('还有一些景色没有抵达。你可以重试，或先进入主页。');
        throw error;
      }
    };
    const fontTask = document.fonts && !fontsReady ? loadFonts().then(() => {
      if (!valid()) return;
      fontsReady = true;
      completed++;
      updateProgress();
    }).catch(error => {
      if (valid()) showIssue('文字还没有准备好。你可以重试，或先进入主页。');
      throw error;
    }) : Promise.resolve();
    const pending: Promise<unknown>[] = [...records.values()].map(runRecord);
    pending.push(fontTask);
    if (cloudAssets) {
      pending.push(cloudAssets.prepare({ retry, signal }).then(() => {
        if (!valid()) return;
        completed += cloudAssetCount;
        updateProgress();
      }).catch(error => {
        if (valid() && (error as Error).name !== 'AbortError') showIssue('云端景色尚未就绪。你可以重试，或先进入主页。');
        throw error;
      }));
    }
    let results = await Promise.allSettled(pending);
    if (!valid()) return;
    while (results.every(result => result.status === 'fulfilled')) {
      // A resize during loading can reveal more cards in the first arc.
      await nextFrame();
      if (!valid()) return;
      const previousSize = records.size;
      includeFirstPhotos();
      if (records.size === previousSize) {
        clearTimeout(slowTimer);
        caption!.textContent = '森林已就绪，向前遇见动物伙伴。';
        updateProgress();
        mark('assets-ready');
        release('ready');
        return;
      }
      updateProgress();
      results = await Promise.allSettled([...records.values()].filter(record => !record.ready).map(runRecord));
      if (!valid()) return;
    }
    clearTimeout(slowTimer);
    showIssue('还有一些景色没有抵达。你可以重试，或先进入主页。');
    loader!.setAttribute('aria-busy', 'false');
  }
  retryButton.addEventListener('click', () => void load(true));
  continueButton.addEventListener('click', () => release('continued'));
  addEventListener('zoo:theme-change', () => {
    if (!released) void load();
  });
  void load();
}
