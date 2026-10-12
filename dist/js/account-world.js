(() => {
  'use strict';
  const body = document.body;
  if (!body?.classList.contains('account-body')) return;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const motionAllowed = () => finePointer.matches && !reducedMotion.matches && !document.hidden;
  let targetX = 0, targetY = 0, pointerX = 0, pointerY = 0;
  let frame = 0, previousTime = 0;
  const paint = () => {
    body.style.setProperty('--account-pointer-x', pointerX.toFixed(4));
    body.style.setProperty('--account-pointer-y', pointerY.toFixed(4));
  };
  const reset = () => {
    cancelAnimationFrame(frame);
    frame = previousTime = 0;
    targetX = targetY = pointerX = pointerY = 0;
    paint();
  };
  const render = now => {
    frame = 0;
    if (!motionAllowed()) { reset(); return; }
    const elapsed = previousTime ? Math.min(64, now - previousTime) : 1000 / 60;
    const easing = 1 - Math.pow(.91, elapsed / (1000 / 60));
    previousTime = now;
    pointerX += (targetX - pointerX) * easing;
    pointerY += (targetY - pointerY) * easing;
    const settled = Math.abs(targetX - pointerX) < .001 && Math.abs(targetY - pointerY) < .001;
    if (settled) { pointerX = targetX; pointerY = targetY; previousTime = 0; }
    paint();
    if (!settled) frame = requestAnimationFrame(render);
  };
  const requestFrame = () => {
    if (motionAllowed() && !frame) frame = requestAnimationFrame(render);
  };
  const center = () => {
    targetX = targetY = 0;
    if (motionAllowed()) requestFrame();
    else reset();
  };
  const move = event => {
    if (event.pointerType !== 'mouse' || !motionAllowed()) return;
    targetX = Math.max(-1, Math.min(1, (event.clientX / Math.max(1, innerWidth) - .5) * 2));
    targetY = Math.max(-1, Math.min(1, (event.clientY / Math.max(1, innerHeight) - .5) * 2));
    requestFrame();
  };
  const updateMotion = () => { if (!motionAllowed()) reset(); };
  addEventListener('pointermove', move, { passive: true });
  document.documentElement.addEventListener('pointerleave', center);
  addEventListener('pointercancel', center);
  addEventListener('blur', reset);
  addEventListener('resize', center, { passive: true });
  addEventListener('pagehide', reset);
  document.addEventListener('visibilitychange', updateMotion);
  reducedMotion.addEventListener('change', updateMotion);
  finePointer.addEventListener('change', updateMotion);
})();
