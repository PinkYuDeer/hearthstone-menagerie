import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Role } from '../shared/catalog';
import { animalHref, entryIndex } from '../shared/catalog';
import { useSite } from '../shared/site';
import { chineseCount } from './content';
import { themeAssets, type CloudPictures } from './shared-scripts';

const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (t: number) => t < .5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
const fallbackClouds: CloudPictures = {
  backdrop: '/assets/backgrounds/cloud-reference-expanded-v3.webp', foreground: '/assets/backgrounds/cloud-reference-pink.jpg',
};

function cloudPictures(): CloudPictures {
  const assets = themeAssets();
  return assets ? assets.manifest[assets.currentTheme()] : fallbackClouds;
}

function SkyCard({ role, first }: { role: Role; first: boolean }) {
  const { photos } = useSite();
  const photo = photos.get(role.id);
  return <article class="sky-card" data-animal={String(role.id)} aria-label={`${role.name}：${role.skill}，查看动物详情与历史`}
    onClick={event => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest('a,.credit-feedback-button') && !window.getSelection?.()?.toString()) location.assign(animalHref(role.id));
    }}>
    <a class="sky-detail-link" href={animalHref(role.id)} aria-label={`${role.name}：${role.skill}，进入动物图鉴`}>
      <span class="sky-card-index">{entryIndex(role)}</span>
      <span class="sky-turn" aria-hidden="true">
        <span class="sky-face sky-front">{photo
          ? <img class="sky-portrait" alt="" src={first ? '/' + photo.src : undefined}
            data-src={first ? undefined : '/' + photo.src} width={112} height={112} decoding="async"
            style={photo.position ? { objectPosition: photo.position } : undefined} />
          : <span class="sky-portrait sky-portrait-emoji" aria-hidden="true">{role.emoji || '✦'}</span>}</span>
        <span class="sky-face sky-back"><b>{role.effect}</b><span>{role.when}</span></span>
      </span>
      <strong>{role.name}</strong><small>{role.skill}</small>
    </a>
  </article>;
}

function GodCard() {
  return <div class="sky-god-position" aria-hidden="true" inert>
    <a class="sky-god-card" href="#god-role" aria-label="上帝：共生，查看裁判专属角色规则">
      <span class="sky-card-index sky-god-index">GOD</span>
      <span class="sky-turn sky-god-turn" aria-hidden="true">
        <span class="sky-face sky-front sky-god-face"><img class="sky-portrait" src="/assets/icons/god-question.svg"
          width={144} height={144}
          alt="圣光环中的金色问号，代表上帝可以借用的动物能力" decoding="async" /></span>
        <span class="sky-face sky-back sky-god-face sky-god-back"><b>借用技能<br />共享积分</b><span>裁判专属 · 共生</span></span>
      </span>
      <strong>上帝</strong><small>共生</small>
    </a>
  </div>;
}

