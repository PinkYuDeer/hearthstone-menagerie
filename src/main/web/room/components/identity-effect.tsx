import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useMemo, useRef } from 'preact/hooks';
import type { PageDisplay } from '../types';
import { profileHref } from '../state/battletag';
import '../styles/identity-effect.css';

/** "星空之神": the starry identity an account's public identity achievement grants. The page never matches account names. */
export type IdentityEffect = 'starry';
type Context = 'seat' | 'leaderboard' | 'table' | 'champion';
const Effects = createContext<ReadonlyMap<string, IdentityEffect>>(new Map());
const radii = [55, 65, 78, 93, 111, 132, 157, 187];
const angles = [18, 145, 283, 54, 199, 318, 103, 246];
let sequence = 0;

// Names link to the player's public profile, except in isolated demo and tutorial rooms.
const Profiles = createContext(true);

export function IdentityEffects({ display, profiles = true, children }: {
  display: PageDisplay;
  profiles?: boolean;
  children: ComponentChildren;
}) {
  const effects = useMemo(() => {
    const map = new Map<string, IdentityEffect>();
    for (const person of [...display.participants, ...display.symbiosis ? [display.symbiosis] : []]) {
      if (person.identityEffect === 'starry') map.set(person.id, 'starry');
    }
    return map;
  }, [display.participants, display.symbiosis]);
  return <Profiles.Provider value={profiles}><Effects.Provider value={effects}>{children}</Effects.Provider></Profiles.Provider>;
}

export function useIdentityEffect(id: string | null | undefined) {
  const effects = useContext(Effects);
  return id ? effects.get(id) ?? null : null;
}

/** How many orbits fit; the old surfaces kept the same selection per width. */
function orbitCount(context: Context, width: number) {
  if (context === 'leaderboard') return width >= 260 ? 8 : width >= 210 ? 6 : 3;
  if (context === 'table') return width >= 800 ? 8 : width >= 460 ? 6 : 3;
  if (context === 'champion') return width >= 700 ? 8 : width >= 400 ? 6 : 4;
  return width >= 340 ? 6 : width >= 240 ? 5 : 3;
}

function fitOrbits(ornament: HTMLElement, host: Element, context: Context) {
  const count = orbitCount(context, host.getBoundingClientRect().width);
  const shown = new Set(Array.from({ length: count }, (_, i) => Math.round(i * 7 / (count - 1))));
  ornament.dataset.dimensionOrbitCount = String(count);
  for (const orbit of ornament.querySelectorAll<SVGGElement>('.dimensional-orbit')) {
    orbit.style.display = shown.has(Number(orbit.dataset.orbitIndex)) ? '' : 'none';
  }
}

/** One decorative sky behind a seat, a leaderboard row, a history row or the champion. Width changes refit its orbits. */
export function StarryOrnament({ context, row = false }: { context: Context; row?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const glow = useMemo(() => `dimension-glow-${++sequence}`, []);
  // A remounted surface continues on the page's animation timeline instead of restarting (mobile scroll fix).
  const phase = useMemo(() => Math.round(Number(document.timeline?.currentTime ?? 0)), []);
  useEffect(() => {
    const ornament = ref.current;
    const host = row ? ornament?.closest('tr') : ornament?.parentElement;
    if (!ornament || !host) return;
    const cell = row ? ornament.closest('th, td') : null;
    let width = -1;
    const refit = () => {
      // A history row's sky starts at the name cell and runs through the row's last cell.
      const bounds = host.getBoundingClientRect();
      const next = cell ? bounds.right - cell.getBoundingClientRect().left : bounds.width;
      if (next === width) return;
      width = next;
      fitOrbits(ornament, host, context);
      if (row) ornament.parentElement?.style.setProperty('--dimension-row-width', `${Math.max(0, next)}px`);
    };
    refit();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(refit);
    observer.observe(host);
    return () => observer.disconnect();
  }, [context, row]);
  const compact = context !== 'seat' && context !== 'champion';
  const ornament = <span ref={ref} class={compact ? 'dimensional-ornament is-compact' : 'dimensional-ornament'}
    style={{ '--dimension-phase': `-${phase}ms` }} aria-hidden="true">
    <span class="dimensional-nebula" /><span class="dimensional-mist" />
    <span class="dimensional-satin" /><span class="dimensional-stardust" />
    <svg class="dimensional-space" viewBox="0 0 320 200" preserveAspectRatio="xMaxYMax slice" fill="none" focusable="false">
      <defs><radialGradient id={glow} class="dimensional-glow-gradient" gradientUnits="userSpaceOnUse" cx="320" cy="200" r="225">
        <stop offset="0" stop-opacity=".85" /><stop offset=".28" stop-opacity=".55" /><stop offset=".55" stop-opacity=".23" />
        <stop offset=".8" stop-opacity=".06" /><stop offset="1" stop-opacity="0" />
      </radialGradient></defs>
      <g class="dimensional-light-field">
        <circle class="dimensional-glow" cx="320" cy="200" r="225" fill={`url(#${glow})`} />
        <g class="dimensional-orbits">{radii.map((radius, index) => <g key={radius} class="dimensional-orbit" data-orbit-index={index}
          style={{ '--dimension-orbit-factor': Math.pow(radius / radii[0], 1.5).toFixed(3),
            '--dimension-orbit-angle': `${angles[index]}deg` }}>
          <circle class="dimensional-orbit-track" cx="320" cy="200" r={radius} vector-effect="non-scaling-stroke" />
          <g class="dimensional-orbiter-path"><circle class="dimensional-orbiter-halo" cx={320 - radius} cy="200" r="3" />
            <circle class="dimensional-orbiter-core" cx={320 - radius} cy="200" r="1.1" /></g>
        </g>)}</g>
        <g class="dimensional-stars"><circle cx="196.3" cy="76.3" r=".8" /><circle cx="274.7" cy="31" r=".6" /></g>
      </g>
    </svg><span class="dimensional-hem" />
  </span>;
  return row ? <span class="dimensional-row-surface" aria-hidden="true">{ornament}</span> : ornament;
}

/** A name with the starry light and its trailing star, or plain text. */
export function IdentityName({ id, name }: { id: string | null | undefined; name: string }) {
  const effect = useIdentityEffect(id);
  const href = useContext(Profiles) && id ? profileHref(name) : null;
  const text = effect !== 'starry' ? <>{name}</> : <span class="dimensional-name" data-identity-effect="starry">
    <span class="dimensional-name-text">{name}</span><span class="dimensional-name-orbit" aria-hidden="true" />
  </span>;
  if (!href) return text;
  return <a class="profile-name-link" href={href} target="_blank" rel="noopener" title={`查看 ${name.trim()} 的个人主页（新窗口）`}>{text}</a>;
}

/** Surface class plus its ornament for a region owned by one person; several owners share one sky. */
export function useStarrySurface(ids: (string | null | undefined)[], context: Context) {
  const effects = useContext(Effects);
  const active = ids.some(id => id && effects.get(id) === 'starry');
  return { className: active ? `dimensional-identity identity-${context}` : '',
    ornament: active ? <StarryOrnament context={context} row={context === 'table'} /> : null };
}

const tooltipRegions = '.dimensional-identity';
const interactive = 'a, button, input, select, textarea, summary, label, [role="button"]';
let materials: Promise<{ mount: (nodes: NodeListOf<Element>) => void } | null> | undefined;

function loadMaterials() {
  const scope = globalThis as { ZooPrestigeMaterials?: { mount: (nodes: NodeListOf<Element>) => void } };
  if (scope.ZooPrestigeMaterials) return Promise.resolve(scope.ZooPrestigeMaterials);
  materials ??= new Promise(resolve => {
    const script = document.createElement('script');
    script.src = '/js/prestige-materials.js';
    script.addEventListener('load', () => resolve(scope.ZooPrestigeMaterials ?? null), { once: true });
    script.addEventListener('error', () => resolve(null), { once: true });
    document.head.append(script);
  });
  return materials;
}

function textAt(target: Element, region: Element, x: number, y: number) {
  const range = document.createRange();
  for (let element: Element | null = target; element && region.contains(element); element = element.parentElement) {
    for (const node of element.childNodes) {
      if (node.nodeType !== 3 || !node.textContent?.trim()) continue;
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - 2 && y <= rect.bottom + 2) return true;
      }
    }
  }
  return false;
}

