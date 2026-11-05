(() => {
  'use strict';
  const app = document.getElementById('app');
  const body = document.body;
  if (!app || !body.classList.contains('arena-body')) return;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const motionAllowed = () => finePointer.matches && !reducedMotion.matches && !document.hidden;
  let targetX = 0, targetY = 0, pointerX = 0, pointerY = 0;
  let pointerFrame = 0, previousFrameTime = 0;
  const paintPointer = () => {
    body.style.setProperty('--arena-pointer-x', pointerX.toFixed(4));
    body.style.setProperty('--arena-pointer-y', pointerY.toFixed(4));
  };
  const resetPointer = () => {
    cancelAnimationFrame(pointerFrame);
    pointerFrame = previousFrameTime = 0;
    targetX = targetY = pointerX = pointerY = 0;
    paintPointer();
  };
  const renderPointer = now => {
    pointerFrame = 0;
    if (!motionAllowed()) { resetPointer(); return; }
    // Preserve the same soft response across 60 Hz and higher refresh rates.
    const elapsed = previousFrameTime ? Math.min(64, now - previousFrameTime) : 1000 / 60;
    const easing = 1 - Math.pow(.93, elapsed / (1000 / 60));
    previousFrameTime = now;
    pointerX += (targetX - pointerX) * easing;
    pointerY += (targetY - pointerY) * easing;
    const settled = Math.abs(targetX - pointerX) < .001 && Math.abs(targetY - pointerY) < .001;
    if (settled) { pointerX = targetX; pointerY = targetY; previousFrameTime = 0; }
    paintPointer();
    if (!settled) pointerFrame = requestAnimationFrame(renderPointer);
  };
  const requestPointerFrame = () => {
    if (motionAllowed() && !pointerFrame) pointerFrame = requestAnimationFrame(renderPointer);
  };
  const centerPointer = () => {
    targetX = targetY = 0;
    requestPointerFrame();
  };
  const movePointer = event => {
    if (event.pointerType !== 'mouse' || !motionAllowed()) return;
    targetX = Math.max(-1, Math.min(1, (event.clientX / Math.max(1, innerWidth) - .5) * 2));
    targetY = Math.max(-1, Math.min(1, (event.clientY / Math.max(1, innerHeight) - .5) * 2));
    requestPointerFrame();
  };
  const updateMotion = () => { if (!motionAllowed()) resetPointer(); };
  addEventListener('pointermove', movePointer, { passive: true });
  document.documentElement.addEventListener('pointerleave', centerPointer);
  addEventListener('pointercancel', centerPointer);
  addEventListener('blur', centerPointer);
  addEventListener('resize', centerPointer, { passive: true });
  document.addEventListener('visibilitychange', updateMotion);
  reducedMotion.addEventListener('change', updateMotion);
  finePointer.addEventListener('change', updateMotion);

  let currentLayer = null;
  const screenLayer = () => {
    for (const screen of app.children) {
      if (screen.classList.contains('entry-screen')) return 'identity';
      if (screen.classList.contains('hall-screen')) return 'hall';
      if (screen.classList.contains('room-screen')) return 'room';
    }
    return null;
  };
  const updateLayer = () => {
    const nextLayer = screenLayer();
    // A room render can replace the whole screen without moving the camera.
    if (!nextLayer || nextLayer === currentLayer) return;
    const firstScreen = currentLayer === null;
    currentLayer = nextLayer;
    body.dataset.arenaLayer = nextLayer;
    if (firstScreen) {
      // Paint the initial camera position before enabling subsequent travel.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        body.dataset.arenaWorldReady = '';
      }));
    }
  };

  const observer = new MutationObserver(updateLayer);
  observer.observe(app, { childList: true });
  updateLayer();
  addEventListener('pagehide', () => { resetPointer(); observer.disconnect(); });
  addEventListener('pageshow', () => { observer.observe(app, { childList: true }); updateLayer(); });
})();
