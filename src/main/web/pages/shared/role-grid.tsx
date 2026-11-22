import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Role } from './catalog';
import { animalHref, entryIndex } from './catalog';
import { AnimalFront, AuthorLine, Badge } from './animal-front';

/** A request to bring one card into view and turn it over: timing links, #role-N addresses and the page itself ask here. */
export const revealRequest = signal<{ id: number; sequence: number } | null>(null);
let sequence = 0;
export function requestReveal(id: number) {
  revealRequest.value = { id, sequence: ++sequence };
}
export const roleFromHash = (hash: string) => /^#role-\d+$/.test(hash) ? Number(hash.slice(6)) : null;

const hoverable = () => window.matchMedia?.('(hover: hover) and (pointer: fine)').matches === true;
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
const selecting = () => !!window.getSelection?.()?.toString();
const within = (target: EventTarget | null, selector: string) => target instanceof Element && !!target.closest(selector);

function Back({ role, flipped }: { role: Role; flipped: boolean }) {
  return <div class="platform-back" id={`role-back-${role.id}`} aria-hidden={!flipped} inert={!flipped}>
    <div class="role-back-scroll" tabIndex={0} role="region" aria-label={`${role.name}完整技能`} title="点击查看图鉴">
      <div class="role-back-heading"><span class="role-index">{entryIndex(role)}</span>
        <h3><a href={animalHref(role.id)}>{role.name}</a></h3>
        <Badge entry={role} /></div>
      <AuthorLine entry={role} optimizer />
      <div class="role-rules"><span class="skill-label">{role.skill}</span>{role.rules.split('\n').map(rule => <p>{rule}</p>)}
        {role.note && <p class="rule-note">{role.note}</p>}</div>
      <p class="role-back-timing"><span>发动时机</span>{role.when}</p>
    </div>
  </div>;
}

interface Turn {
  pinned: ReadonlySet<number>;
  hovered: number | null;
  revealing: number | null;
  flash: number | null;
}