/** Hold the god card below the centred animal and light a window in the cloud layer around it. */
function placeGod(viewport: HTMLElement, slider: HTMLElement, clouds: HTMLElement) {
  const position = viewport.querySelector<HTMLElement>('.sky-god-position');
  const aura = viewport.querySelector<HTMLElement>('.sky-god-aura');
  const card = position?.querySelector<HTMLElement>('.sky-god-card');
  const controls = viewport.querySelector<HTMLElement>('.cloud-controls');
  if (!position || !aura || !card || !controls) return;
  const opacity = Number(slider.style.opacity) || 0;
  const available = opacity > .25 && !slider.inert;
  position.style.opacity = String(opacity);
  aura.style.opacity = available ? String(opacity) : '0';
  position.setAttribute('aria-hidden', String(!available));
  position.inert = !available;
  card.tabIndex = available ? 0 : -1;
  if (!available) return clouds.classList.remove('has-god-window');
  const box = viewport.getBoundingClientRect();
  const middle = box.left + box.width / 2;
  let central: DOMRect | null = null;
  let distance = Infinity;
  for (const animal of slider.querySelectorAll<HTMLElement>('.sky-card')) {
    if (animal.style.visibility === 'hidden') continue;
    const rect = animal.getBoundingClientRect();
    const offset = Math.abs(rect.left + rect.width / 2 - middle);
    if (offset < distance) {
      distance = offset;
      central = rect;
    }
  }
  if (!central) return;
  const space = Math.min(box.bottom - 16, controls.getBoundingClientRect().top - 16);
  // Keep a visible gap below the arc and clear the animal browsing controls.
  position.style.setProperty('--sky-god-top', `${Math.min(central.bottom + 24, space - card.offsetHeight) - box.top}px`);
  const cardBox = card.getBoundingClientRect();
  aura.style.setProperty('--god-aura-top', `${cardBox.top + cardBox.height * .52 - box.top}px`);
  aura.style.setProperty('--god-aura-width', `${cardBox.width * 1.8}px`);
  aura.style.setProperty('--god-aura-height', `${cardBox.height * 1.65}px`);
  const cloudBox = clouds.getBoundingClientRect();
  const x = (value: number) => `${(value - cloudBox.left) / cloudBox.width * 100}%`;
  const y = (value: number) => `${(value - cloudBox.top) / cloudBox.height * 100}%`;
  const set = (name: string, value: string) => clouds.style.setProperty(name, value);
  set('--god-cloud-light-x', x(cardBox.left + cardBox.width / 2));
  set('--god-cloud-light-y', y(cardBox.top + cardBox.height * .88));
  // Double the broad cloud light's reach while retaining the subdued halo.
  set('--god-cloud-light-width', `${cardBox.width * 1.8 * 3 / cloudBox.width * 100}%`);
  set('--god-cloud-light-height', `${cardBox.height * 1.65 * 3 / cloudBox.height * 100}%`);
  const icon = card.querySelector('.sky-god-turn')?.getBoundingClientRect();
  const caption = card.querySelector('small')?.getBoundingClientRect();
  const title = card.querySelector('strong')?.getBoundingClientRect();
  if (!icon || !caption || !title) return;
  // The SVG's question mark and halo are centred at (128, 124) in 256px.
  const questionY = icon.top + icon.height / 2 - (icon.height - 10) / 64;
  const cloudScale = cloudBox.width / clouds.offsetWidth;
  set('--god-window-x', x(icon.left + icon.width / 2));
  set('--god-window-y', y(questionY));
  // A pixel radius stays circular despite the cloud layer's wide aspect ratio.
  set('--god-window-radius', `${(caption.bottom + 16 - questionY) / cloudScale}px`);
  const feather = cardBox.width * .18;
  set('--god-side-left-outer', x(cardBox.left - feather));
  set('--god-side-left-edge', x(cardBox.left));
  set('--god-side-left-inner', x(cardBox.left + feather * .6));
  set('--god-side-right-inner', x(cardBox.right - feather * .6));
  set('--god-side-right-edge', x(cardBox.right));
  set('--god-side-right-outer', x(cardBox.right + feather));
  set('--god-side-top', y(cardBox.top - feather));
  set('--god-side-top-solid', y(cardBox.top + feather));
  set('--god-side-bottom-solid', y(questionY));
  set('--god-side-bottom', y(title.top - 8));
  clouds.classList.add('has-god-window');
}

