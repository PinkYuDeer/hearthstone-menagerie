(() => {
  'use strict';
  const app = document.getElementById('app');
  const scene = document.querySelector('.arena-entry-scene');
  const loader = document.querySelector('.arena-loader');
  if (!app || !scene || !loader) return;
  const body = document.body;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const caption = document.getElementById('arena-load-caption');
  const progressBar = document.getElementById('arena-load-progress');
  const percentage = document.getElementById('arena-load-percent');
  const actions = loader.querySelector('.arena-loader-actions');
  const forestImages = [...scene.querySelectorAll('img')];
  const cloudAssets = window.ZOO_THEME_ASSETS;
  const poster = new Image();
  poster.src = '/assets/forest-entry/loader-poster.webp';
  const backgroundImages = [poster];
  if (!cloudAssets) ['/assets/backgrounds/cloud-reference-expanded-v3.webp', '/assets/backgrounds/cloud-reference-pink.jpg'].forEach(src => {
    const image = new Image(); image.src = src; backgroundImages.push(image);
  });
  const sourceURLs = new WeakMap();
  let started = false;
  let done = false;
  let revealed = false;
  let assetsReady = false;
  let attempt = 0;
  let frame = 0;
  let slowTimer = 0;
  let panel;
  let screenReady = false;
  let loadController;
  const clamp = value => Math.max(0, Math.min(1, value));
  const ease = value => value < .5 ? 2 * value * value : 1 - ((-2 * value + 2) ** 2) / 2;
  const mark = name => performance.mark(`arena-entry:${name}`);

  const reveal = () => {
    if (revealed) return;
    revealed = true;
    panel?.removeAttribute('inert');
    loader.setAttribute('aria-busy', 'false');
    body.classList.add('arena-entry-revealed');
    body.dataset.arenaEntryState = 'ready';
    mark('ready');
  };

  const finish = () => {
    if (done) return;
    done = true;
    attempt++;
    loadController?.abort();
    cancelAnimationFrame(frame);
    clearTimeout(slowTimer);
    reveal();
    body.classList.remove('arena-entry-entering', 'arena-entry-revealed');
    observer.disconnect();
    mark('animation-end');
  };

  const decode = async (image, signal) => {
    if (signal?.aborted) throw new Error('入口图片等待已取消');
    if (!image.complete) await new Promise((resolve, reject) => {
      const cleanup = () => {
        image.removeEventListener('load', loaded);
        image.removeEventListener('error', failed);
        signal?.removeEventListener('abort', aborted);
      };
      const loaded = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(new Error('入口图片加载失败')); };
      const aborted = () => { cleanup(); reject(new Error('入口图片等待已取消')); };
      image.addEventListener('load', loaded, { once: true });
      image.addEventListener('error', failed, { once: true });
      signal?.addEventListener('abort', aborted, { once: true });
    });
    if (!image.naturalWidth) throw new Error('入口图片加载失败');
    if (image.decode) await image.decode();
    if (!image.complete || !image.naturalWidth) throw new Error('入口图片尚未就绪');
  };

  const play = () => {
    if (done) return;
    if (reduced.matches) { finish(); return; }
    const portal = scene.querySelector('.arena-entry-portal');
    const left = scene.querySelector('.arena-entry-curtain-left');
    const right = scene.querySelector('.arena-entry-curtain-right');
    const sceneCaption = scene.querySelector('.arena-entry-caption');
    mark('animation-start');
    let origin;
    const animate = now => {
      if (done) return;
      if (!panel.isConnected || reduced.matches) { finish(); return; }
      if (origin === undefined) origin = now;
      const progress = clamp((now - origin) / 1200);
      const depth = ease(progress);
      portal.style.transform = `scale(${1 + 6.5 * depth})`;
      portal.style.opacity = String(1 - clamp((progress - .60) / .25));
      const opening = 62 * ease(clamp(progress / .35)) + 150 * depth;
      left.style.transform = `translateX(${-opening}%) scale(${1 + .3 * depth})`;
      right.style.transform = `translateX(${opening}%) scale(${1 + .3 * depth})`;
      sceneCaption.style.opacity = String(1 - clamp(progress / .50));
      // Reveal the form as the opening fills the viewport, while the edges recede.
      if (progress >= .48) reveal();
      scene.style.opacity = String(1 - clamp((progress - .85) / .15));
      if (progress === 1) finish();
      else frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
  };

  const load = async (retry = false) => {
    const generation = ++attempt;
    loadController?.abort();
    loadController = new AbortController();
    const signal = loadController.signal;
    assetsReady = false;
    body.dataset.arenaEntryState = 'loading';
    actions.hidden = true;
    caption.textContent = '稍等片刻，云端就在前方。';
    progressBar.value = 0;
    percentage.textContent = '0%';
    clearTimeout(slowTimer);
    mark('loading');
    // A slow connection remains on the forest screen; it never skips the scene.
    slowTimer = setTimeout(() => {
      if (done || generation !== attempt) return;
      caption.textContent = '森林还在准备，稍等片刻即可抵达。';
      actions.hidden = false;
    }, 12000);
    // The forest and cloud images must load. The room's own pictures (cards,
    // portraits) only get a chance to: one missing card art or a lazy image
    // below the fold must never keep a judge or player out of the room.
    const content = () => [...panel.querySelectorAll('img')].filter(image => image.loading !== 'lazy');
    const settle = image => {
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal.addEventListener('abort', abort, { once: true });
      let timeout;
      const deadline = new Promise(resolve => { timeout = setTimeout(() => { abort(); resolve(); }, 1500); });
      return Promise.race([decode(image, controller.signal).catch(() => {}), deadline]).finally(() => {
        clearTimeout(timeout); signal.removeEventListener('abort', abort); abort();
      });
    };
    const essential = [...forestImages, ...backgroundImages];
    const images = [...essential, ...content()];
    for (const image of images) {
      if (!sourceURLs.has(image)) sourceURLs.set(image, image.src);
      if (retry && !image.naturalWidth) {
        const url = new URL(sourceURLs.get(image));
        url.searchParams.set('entry-retry', String(Date.now()));
        image.src = url.href;
      }
    }
    let completed = 0;
    const total = images.length + (document.fonts ? 1 : 0) + (cloudAssets ? 2 : 0);
    const report = () => {
      if (done || generation !== attempt) return;
      completed++;
      const value = Math.round(completed / total * 100);
      progressBar.value = value;
      percentage.textContent = `${value}%`;
    };
    try {
      const pending = images.map(image => (essential.includes(image) ? decode(image) : settle(image)).then(() => {
        const backgroundIndex = backgroundImages.indexOf(image);
        if (backgroundIndex !== -1 && generation === attempt && !done) {
          // The CSS layer must use the decoded URL too, including a retried image.
          if (backgroundIndex === 0) body.style.setProperty('--arena-loader-poster', `url(${JSON.stringify(image.src)})`);
        }
        report();
      }));
      if (document.fonts) pending.push(document.fonts.ready.then(report));
      if (cloudAssets) pending.push(cloudAssets.prepare({ retry, signal }).then(() => { report(); report(); }));
      await Promise.all(pending);
      if (done || generation !== attempt) return;
      // A live room may redraw while the forest is loading. Verify its latest
      // image elements before revealing the current screen.
      await Promise.all(content().map(settle));
      if (done || generation !== attempt) return;
      clearTimeout(slowTimer);
      assetsReady = true;
      mark('assets-ready');
      caption.textContent = '一切就绪，即将穿过森林。';
      actions.hidden = true;
      if (!panel.isConnected || reduced.matches) { finish(); return; }
      body.dataset.arenaEntryState = 'forest';
      mark('forest');
      play();
    } catch {
      if (done || generation !== attempt) return;
      clearTimeout(slowTimer);
      caption.textContent = '有一片森林未能载入，请重新试一次。';
      actions.hidden = false;
    }
  };

  const enter = () => {
    if (started || !screenReady) return;
    panel = app.querySelector(':scope > :is(.entry-screen,.hall-screen,.room-screen)');
    if (!panel) return;
    started = true;
    panel.setAttribute('inert', '');
    body.classList.add('arena-entry-entering');
    void load();
  };
  const observer = new MutationObserver(() => {
    if (done) return;
    const current = app.querySelector(':scope > :is(.entry-screen,.hall-screen,.room-screen)');
    if (started && current && current !== panel) {
      panel?.removeAttribute('inert');
      panel = current;
      if (!revealed) panel.setAttribute('inert', '');
    } else if (!started) enter();
  });
  observer.observe(app, { childList: true });
  document.getElementById('arena-load-retry').addEventListener('click', () => {
    if (!done) void load(true);
  });
  document.getElementById('arena-load-skip').addEventListener('click', finish);
  reduced.addEventListener('change', event => {
    if (event.matches && started && assetsReady) finish();
  });
  addEventListener('zoo:theme-change', () => {
    if (!started || done || revealed) return;
    cancelAnimationFrame(frame);
    frame = 0;
    scene.style.opacity = '';
    scene.querySelectorAll('.arena-entry-portal,.arena-entry-curtain').forEach(layer => { layer.style.transform = ''; layer.style.opacity = ''; });
    scene.querySelector('.arena-entry-caption').style.opacity = '';
    void load();
  });
  // Remembered identities restore directly to the lobby or room. Wait for that
  // initial screen instead of briefly painting a disposable identity form.
  Promise.resolve(window.ZOO_ARENA_BOOTSTRAP).catch(() => {}).then(() => {
    screenReady = true;
    enter();
  });
})();
