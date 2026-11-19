/** Keep the god card under the centered animal of the arc and cut a halo window in the cloud layer around its question mark.
 * It follows the scene's own inline styles, so it re-measures whenever the slider is restyled, scrolled or resized. */
export function startGodLight(scene: HTMLElement) {
  const viewport = scene.querySelector<HTMLElement>('.scene-viewport');
  const slider = scene.querySelector<HTMLElement>('.sky-slider');
  const clouds = scene.querySelector<HTMLElement>('.scene-clouds');
  const position = scene.querySelector<HTMLElement>('.sky-god-position');
  const aura = scene.querySelector<HTMLElement>('.sky-god-aura');
  const card = position?.querySelector<HTMLElement>('.sky-god-card');
  const controls = scene.querySelector<HTMLElement>('.cloud-controls');
  if (!viewport || !slider || !position || !aura || !card || !controls) return;
  let frame = 0;
  const setVar = (element: HTMLElement, name: string, value: string) => element.style.setProperty(name, value);
  function lightClouds(cloudLayer: HTMLElement, cardBox: DOMRect) {
    const cloudBox = cloudLayer.getBoundingClientRect();
    const x = (value: number) => `${(value - cloudBox.left) / cloudBox.width * 100}%`;
    const y = (value: number) => `${(value - cloudBox.top) / cloudBox.height * 100}%`;
    setVar(cloudLayer, '--god-cloud-light-x', x(cardBox.left + cardBox.width / 2));
    setVar(cloudLayer, '--god-cloud-light-y', y(cardBox.top + cardBox.height * 0.88));
    // Double the broad cloud light's reach while retaining the subdued halo.
    setVar(cloudLayer, '--god-cloud-light-width', `${cardBox.width * 1.8 * 3 / cloudBox.width * 100}%`);
    setVar(cloudLayer, '--god-cloud-light-height', `${cardBox.height * 1.65 * 3 / cloudBox.height * 100}%`);
    const iconBox = card!.querySelector('.sky-god-turn')!.getBoundingClientRect();
    const questionX = iconBox.left + iconBox.width / 2;
    // The SVG's question mark and halo are centered at (128, 124) in 256px.
    const questionY = iconBox.top + iconBox.height / 2 - (iconBox.height - 10) / 64;
    const cloudScale = cloudBox.width / cloudLayer.offsetWidth;
    // Bound the complete fade near the lettering, rather than extending a hole.
    const circleRadius = card!.querySelector('small')!.getBoundingClientRect().bottom + 16 - questionY;
    // A pixel radius stays circular despite the cloud layer's wide aspect ratio.
    setVar(cloudLayer, '--god-window-x', x(questionX));
    setVar(cloudLayer, '--god-window-y', y(questionY));
    setVar(cloudLayer, '--god-window-radius', `${circleRadius / cloudScale}px`);
    const titleTop = card!.querySelector('strong')!.getBoundingClientRect().top;
    const feather = cardBox.width * 0.18;
    setVar(cloudLayer, '--god-side-left-outer', x(cardBox.left - feather));
    setVar(cloudLayer, '--god-side-left-edge', x(cardBox.left));
    setVar(cloudLayer, '--god-side-left-inner', x(cardBox.left + feather * 0.6));
    setVar(cloudLayer, '--god-side-right-inner', x(cardBox.right - feather * 0.6));
    setVar(cloudLayer, '--god-side-right-edge', x(cardBox.right));
    setVar(cloudLayer, '--god-side-right-outer', x(cardBox.right + feather));
    setVar(cloudLayer, '--god-side-top', y(cardBox.top - feather));
    setVar(cloudLayer, '--god-side-top-solid', y(cardBox.top + feather));
    setVar(cloudLayer, '--god-side-bottom-solid', y(questionY));
    setVar(cloudLayer, '--god-side-bottom', y(titleTop - 8));
    cloudLayer.classList.add('has-god-window');
  }
  function update() {
    frame = 0;
    const opacity = Number(slider!.style.opacity) || 0;
    const available = opacity > 0.25 && !slider!.inert;
    position!.style.opacity = String(opacity);
    aura!.style.opacity = available ? String(opacity) : '0';
    position!.setAttribute('aria-hidden', String(!available));
    position!.inert = !available;
    card!.tabIndex = available ? 0 : -1;
    if (!available) {
      clouds?.classList.remove('has-god-window');
      return;
    }
    const viewportBox = viewport!.getBoundingClientRect();
    const middle = viewportBox.left + viewportBox.width / 2;
    let central: DOMRect | null = null;
    let distance = Infinity;
    for (const animal of slider!.querySelectorAll<HTMLElement>('.sky-card')) {
      if (animal.style.visibility === 'hidden') continue;
      const box = animal.getBoundingClientRect();
      const offset = Math.abs(box.left + box.width / 2 - middle);
      if (offset < distance) {
        distance = offset;
        central = box;
      }
    }
    if (!central) return;
    const space = Math.min(viewportBox.bottom - 16, controls!.getBoundingClientRect().top - 16);
    // Keep a visible gap below the arc and clear the animal browsing controls.
    const top = Math.min(central.bottom + 24, space - card!.offsetHeight);
    setVar(position!, '--sky-god-top', `${top - viewportBox.top}px`);
    const cardBox = card!.getBoundingClientRect();
    setVar(aura!, '--god-aura-top', `${cardBox.top + cardBox.height * 0.52 - viewportBox.top}px`);
    setVar(aura!, '--god-aura-width', `${cardBox.width * 1.8}px`);
    setVar(aura!, '--god-aura-height', `${cardBox.height * 1.65}px`);
    if (clouds) lightClouds(clouds, cardBox);
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  const observer = new MutationObserver(schedule);
  observer.observe(slider, { attributes: true, attributeFilter: ['style', 'aria-hidden', 'class'] });
  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', schedule, { passive: true });
  addEventListener('homepage:ready', schedule);
  controls.addEventListener('click', schedule);
  schedule();
  addEventListener('pagehide', () => {
    observer.disconnect();
    if (frame) cancelAnimationFrame(frame);
  });
}