/** The scroll-driven entrance: forest → curtains part → clouds, then the animals travel along an arc; reduced motion stays put. */
function useSceneMotion(scene: { current: HTMLElement | null }, count: number, entered: boolean) {
  useLayoutEffect(() => {
    const root = scene.current;
    const viewport = root?.querySelector<HTMLElement>('.scene-viewport');
    const part = (selector: string) => viewport?.querySelector<HTMLElement>(selector) ?? null;
    const [world, clouds, portal, left, right, forest, cloudUI, slider, controls, cue, note, label] = ['.scene-world', '.scene-clouds',
      '.scene-portal', '.scene-curtain-left', '.scene-curtain-right', '.forest-ui', '.cloud-ui', '.sky-slider', '.cloud-controls',
      '.scene-scroll-cue', '.scene-note', '.scene-stage-label'].map(part);
    const previous = part('#sky-previous') as HTMLButtonElement | null;
    const next = part('#sky-next') as HTMLButtonElement | null;
    const current = part('#sky-current');
    const bars = viewport ? [...viewport.querySelectorAll<HTMLElement>('.scene-progress i')] : [];
    if (!root || !viewport || !world || !clouds || !portal || !left || !right || !forest || !cloudUI || !slider || !controls || !cue
      || !note || !label || !previous || !next || !current) return;
    const navigation = document.querySelector<HTMLElement>('.topbar[data-scene-navigation]');
    // The script owns these texts; Preact leaves them empty.
    label.textContent ||= '密林';
    current.textContent ||= `01 / ${count}`;
    cue.querySelector('span')!.textContent ||= '滚动 · 进入云端';
    const cards = [...slider.querySelectorAll<HTMLElement>('.sky-card')];
    const media = (query: string) => window.matchMedia?.(query);
    const reduced = media('(prefers-reduced-motion: reduce)');
    const narrow = media('(max-width: 760px)');
    const fine = media('(hover: hover) and (pointer: fine)');
    let progress = 0;
    let travel = 1;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let cardWidth = 180;
    let cardHeight = 232;
    let arcBottom = 74;
    let rawX = 0;
    let rawY = 0;
    let smoothX = 0;
    let smoothY = 0;
    let frame = 0;
    let inView = true;
    let started = false;
    let entranceDone = false;
    let curtainsOpen = false;
    let manual: number | null = null;
    let index = 0;
    let browseTimer: ReturnType<typeof setTimeout> | undefined;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const available = (element: HTMLElement, on: boolean) => {
      element.inert = !on;
      element.setAttribute('aria-hidden', String(!on));
    };
    const request = () => {
      if (!frame) frame = window.requestAnimationFrame(render);
    };
    function updateNavigation() {
      if (!navigation) return;
      // The last animal pauses centred before the sticky cloud scene releases; show navigation once the whole scene moves up.
      const visible = started && root!.getBoundingClientRect().bottom < viewport!.offsetHeight - 1;
      navigation.dataset.sceneNavigation = visible ? 'shown' : 'hidden';
      available(navigation, visible);
    }
    function readScroll(resetManual = true) {
      updateNavigation();
      if (!started) {
        progress = 0;
        return request();
      }
      progress = clamp((window.scrollY - root!.offsetTop) / travel);
      if (progress > .08 && !entranceDone) {
        curtainsOpen = entranceDone = true;
        left!.style.transition = right!.style.transition = 'none';
      }
      if (resetManual) {
        manual = null;
        slider!.classList.remove('is-browsing');
        clearTimeout(browseTimer);
      }
      document.body.classList.toggle('scene-ended', root!.getBoundingClientRect().bottom <= 74);
      request();
    }
    function measure() {
      travel = Math.max(1, root!.offsetHeight - viewport!.offsetHeight);
      width = viewport!.clientWidth;
      height = viewport!.clientHeight;
      cardWidth = cards[0]?.offsetWidth || 180;
      cardHeight = cards[0]?.offsetHeight || 232;
      arcBottom = parseFloat(window.getComputedStyle(slider!).bottom) || 0;
      readScroll(false);
    }
    function arc(sp: number, opacity: number) {
      const mobile = narrow?.matches === true;
      const radius = mobile ? 980 : 1600;
      const spacing = ((cardWidth + (mobile ? 18 : 22)) / radius) * 180 / Math.PI;
      const preferred = height < 580 ? height * .63 : Math.max(height * .56, (mobile ? 290 : 300) + cardHeight / 2);
      const god = viewport!.querySelector<HTMLElement>('.sky-god-card');
      const godSpace = god ? controls!.offsetTop - 16 - god.offsetHeight - 24 - cardHeight / 2 : preferred;
      const offsetY = height - arcBottom - Math.min(preferred, godSpace) - cardHeight / 2;
      // The first animal stays centred through the reveal; the last stays centred before leaving.
      const active = manual ?? lerp(0, count - 1, clamp((sp - .35) / .55));
      index = Math.round(active);
      cards.forEach((card, i) => {
        const degrees = (i - active) * spacing;
        const radians = degrees * Math.PI / 180;
        const x = Math.sin(radians) * radius;
        const y = radius - Math.cos(radians) * radius;
        if (Math.abs(degrees) < 82 && Math.abs(x) < width / 2 + cardWidth * 2) {
          const portrait = card.querySelector<HTMLImageElement>('img[data-src]');
          if (portrait?.dataset.src) {
            portrait.src = portrait.dataset.src;
            delete portrait.dataset.src;
          }
        }
        const reachable = opacity > .25 && Math.abs(x) < width / 2 - cardWidth / 3 && Math.abs(degrees) < 60;
        card.style.left = `calc(50% + ${x.toFixed(2)}px - ${cardWidth / 2}px)`;
        card.style.bottom = `${(offsetY - y).toFixed(2)}px`;
        card.style.transform = `rotate(${degrees.toFixed(2)}deg)`;
        card.style.visibility = Math.abs(degrees) > 82 ? 'hidden' : 'visible';
        card.style.pointerEvents = reachable ? 'auto' : 'none';
        card.tabIndex = -1;
        available(card, reachable);
      });
      current!.textContent = `${String(index + 1).padStart(2, '0')} / ${count}`;
      previous!.disabled = index <= 0;
      next!.disabled = index >= count - 1;
    }
    function render() {
      frame = 0;
      if (reduced?.matches) {
        viewport!.classList.remove('is-cloud');
        world!.style.transform = 'none';
        world!.style.setProperty('--cloud-blur', '0px');
        clouds!.style.filter = 'none';
        portal!.style.transform = 'none';
        portal!.style.opacity = '1';
        forest!.style.opacity = '1';
        available(forest!, true);
        for (const element of [cloudUI!, slider!, controls!]) {
          element.style.opacity = '0';
          available(element, false);
        }
        cue!.setAttribute('href', '#draft');
        cue!.setAttribute('aria-label', '向下阅读规则');
        cue!.inert = false;
        cue!.style.opacity = note!.style.opacity = '1';
        cue!.querySelector('span')!.textContent = '向下阅读规则';
        return placeGod(viewport!, slider!, clouds!);
      }
      const sp = progress;
      cue!.setAttribute('href', '#sky-collection');
      cue!.setAttribute('aria-label', '滚动进入云端角色');
      cue!.querySelector('span')!.textContent = '滚动 · 进入云端';
      const entrance = clamp(sp / .30);
      const ep = easeInOut(entrance);
      smoothX = lerp(smoothX, rawX, .07);
      smoothY = lerp(smoothY, rawY, .07);
      const night = document.documentElement.dataset.theme === 'dark';
      world!.style.transform = `translate(${-smoothX * 6}px,${-smoothY * 6}px) scale(${lerp(1, night ? 1.045 : 1.18, ep)})`;
      clouds!.style.transform = `translate(${-smoothX * 9}px,${-smoothY * 9 * .4}px) scale(${lerp(1, night ? 1.025 : 1.4, ep)})`;
      clouds!.style.opacity = String(clamp(.75 + (entrance / .05) * .25, .75, 1));
      portal!.style.transform = `translate(${-smoothX * 7}px,${-smoothY * 7}px) scale(${lerp(1, 7.5, ep)})`;
      portal!.style.opacity = String(entrance < .65 ? 1 : clamp(1 - (entrance - .65) / .20));
      const opened = curtainsOpen ? 62 : 0;
      const sway = `translateY(${-smoothY * 14 * .3}px) scale(${lerp(1, 1.3, ep)})`;
      const spread = lerp(0, 150, ep);
      left!.style.transform = entranceDone ? `translateX(${-opened - spread - smoothX * 14}%) ${sway}` : `translateX(${-opened}%)`;
      right!.style.transform = entranceDone ? `translateX(${opened + spread - smoothX * 14}%) ${sway}` : `translateX(${opened}%)`;
      const forestOpacity = clamp(1 - entrance / .22);
      const cloudOpacity = clamp((entrance - .68) / .16);
      world!.style.setProperty('--cloud-blur', `${(cloudOpacity * (narrow?.matches ? 2.5 : 3.5)).toFixed(2)}px`);
      clouds!.style.filter = 'none';
      viewport!.classList.toggle('is-cloud', cloudOpacity > .1);
      forest!.style.opacity = String(forestOpacity);
      for (const element of [cloudUI!, slider!, controls!]) element.style.opacity = String(cloudOpacity);
      cue!.style.opacity = String(forestOpacity);
      note!.style.opacity = String(1 - cloudOpacity);
      available(forest!, forestOpacity > .25);
      for (const element of [cloudUI!, controls!, slider!]) available(element, cloudOpacity > .25);
      cue!.inert = forestOpacity <= .25;
      label!.textContent = entrance < .65 ? '密林' : '云端';
      bars[0]?.style.setProperty('--fill', String(clamp(entrance / .85)));
      bars[1]?.style.setProperty('--fill', String(clamp((sp - .35) / .55)));
      arc(sp, cloudOpacity);
      placeGod(viewport!, slider!, clouds!);
      if (inView && (Math.abs(rawX - smoothX) > .002 || Math.abs(rawY - smoothY) > .002)) request();
    }
    const advance = (direction: number) => {
      slider.classList.add('is-browsing');
      clearTimeout(browseTimer);
      manual = clamp(index + direction, 0, count - 1);
      request();
      browseTimer = setTimeout(() => slider.classList.remove('is-browsing'), 440);
    };
    const back = () => advance(-1);
    const forward = () => advance(1);
    const keys = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      advance(event.key === 'ArrowLeft' ? -1 : 1);
    };
    const jump = (event: MouseEvent) => {
      if (reduced?.matches) return;
      event.preventDefault();
      window.scrollTo({ top: root.offsetTop + travel * .29, behavior: 'smooth' });
    };
    const scroll = () => readScroll();
    const move = (event: PointerEvent) => {
      if (!fine?.matches || reduced?.matches || !inView) return;
      const rect = viewport.getBoundingClientRect();
      rawX = (event.clientX / width - .5) * 2;
      rawY = ((event.clientY - rect.top) / rect.height - .5) * 2;
      request();
    };
    const still = () => {
      rawX = rawY = 0;
      request();
    };
    previous.addEventListener('click', back);
    next.addEventListener('click', forward);
    controls.addEventListener('keydown', keys);
    cue.addEventListener('click', jump);
    window.addEventListener('scroll', scroll, { passive: true });
    window.addEventListener('resize', measure, { passive: true });
    window.addEventListener('zoo:theme-change', request);
    viewport.addEventListener('pointermove', move);
    viewport.addEventListener('pointerleave', still);
    const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      inView = entries[0].isIntersecting;
      if (inView) request();
    }) : null;
    observer?.observe(viewport);
    reduced?.addEventListener?.('change', measure);
    narrow?.addEventListener?.('change', measure);
    if (entered) {
      started = true;
      if (reduced?.matches || document.documentElement.dataset.homepageLoadState !== 'ready') {
        curtainsOpen = entranceDone = true;
        left.style.transition = right.style.transition = 'none';
      } else {
        left.style.transition = right.style.transition = 'transform 1.8s cubic-bezier(.16,1,.3,1)';
        timers.push(setTimeout(() => {
          curtainsOpen = true;
          request();
        }, 100));
        timers.push(setTimeout(() => {
          entranceDone = true;
          left.style.transition = right.style.transition = 'none';
          request();
        }, 2200));
      }
    }
    measure();
    return () => {
      timers.forEach(clearTimeout);
      clearTimeout(browseTimer);
      observer?.disconnect();
      window.cancelAnimationFrame(frame);
      previous.removeEventListener('click', back);
      next.removeEventListener('click', forward);
      controls.removeEventListener('keydown', keys);
      cue.removeEventListener('click', jump);
      window.removeEventListener('scroll', scroll);
      window.removeEventListener('resize', measure);
      window.removeEventListener('zoo:theme-change', request);
      viewport.removeEventListener('pointermove', move);
      viewport.removeEventListener('pointerleave', still);
      reduced?.removeEventListener?.('change', measure);
      narrow?.removeEventListener?.('change', measure);
    };
  }, [count, entered]);
}

