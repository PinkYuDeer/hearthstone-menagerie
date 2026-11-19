/* The old forest entry: the document paints the forest loader at once; the room renders beneath it.
   When the first screen is ready the curtains part (if their pictures arrived in time) or the loader simply fades. */
export interface EntryOptions {
  /** How long a ready screen waits for the forest pictures before skipping the curtain animation. */
  pictureWaitMs?: number;
  /** When the skip button appears for a slow first screen. */
  skipAfterMs?: number;
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const ease = (value: number) => value < .5 ? 2 * value * value : 1 - ((-2 * value + 2) ** 2) / 2;
const curtainMs = 1200;

function decoded(image: HTMLImageElement): Promise<void> {
  if (image.complete && image.naturalWidth) return image.decode?.().catch(() => undefined) ?? Promise.resolve();
  return new Promise((resolve, reject) => {
    image.addEventListener('load', () => resolve(image.decode?.().catch(() => undefined)), { once: true });
    image.addEventListener('error', () => reject(new Error('入口图片加载失败')), { once: true });
  });
}

/** Resolves once the app shows something other than its own loading placeholder. */
function screenReady(app: HTMLElement): Promise<void> {
  const shown = () => [...app.children].some(child => child.getAttribute('data-screen') !== 'loading');
  if (shown()) return Promise.resolve();
  return new Promise(resolve => {
    const observer = new MutationObserver(() => {
      if (!shown()) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(app, { childList: true });
  });
}

export function startArenaEntry(options: EntryOptions = {}) {
  const body = document.body;
  const loader = document.querySelector<HTMLElement>('.arena-loader');
  const scene = document.querySelector<HTMLElement>('.arena-entry-scene');
  const app = document.getElementById('room-app');
  if (!loader || !scene || !app) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const caption = loader.querySelector<HTMLElement>('[data-entry-caption]');
  const progress = loader.querySelector<HTMLProgressElement>('progress');
  const percent = loader.querySelector<HTMLElement>('[data-entry-percent]');
  const skip = loader.querySelector<HTMLButtonElement>('[data-entry-skip]');
  let done = false;
  let frame = 0;
  const timers: ReturnType<typeof setTimeout>[] = [];
  function finish() {
    if (done) return;
    done = true;
    window.cancelAnimationFrame(frame);
    timers.forEach(clearTimeout);
    loader?.setAttribute('aria-busy', 'false');
    body.dataset.arenaEntry = 'ready';
  }
  if (reduced) return finish();
  const images = [...scene.querySelectorAll('img')];
  let count = 0;
  const report = () => {
    const value = Math.round(++count / Math.max(1, images.length) * 100);
    if (progress) progress.value = value;
    if (percent) percent.textContent = `${value}%`;
  };
  const pictures = Promise.all(images.map(image => decoded(image).then(report)));
  pictures.catch(() => undefined);
  skip?.addEventListener('click', finish);
  timers.push(setTimeout(() => {
    if (skip) skip.hidden = false;
  }, options.skipAfterMs ?? 4000));
  function play() {
    const [portal, left, right] = ['.arena-entry-portal', '.arena-entry-curtain-left', '.arena-entry-curtain-right']
      .map(selector => scene?.querySelector<HTMLElement>(selector));
    const words = scene?.querySelector<HTMLElement>('.arena-entry-caption');
    if (!portal || !left || !right || !scene) return finish();
    body.dataset.arenaEntry = 'forest';
    let origin: number | undefined;
    const animate = (now: number) => {
      if (done) return;
      origin ??= now;
      const progressed = clamp((now - origin) / curtainMs);
      const depth = ease(progressed);
      portal.style.transform = `scale(${1 + 6.5 * depth})`;
      portal.style.opacity = String(1 - clamp((progressed - .6) / .25));
      const opening = 62 * ease(clamp(progressed / .35)) + 150 * depth;
      left.style.transform = `translateX(${-opening}%) scale(${1 + .3 * depth})`;
      right.style.transform = `translateX(${opening}%) scale(${1 + .3 * depth})`;
      if (words) words.style.opacity = String(1 - clamp(progressed / .5));
      scene.style.opacity = String(1 - clamp((progressed - .85) / .15));
      if (progressed === 1) finish();
      else frame = window.requestAnimationFrame(animate);
    };
    frame = window.requestAnimationFrame(animate);
  }
  void screenReady(app).then(() => Promise.race([
    pictures.then(() => true, () => false),
    new Promise<boolean>(resolve => timers.push(setTimeout(() => resolve(false), options.pictureWaitMs ?? 1200))),
  ])).then(arrived => {
    if (done) return;
    if (caption) caption.textContent = arrived ? '一切就绪，即将穿过森林。' : '云端就在前方。';
    if (arrived) play();
    else finish();
  });
}
