/** The forest-to-clouds hero: scroll drives the portal zoom, curtains and the arc of animal cards; the pointer adds parallax.
 * It moves already-rendered elements every frame, so it works on the DOM directly and never re-renders them. */

export function startScene(scene: HTMLElement) {
  const $ = <T extends HTMLElement>(selector: string) => scene.querySelector<T>(selector);
  const viewport = $('.scene-viewport');
  const world = $('.scene-world');
  const clouds = $('.scene-clouds');
  const portal = $('.scene-portal');
  const left = $('.scene-curtain-left');
  const right = $('.scene-curtain-right');
  const forestUI = $('.forest-ui');
  const cloudUI = $('.cloud-ui');
  const slider = $('.sky-slider');
  const controls = $('.cloud-controls');
  const cue = $<HTMLAnchorElement>('.scene-scroll-cue');
  const note = $('.scene-note');
  const label = $('.scene-stage-label');
  const previous = document.getElementById('sky-previous') as HTMLButtonElement | null;
  const next = document.getElementById('sky-next') as HTMLButtonElement | null;
  const count = document.getElementById('sky-current');
  if (!viewport || !world || !clouds || !portal || !left || !right || !forestUI || !cloudUI || !slider || !controls || !cue || !note
    || !label || !previous || !next || !count) return;
  const navigation = document.querySelector<HTMLElement>('.topbar[data-scene-navigation]');
  const progressBars = scene.querySelectorAll<HTMLElement>('.scene-progress i');
  const cards = [...slider.querySelectorAll<HTMLElement>('.sky-card')];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const narrow = matchMedia('(max-width: 760px)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const loading = () => document.documentElement.classList.contains('homepage-loading');
  let scrollProgress = 0;
  let sceneTravel = 1;
  let viewportWidth = innerWidth;
  let viewportHeight = innerHeight;
  let arcCardWidth = 180;
  let arcCardHeight = 232;
  let arcBottom = 74;
  let rawX = 0;
  let rawY = 0;
  let smX = 0;
  let smY = 0;
  let frame = 0;
  let inView = true;
  let entranceStarted = false;
  let entranceDone = false;
  let curtainsOpen = false;
  let manualIndex: number | null = null;
  let currentIndex = 0;
  let browseTimer = 0;
  const timers: number[] = [];
  const requestRender = () => {
    if (!frame) frame = requestAnimationFrame(render);
  };
  function updateNavigation() {
    if (!navigation) return;
    // The last animal completes its centered pause before the sticky cloud scene releases.
    // Reveal navigation only once that whole scene starts moving up.
    const visible = entranceStarted && !loading() && scene.getBoundingClientRect().bottom < viewport!.offsetHeight - 1;
    navigation.dataset.sceneNavigation = visible ? 'shown' : 'hidden';
    makeAvailable(navigation, visible);
  }
  function readScroll(resetManual = true) {
    updateNavigation();
    if (!entranceStarted) {
      scrollProgress = 0;
      requestRender();
      return;
    }
    scrollProgress = clamp((scrollY - scene.offsetTop) / sceneTravel);
    if (scrollProgress > 0.08 && !entranceDone) {
      curtainsOpen = entranceDone = true;
      left!.style.transition = right!.style.transition = 'none';
    }
    if (resetManual) {
      manualIndex = null;
      slider!.classList.remove('is-browsing');
      clearTimeout(browseTimer);
    }
    document.body.classList.toggle('scene-ended', scene.getBoundingClientRect().bottom <= 74);
    requestRender();
  }
  function measure() {
    sceneTravel = Math.max(1, scene.offsetHeight - viewport!.offsetHeight);
    viewportWidth = viewport!.clientWidth;
    viewportHeight = viewport!.clientHeight;
    arcCardWidth = cards[0]?.offsetWidth || 180;
    arcCardHeight = cards[0]?.offsetHeight || 232;
    arcBottom = parseFloat(getComputedStyle(slider!).bottom) || 0;
    readScroll(false);
  }
  function positionArc(progress: number, opacity: number) {
    const mobile = narrow.matches;
    const radius = mobile ? 980 : 1600;
    const spacing = ((arcCardWidth + (mobile ? 18 : 22)) / radius) * 180 / Math.PI;
    const preferredCenter = viewportHeight < 580 ? viewportHeight * 0.63
      : Math.max(viewportHeight * 0.56, (mobile ? 290 : 300) + arcCardHeight / 2);
    const godCard = scene.querySelector<HTMLElement>('.sky-god-card');
    const godSpace = godCard ? controls!.offsetTop - 16 - godCard.offsetHeight - 24 - arcCardHeight / 2 : preferredCenter;
    const centerY = Math.min(preferredCenter, godSpace);
    const yOffset = viewportHeight - arcBottom - centerY - arcCardHeight / 2;
    // The first animal stays centered through the reveal; the last animal stays centered before leaving.
    const scrollIndex = lerp(0, cards.length - 1, clamp((progress - 0.35) / 0.55));
    const active = manualIndex ?? scrollIndex;
    currentIndex = Math.round(active);
    cards.forEach((card, index) => {
      const degrees = (index - active) * spacing;
      const radians = degrees * Math.PI / 180;
      const x = Math.sin(radians) * radius;
      const y = radius - Math.cos(radians) * radius;
      const available = opacity > 0.25 && Math.abs(x) < viewportWidth / 2 - arcCardWidth / 3 && Math.abs(degrees) < 60;
      card.style.left = `calc(50% + ${x.toFixed(2)}px - ${arcCardWidth / 2}px)`;
      card.style.bottom = `${(yOffset - y).toFixed(2)}px`;
      card.style.transform = `rotate(${degrees.toFixed(2)}deg)`;
      card.style.visibility = Math.abs(degrees) > 82 ? 'hidden' : 'visible';
      card.style.pointerEvents = available ? 'auto' : 'none';
      card.tabIndex = -1;
      makeAvailable(card, available);
    });
    count!.textContent = `${String(currentIndex + 1).padStart(2, '0')} / ${cards.length}`;
    previous!.disabled = currentIndex <= 0;
    next!.disabled = currentIndex >= cards.length - 1;
  }
  function renderStill() {
    viewport!.classList.remove('is-cloud');
    world!.style.transform = 'none';
    world!.style.setProperty('--cloud-blur', '0px');
    clouds!.style.filter = 'none';
    portal!.style.transform = 'none';
    portal!.style.opacity = '1';
    forestUI!.style.opacity = '1';
    makeAvailable(forestUI!, true);
    for (const element of [cloudUI!, slider!, controls!]) {
      element.style.opacity = '0';
      makeAvailable(element, false);
    }
    cue!.href = '#draft';
    cue!.setAttribute('aria-label', '向下阅读规则');
    cue!.inert = false;
    cue!.style.opacity = note!.style.opacity = '1';
    cue!.querySelector('span')!.textContent = '向下阅读规则';
  }
  function render() {
    frame = 0;
    if (reduced.matches) {
      renderStill();
      return;
    }
    const progress = scrollProgress;
    cue!.href = '#sky-collection';
    cue!.setAttribute('aria-label', '滚动进入云端角色');
    cue!.querySelector('span')!.textContent = '滚动 · 进入云端';
    const entrance = clamp(progress / 0.30);
    const eased = easeInOut(entrance);
    smX = lerp(smX, rawX, 0.07);
    smY = lerp(smY, rawY, 0.07);
    const night = document.documentElement.dataset.theme === 'dark';
    world!.style.transform = `translate(${-smX * 6}px,${-smY * 6}px) scale(${lerp(1, night ? 1.045 : 1.18, eased)})`;
    clouds!.style.transform = `translate(${-smX * 9}px,${-smY * 9 * 0.4}px) scale(${lerp(1, night ? 1.025 : 1.4, eased)})`;
    clouds!.style.opacity = String(clamp(0.75 + (entrance / 0.05) * 0.25, 0.75, 1));
    portal!.style.transform = `translate(${-smX * 7}px,${-smY * 7}px) scale(${lerp(1, 7.5, eased)})`;
    portal!.style.opacity = String(entrance < 0.65 ? 1 : clamp(1 - (entrance - 0.65) / 0.20));
    const leftOpen = curtainsOpen ? -62 : 0;
    const rightOpen = curtainsOpen ? 62 : 0;
    const lift = `translateY(${-smY * 14 * 0.3}px) scale(${lerp(1, 1.3, eased)})`;
    left!.style.transform = entranceDone ? `translateX(${leftOpen - lerp(0, 150, eased) - smX * 14}%) ${lift}` : `translateX(${leftOpen}%)`;
    right!.style.transform = entranceDone ? `translateX(${rightOpen + lerp(0, 150, eased) - smX * 14}%) ${lift}`
      : `translateX(${rightOpen}%)`;
    const forestOpacity = clamp(1 - entrance / 0.22);
    const cloudOpacity = clamp((entrance - 0.68) / 0.16);
    world!.style.setProperty('--cloud-blur', `${(cloudOpacity * (narrow.matches ? 2.5 : 3.5)).toFixed(2)}px`);
    clouds!.style.filter = 'none';
    viewport!.classList.toggle('is-cloud', cloudOpacity > 0.1);
    forestUI!.style.opacity = String(forestOpacity);
    cloudUI!.style.opacity = String(cloudOpacity);
    slider!.style.opacity = String(cloudOpacity);
    controls!.style.opacity = String(cloudOpacity);
    cue!.style.opacity = String(forestOpacity);
    note!.style.opacity = String(1 - cloudOpacity);
    makeAvailable(forestUI!, forestOpacity > 0.25);
    makeAvailable(cloudUI!, cloudOpacity > 0.25);
    makeAvailable(controls!, cloudOpacity > 0.25);
    cue!.inert = forestOpacity <= 0.25;
    makeAvailable(slider!, cloudOpacity > 0.25);
    label!.textContent = entrance < 0.65 ? '密林' : '云端';
    progressBars[0]?.style.setProperty('--fill', String(clamp(entrance / 0.85)));
    progressBars[1]?.style.setProperty('--fill', String(clamp((progress - 0.35) / 0.55)));
    positionArc(progress, cloudOpacity);
    if (inView && (Math.abs(rawX - smX) > 0.002 || Math.abs(rawY - smY) > 0.002)) requestRender();
  }
  function advance(direction: number) {
    slider!.classList.add('is-browsing');
    clearTimeout(browseTimer);
    manualIndex = clamp(currentIndex + direction, 0, cards.length - 1);
    requestRender();
    browseTimer = window.setTimeout(() => slider!.classList.remove('is-browsing'), 440);
  }
  previous.addEventListener('click', () => advance(-1));
  next.addEventListener('click', () => advance(1));
  controls.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    advance(event.key === 'ArrowLeft' ? -1 : 1);
  });
  cue.addEventListener('click', event => {
    if (reduced.matches) return;
    event.preventDefault();
    scrollTo({ top: scene.offsetTop + sceneTravel * 0.29, behavior: 'smooth' });
  });
  addEventListener('scroll', () => readScroll(), { passive: true });
  addEventListener('resize', measure, { passive: true });
  addEventListener('zoo:theme-change', requestRender);
  viewport.addEventListener('pointermove', event => {
    if (!finePointer.matches || reduced.matches || !inView) return;
    const rect = viewport.getBoundingClientRect();
    rawX = (event.clientX / viewportWidth - 0.5) * 2;
    rawY = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    requestRender();
  });
  viewport.addEventListener('pointerleave', () => {
    rawX = rawY = 0;
    requestRender();
  });
  const observer = new IntersectionObserver(entries => {
    inView = entries[0].isIntersecting;
    if (inView) requestRender();
  });
  observer.observe(viewport);
  reduced.addEventListener('change', measure);
  narrow.addEventListener('change', measure);
  function startEntrance() {
    if (entranceStarted) return;
    entranceStarted = true;
    if (reduced.matches) {
      curtainsOpen = entranceDone = true;
      left!.style.transition = right!.style.transition = 'none';
    } else {
      left!.style.transition = right!.style.transition = 'transform 1.8s cubic-bezier(.16,1,.3,1)';
      timers.push(window.setTimeout(() => {
        curtainsOpen = true;
        requestRender();
      }, 100));
      timers.push(window.setTimeout(() => {
        entranceDone = true;
        left!.style.transition = right!.style.transition = 'none';
        requestRender();
      }, 2200));
    }
    measure();
  }
  if (loading()) addEventListener('homepage:ready', startEntrance, { once: true });
  else startEntrance();
  measure();
  addEventListener('pagehide', () => {
    timers.forEach(clearTimeout);
    clearTimeout(browseTimer);
    observer.disconnect();
    if (frame) cancelAnimationFrame(frame);
  });
}

const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (t: number) => t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;

function makeAvailable(element: HTMLElement, available: boolean) {
  element.inert = !available;
  element.setAttribute('aria-hidden', String(!available));
}