export function Scene({ variant, entered }: { variant: 'home' | 'manual'; entered: boolean }) {
  const { catalog } = useSite();
  const scene = useRef<HTMLElement>(null);
  const roles = [...catalog.roles].sort((a, b) => a.id - b.id);
  const count = roles.length;
  const [pictures, setPictures] = useState(cloudPictures);
  useEffect(() => {
    const ready = (event: Event) => setPictures((event as CustomEvent<CloudPictures>).detail);
    window.addEventListener('zoo:cloud-assets-ready', ready);
    return () => window.removeEventListener('zoo:cloud-assets-ready', ready);
  }, []);
  useSceneMotion(scene, count, entered);
  return <section id="zoo-scene" class="zoo-scene" aria-labelledby="hero-title" ref={scene}>
    <div class="scene-viewport">
      <div class="scene-layer scene-world" aria-hidden="true">
        <img src={pictures.backdrop} alt="" width={1672} height={941} fetchpriority="high" /></div>
      <div class="scene-layer scene-clouds" aria-hidden="true"><img src={pictures.foreground} alt="" width={731} height={1280} /></div>
      <div id="sky-collection" class="sky-slider" aria-label="云端角色快速图鉴" aria-hidden="true" inert>
        {roles.map((role, index) => <SkyCard key={role.id} role={role} first={index < 2} />)}</div>
      <div class="scene-layer scene-portal" aria-hidden="true">
        <img src="/assets/forest-entry/portal.webp" alt="" fetchpriority="high" /></div>
      <div class="scene-layer scene-curtain scene-curtain-left" aria-hidden="true">
        <img src="/assets/forest-entry/curtain-left.webp" alt="" /></div>
      <div class="scene-layer scene-curtain scene-curtain-right" aria-hidden="true">
        <img src="/assets/forest-entry/curtain-right.webp" alt="" /></div>
      <div class="scene-bottom-fade"></div><div class="scene-top-fade"></div>
      <div class="forest-ui"><div class="forest-copy">
        <p class="eyebrow">ZOO BATTLEGROUNDS / INTO THE WILD</p>
        <h1 id="hero-title" tabIndex={-1}>动物园里<br />有<span class="hero-accent">什么？</span></h1>
        <p class="hero-subtitle">萌友小酒馆 · 趣味娱乐赛</p>
        <p class="hero-description">穿过密林，遇见另一种打法。<br />{count} 位动物角色，让每一局都有新的变数。</p>
        <div class="hero-actions"><a class="primary-button" href="/arena">进入对战 <span class="button-arrow" aria-hidden="true">↗</span></a>
          {variant === 'home'
            ? <a class="guide-button" href="/catalog#animals">浏览图鉴 <span class="button-count">{count}</span></a>
            : <a class="guide-button" href="#roster">快速图鉴 <span class="button-count">{count}</span></a>}</div>
      </div></div>
      <div class="cloud-ui" aria-hidden="true" inert><p class="cloud-eyebrow">THE ZOO COLLECTION</p>
        <h2>一场对战，{chineseCount(count)}种可能。</h2><p>选择你的动物身份。<br />点击云端角色，了解完整技能。</p>
        <a class="cloud-enter" href="/arena">进入对战 <span aria-hidden="true">↗</span></a></div>
      <div class="scene-note"><span><b>08</b> 同场园长</span><span><b>{count}</b> 动物身份</span>
        <span class="scene-version">v26.11.7 更新版</span></div>
      <a class="scene-scroll-cue" href="#sky-collection" aria-label="滚动进入云端角色"><span></span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="m7 9 5 5 5-5" /></svg></a>
      <a class="scene-skip" href="#draft">直接读规则 ↘</a>
      <div class="scene-progress" aria-hidden="true"><span class="scene-stage-label"></span><i></i><i></i></div>
      <div class="cloud-controls" aria-label="浏览云端角色" aria-hidden="true" inert>
        <button id="sky-previous" type="button" aria-label="上一个动物">‹</button>
        <output id="sky-current" aria-live="off"></output>
        <button id="sky-next" type="button" aria-label="下一个动物">›</button></div>
      {catalog.globals.ZOO_GOD && <><div class="sky-god-aura" aria-hidden="true"></div><GodCard /></>}
    </div>
  </section>;
}

export function PhotoCredits() {
  const { catalog, photos } = useSite();
  const credited = [...catalog.roles].sort((a, b) => a.id - b.id).filter(role => photos.has(role.id));
  return <ol id="photo-credit-list" class="photo-credit-list">{credited.map(role => {
    const photo = photos.get(role.id)!;
    return <li><a href={photo.source} target="_blank" rel="noopener">{role.name}</a><span>{photo.author}</span>
      <a class="photo-license" href={photo.licenseUrl} target="_blank" rel="noopener">{photo.license}</a></li>;
  })}</ol>;
}