/** Cards turn over on hover (fine pointers) or when pinned by the 完整技能 button; a click elsewhere opens the animal page. */
export function RoleGrid({ roles, hidden }: { roles: readonly Role[]; hidden?: (role: Role) => boolean }) {
  const grid = useRef<HTMLDivElement>(null);
  const [turn, setTurn] = useState<Turn>({ pinned: new Set(), hovered: null, revealing: null, flash: null });
  const [navigating, setNavigating] = useState(false);
  const change = (update: (current: Turn) => Partial<Turn>) => setTurn(current => ({ ...current, ...update(current) }));
  const pin = (id: number, on: boolean) => change(current => {
    const pinned = new Set(current.pinned);
    if (on) pinned.add(id);
    else pinned.delete(id);
    return { pinned, hovered: on ? current.hovered : null };
  });
  const flipped = (id: number) => turn.revealing !== id && (turn.pinned.has(id) || turn.hovered === id);
  const card = (id: number) => grid.current?.querySelector<HTMLElement>(`#role-${id}`) ?? null;

  // Bring a requested card to the middle of the screen, then turn it over once scrolling has settled.
  const request = revealRequest.value;
  useEffect(() => {
    const element = request ? card(request.id) : null;
    if (!request || !element) return;
    let frame = 0;
    let done = false;
    const stop = () => {
      if (done) return;
      done = true;
      window.cancelAnimationFrame(frame);
      setNavigating(false);
      change(() => ({ revealing: null }));
    };
    setNavigating(true);
    change(current => {
      const pinned = new Set(current.pinned);
      pinned.delete(request.id);
      return { pinned, hovered: null, revealing: request.id, flash: null };
    });
    const rect = element.getBoundingClientRect();
    const offset = Math.max(84, (window.innerHeight - rect.height) / 2);
    const height = document.documentElement.scrollHeight - window.innerHeight;
    const target = Math.max(0, Math.min(window.scrollY + rect.top - offset, height));
    window.scrollTo({ top: target, behavior: reducedMotion() ? 'instant' : 'smooth' });
    const start = performance.now();
    let stable = 0;
    let last = window.scrollY;
    const arrived = () => {
      change(() => ({ revealing: null }));
      // Paint the front at its destination before starting the flip.
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => {
          done = true;
          change(current => ({ pinned: new Set(current.pinned).add(request.id), flash: request.id }));
          setNavigating(false);
          element.focus({ preventScroll: true });
        });
      });
    };
    const check = () => {
      stable = Math.abs(window.scrollY - target) < 2 && Math.abs(window.scrollY - last) < .5 ? stable + 1 : 0;
      last = window.scrollY;
      if (stable >= 3) return arrived();
      if (performance.now() - start > 4500) return stop();
      frame = window.requestAnimationFrame(check);
    };
    frame = window.requestAnimationFrame(check);
    const keys = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ']);
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || keys.has(event.key)) stop();
    };
    const pending = () => {
      if (!done) stop();
    };
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('touchstart', stop, { passive: true });
    window.addEventListener('resize', stop, { passive: true });
    document.addEventListener('pointerdown', pending);
    document.addEventListener('keydown', key);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('resize', stop);
      document.removeEventListener('pointerdown', pending);
      document.removeEventListener('keydown', key);
    };
  }, [request]);

  useEffect(() => {
    // Any #role-N link on the page reveals its card in place.
    const click = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#role-"]') : null;
      if (!link || event.defaultPrevented || event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const hash = link.getAttribute('href') ?? '';
      const id = roleFromHash(hash);
      if (id === null) return;
      event.preventDefault();
      if (location.hash !== hash) history.pushState(null, '', hash);
      requestReveal(id);
    };
    // 3D hit testing may report the turn wrapper; route wheel input anywhere on a turned card to its text while it can scroll.
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      const flippedCard = event.target instanceof Element ? event.target.closest('.role-card.is-flipped') : null;
      const area = flippedCard?.querySelector<HTMLElement>('.platform-back .role-back-scroll');
      if (!area || area.scrollHeight <= area.clientHeight + 1) return;
      const line = parseFloat(window.getComputedStyle(area).lineHeight) || 16;
      const unit = event.deltaMode === 1 ? line : event.deltaMode === 2 ? area.clientHeight : 1;
      const next = Math.max(0, Math.min(area.scrollHeight - area.clientHeight, area.scrollTop + event.deltaY * unit));
      if (next === area.scrollTop) return;
      event.preventDefault();
      area.scrollTop = next;
    };
    document.addEventListener('click', click);
    document.addEventListener('wheel', wheel, { capture: true, passive: false });
    return () => {
      document.removeEventListener('click', click);
      document.removeEventListener('wheel', wheel, { capture: true });
    };
  }, []);

  return <div id="role-grid" ref={grid} class={'role-grid' + (navigating ? ' is-navigating' : '')}>{roles.map(role => {
    const turned = flipped(role.id);
    const open = () => location.assign(animalHref(role.id));
    const classes = ['role-card', 'animal-platform', turned && 'is-flipped', turn.revealing === role.id && 'is-revealing',
      turn.pinned.has(role.id) && 'is-pinned', turn.hovered === role.id && 'is-hovered', turn.flash === role.id && 'flash'];
    return <article class={classes.filter(Boolean).join(' ')} id={`role-${role.id}`} data-animal={String(role.id)} tabIndex={-1}
      aria-label={`${role.name}角色卡`} hidden={hidden?.(role) ?? false}
      onPointerEnter={event => {
        if (!hoverable() || event.pointerType === 'touch' || navigating) return;
        if (within(document.elementFromPoint?.(event.clientX, event.clientY) ?? null, '.role-credits')) return;
        change(() => ({ hovered: role.id }));
      }}
      onPointerLeave={() => change(current => ({ hovered: current.hovered === role.id ? null : current.hovered }))}
      onPointerCancel={() => change(current => ({ hovered: current.hovered === role.id ? null : current.hovered }))}
      onClick={event => {
        if (selecting() || within(event.target, 'a,.credit-feedback-button')) return;
        if (!within(event.target, '.role-toggle') || turned) return open();
        pin(role.id, true);
        const back = event.currentTarget.querySelector<HTMLElement>('.platform-back .role-back-scroll');
        if (event.detail === 0) window.requestAnimationFrame(() => back?.focus({ preventScroll: true }));
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          pin(role.id, false);
          event.currentTarget.querySelector<HTMLElement>('.platform-front .role-toggle')?.focus({ preventScroll: true });
        } else if ((event.key === 'Enter' || event.key === ' ') && (event.target === event.currentTarget
          || event.target instanceof Element && event.target.classList.contains('role-back-scroll'))) {
          event.preventDefault();
          open();
        }
      }}>
      <div class="platform-turn"><AnimalFront entry={role} flipped={turned} /><Back role={role} flipped={turned} /></div>
    </article>;
  })}</div>;
}