/** The liquid-gold "星空之神" hover badge and a gentle nebula drift under a fine pointer; touch never shows it. */
export function StarryTooltip({ root }: { root: { current: HTMLElement | null } }) {
  const badge = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const host = root.current;
    const tip = badge.current;
    if (!host || !tip) return;
    let active: HTMLElement | null = null;
    const hide = () => {
      tip.hidden = true;
    };
    const reset = () => {
      active?.style.removeProperty('--dimension-nebula-x');
      active?.style.removeProperty('--dimension-nebula-y');
      active = null;
    };
    const leave = () => {
      hide();
      reset();
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return leave();
      const target = event.target instanceof Element ? event.target : null;
      const region = target?.closest<HTMLElement>(tooltipRegions);
      if (!target || !region || !host.contains(region)) return leave();
      if (active !== region) reset();
      active = region;
      const surface = region.querySelector('.dimensional-row-surface') ?? region;
      const rect = surface.getBoundingClientRect();
      const nx = Math.max(-1, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, (event.clientY - rect.top) / Math.max(1, rect.height) * 2 - 1));
      region.style.setProperty('--dimension-nebula-x', `${(nx * -4).toFixed(2)}px`);
      region.style.setProperty('--dimension-nebula-y', `${(ny * -2).toFixed(2)}px`);
      if (target.closest(interactive) || textAt(target, region, event.clientX, event.clientY)) return hide();
      const opening = tip.hidden;
      tip.hidden = false;
      if (opening) void loadMaterials().then(engine => engine?.mount(tip.querySelectorAll('.account-material-canvas')));
      tip.style.left = `${Math.max(8, Math.min(event.clientX + 15, window.innerWidth - tip.offsetWidth - 8))}px`;
      tip.style.top = `${Math.max(8, Math.min(event.clientY + 17, window.innerHeight - tip.offsetHeight - 8))}px`;
    };
    const background = () => {
      host.dataset.dimensionBackgrounded = String(document.hidden);
    };
    host.addEventListener('pointermove', move, { passive: true });
    host.addEventListener('pointerleave', leave);
    host.addEventListener('pointerdown', hide);
    host.addEventListener('scroll', leave, true);
    window.addEventListener('blur', leave);
    document.addEventListener('visibilitychange', background);
    return () => {
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerleave', leave);
      host.removeEventListener('pointerdown', hide);
      host.removeEventListener('scroll', leave, true);
      window.removeEventListener('blur', leave);
      document.removeEventListener('visibilitychange', background);
    };
  }, [root]);
  return <span ref={badge} class="dimensional-sponsor-tooltip" role="tooltip" hidden>
    <span class="dimensional-sponsor-material" aria-hidden="true"><span /><span />
      <canvas class="account-material-canvas" data-material="liquid-gold" /></span>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 8 4-5h10l4 5-9 13L3 8Zm0 0h18M7 3l5 18 5-18M7 3l5 5 5-5" /></svg>
    <strong>星空之神</strong>
  </span>;
}
