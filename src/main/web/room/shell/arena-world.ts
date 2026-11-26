/* The old cloud world: one sky behind the hall and every room phase. The camera moves closer when a room opens,
   and a fine pointer drifts the three layers apart (parallax). Touch, hidden pages and reduced motion keep it still. */
export type Layer = 'hall' | 'room';

function layerOf(app: HTMLElement): Layer | null {
  if (app.querySelector('.room-shell')) return 'room';
  if (app.querySelector('.arena-hall, .demo-panel, .tutorial-chooser')) return 'hall';
  return null;
}

export function startArenaWorld() {
  const body = document.body;
  const app = document.getElementById('room-app');
  if (!app || !body.classList.contains('arena-body')) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const fine = window.matchMedia?.('(hover: hover) and (pointer: fine)');
  const allowed = () => fine?.matches === true && reduced?.matches !== true && !document.hidden;
  let targetX = 0;
  let targetY = 0;
  let pointerX = 0;
  let pointerY = 0;
  let frame = 0;
  let previous = 0;
  const paint = () => {
    body.style.setProperty('--arena-pointer-x', pointerX.toFixed(4));
    body.style.setProperty('--arena-pointer-y', pointerY.toFixed(4));
  };
  const reset = () => {
    window.cancelAnimationFrame(frame);
    frame = 0;
    previous = 0;
    targetX = targetY = pointerX = pointerY = 0;
    paint();
  };
  const render = (now: number) => {
    frame = 0;
    if (!allowed()) return reset();
    // The same soft response at 60 Hz and at higher refresh rates.
    const elapsed = previous ? Math.min(64, now - previous) : 1000 / 60;
    const easing = 1 - Math.pow(.93, elapsed / (1000 / 60));
    previous = now;
    pointerX += (targetX - pointerX) * easing;
    pointerY += (targetY - pointerY) * easing;
    const settled = Math.abs(targetX - pointerX) < .001 && Math.abs(targetY - pointerY) < .001;
    if (settled) {
      pointerX = targetX;
      pointerY = targetY;
      previous = 0;
    }
    paint();
    if (!settled) frame = window.requestAnimationFrame(render);
  };
  const request = () => {
    if (allowed() && !frame) frame = window.requestAnimationFrame(render);
  };
  const center = () => {
    targetX = targetY = 0;
    request();
  };
  window.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !allowed()) return;
    targetX = Math.max(-1, Math.min(1, (event.clientX / Math.max(1, window.innerWidth) - .5) * 2));
    targetY = Math.max(-1, Math.min(1, (event.clientY / Math.max(1, window.innerHeight) - .5) * 2));
    request();
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', center);
  window.addEventListener('blur', center);
  window.addEventListener('resize', center, { passive: true });
  const still = () => {
    if (!allowed()) reset();
  };
  document.addEventListener('visibilitychange', still);
  reduced?.addEventListener?.('change', still);
  fine?.addEventListener?.('change', still);
  let current: Layer | null = null;
  const update = () => {
    const next = layerOf(app);
    if (!next || next === current) return;
    const first = current === null;
    current = next;
    body.dataset.arenaLayer = next;
    // Paint the first camera position before enabling travel, so a page never opens with a pan.
    if (first) window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      body.dataset.arenaWorldReady = '';
    }));
  };
  new MutationObserver(update).observe(app, { childList: true, subtree: true });
  update();
}
