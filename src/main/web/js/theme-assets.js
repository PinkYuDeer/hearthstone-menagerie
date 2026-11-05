(() => {
  'use strict';
  const root = document.documentElement;
  const manifest = {
    light: { backdrop: '/assets/backgrounds/cloud-reference-expanded-v3.webp', foreground: '/assets/backgrounds/cloud-reference-pink.jpg' },
    dark: { backdrop: '/assets/night-sky/nebula.webp', foreground: '/assets/night-sky/clouds.webp' }
  };
  // Wide viewports use a gentler, higher-quality export; compact screens retain
  // the original-resolution pair. Both are decoded together before entrance.
  if (matchMedia('(min-width: 1600px)').matches) {
    manifest.dark = { backdrop: '/assets/night-sky/nebula-large.webp', foreground: '/assets/night-sky/clouds-large.webp' };
  }
  const cache = new Map();
  let generation = 0;
  let requested = null;
  let applied = null;
  const currentTheme = () => root.dataset.theme === 'dark' ? 'dark' : 'light';
  const cssURL = url => 'url(' + JSON.stringify(url) + ')';
  const aborted = () => new DOMException('景色加载已取消', 'AbortError');

  function loadImage(source, retry) {
    if (!retry && cache.has(source)) return cache.get(source);
    const image = new Image();
    image.decoding = 'async';
    image.fetchPriority = 'high';
    const url = new URL(source, document.baseURI);
    if (retry) url.searchParams.set('sky-retry', String(Date.now()) + '-' + generation);
    const loaded = new Promise((resolve, reject) => {
      image.addEventListener('load', resolve, { once: true });
      image.addEventListener('error', () => reject(new Error('云端素材尚未抵达')), { once: true });
    });
    image.src = url.href;
    const task = loaded.then(async () => {
      if (!image.naturalWidth) throw new Error('云端素材尚未抵达');
      if (image.decode) await image.decode();
      if (!image.complete || !image.naturalWidth) throw new Error('云端素材尚未就绪');
      return { image, url: image.src };
    }).catch(error => {
      if (cache.get(source) === task) cache.delete(source);
      throw error;
    });
    cache.set(source, task);
    return task;
  }

  function request(retry = false) {
    const theme = currentTheme();
    if (!retry && requested?.theme === theme) return requested.promise;
    const version = ++generation;
    root.dataset.themeCloudState = 'loading';
    const sources = manifest[theme];
    const promise = Promise.all([
      loadImage(sources.backdrop, retry),
      loadImage(sources.foreground, retry)
    ]).then(([backdrop, foreground]) => {
      const result = { theme, version, backdrop: backdrop.url, foreground: foreground.url };
      if (version !== generation || currentTheme() !== theme) return result;
      root.style.setProperty('--cloud-backdrop-image', cssURL(result.backdrop));
      root.style.setProperty('--cloud-foreground-image', cssURL(result.foreground));
      document.querySelectorAll('.scene-world > img').forEach(image => { image.src = result.backdrop; });
      document.querySelectorAll('.scene-clouds > img').forEach(image => { image.src = result.foreground; });
      root.dataset.themeCloudState = 'ready';
      root.dataset.themeCloudTheme = theme;
      applied = result;
      dispatchEvent(new CustomEvent('zoo:cloud-assets-ready', { detail: result }));
      return result;
    }).catch(error => {
      if (version === generation && currentTheme() === theme) root.dataset.themeCloudState = 'error';
      throw error;
    });
    requested = { theme, version, promise };
    return promise;
  }

  function wait(task, signal) {
    if (!signal) return task;
    if (signal.aborted) return Promise.reject(aborted());
    return new Promise((resolve, reject) => {
      const cancel = () => { cleanup(); reject(aborted()); };
      const cleanup = () => signal.removeEventListener('abort', cancel);
      signal.addEventListener('abort', cancel, { once: true });
      task.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
    });
  }

  const isCurrent = result => result?.version === generation && result.theme === currentTheme() && applied === result;
  async function prepare({ retry = false, signal } = {}) {
    while (true) {
      const theme = currentTheme();
      const task = request(retry);
      const version = requested.version;
      retry = false;
      try {
        const result = await wait(task, signal);
        if (signal?.aborted) throw aborted();
        if (isCurrent(result)) return result;
      } catch (error) {
        if (signal?.aborted || error.name === 'AbortError') throw error;
        if (theme === currentTheme() && version === generation) throw error;
      }
    }
  }

  window.ZOO_THEME_ASSETS = { prepare, isCurrent, currentTheme, manifest };
  // Select the first scene before either entrance loader records its image list.
  const initial = manifest[currentTheme()];
  document.querySelectorAll('.scene-world > img').forEach(image => { image.src = initial.backdrop; });
  document.querySelectorAll('.scene-clouds > img').forEach(image => { image.src = initial.foreground; });
  addEventListener('zoo:theme-change', () => { void request().catch(() => {}); });
  void request().catch(() => {});
})();
