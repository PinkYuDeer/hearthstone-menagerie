import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Role } from '../data/catalog';
import { AuthorLine, CardFront, RoleBadge } from './card-front';

interface Face {
  hovered?: boolean;
  pinned?: boolean;
  revealing?: boolean;
  flash?: boolean;
}

/** The timing list's floating card; a reveal or any scroll closes it. */
export const timingPreview = signal<{ role: Role; link: HTMLElement } | null>(null);

const faces = signal<Record<number, Face>>({});
const navigating = signal(false);
const setFace = (id: number, face: Face) => {
  faces.value = { ...faces.value, [id]: face };
};
const editFace = (id: number, change: Face) => setFace(id, { ...faces.value[id], ...change });
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const hoverAvailable = () => matchMedia('(hover: hover) and (pointer: fine)').matches;
const flipped = (face: Face | undefined) => !face?.revealing && !!(face?.pinned || face?.hovered);
const visit = (id: number) => location.assign(`/animal.html?id=${id}`);

let revealFrame = 0;
let revealSequence = 0;
let pending: number | null = null;

export function cancelReveal() {
  revealSequence++;
  if (revealFrame) cancelAnimationFrame(revealFrame);
  revealFrame = 0;
  if (pending !== null) editFace(pending, { revealing: false });
  pending = null;
  navigating.value = false;
}

/** Scroll a card to the middle with its front showing, wait until the page stops moving, then turn it over once. */
export function revealRole(hash: string) {
  if (!/^#role-\d+$/.test(hash)) return;
  const card = document.getElementById(hash.slice(1));
  if (!card) return;
  const id = Number(hash.slice(6));
  cancelReveal();
  timingPreview.value = null;
  const sequence = revealSequence;
  pending = id;
  navigating.value = true;
  setFace(id, { revealing: true });
  const rect = card.getBoundingClientRect();
  const offset = Math.max(84, (innerHeight - rect.height) / 2);
  const target = Math.max(0, Math.min(scrollY + rect.top - offset, document.documentElement.scrollHeight - innerHeight));
  scrollTo({ top: target, behavior: reducedMotion() ? 'instant' : 'smooth' });
  let stableFrames = 0;
  let lastY = scrollY;
  const start = performance.now();
  const arrived = () => {
    if (sequence !== revealSequence) return;
    editFace(id, { revealing: false });
    // Paint the front at its destination before starting the flip.
    revealFrame = requestAnimationFrame(() => {
      revealFrame = requestAnimationFrame(() => {
        if (sequence !== revealSequence) return;
        setFace(id, { pinned: true, flash: true });
        navigating.value = false;
        pending = null;
        revealFrame = 0;
        card.focus({ preventScroll: true });
      });
    });
  };
  const checkPosition = () => {
    if (sequence !== revealSequence) return;
    const near = Math.abs(scrollY - target) < 2;
    stableFrames = near && Math.abs(scrollY - lastY) < 0.5 ? stableFrames + 1 : 0;
    lastY = scrollY;
    if (stableFrames >= 3) arrived();
    else if (performance.now() - start > 4500) cancelReveal();
    else revealFrame = requestAnimationFrame(checkPosition);
  };
  revealFrame = requestAnimationFrame(checkPosition);
}

const plainClick = (event: MouseEvent) => !event.defaultPrevented && event.button <= 0
  && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/** Any #role-N link on the page reveals its card in place; any user scroll input or key cancels a reveal in progress. */
function useRevealLinks() {
  useEffect(() => {
    const click = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a[href^="#role-"]');
      if (!link || !plainClick(event)) return;
      event.preventDefault();
      const hash = link.getAttribute('href')!;
      if (location.hash !== hash) history.pushState(null, '', hash);
      revealRole(hash);
    };
    const resize = () => {
      timingPreview.value = null;
      cancelReveal();
    };
    const pointer = () => {
      if (pending !== null) cancelReveal();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        timingPreview.value = null;
        cancelReveal();
      } else if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '].includes(event.key) && pending !== null) cancelReveal();
    };
    document.addEventListener('click', click);
    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('wheel', cancelReveal, { passive: true });
    window.addEventListener('touchstart', cancelReveal, { passive: true });
    document.addEventListener('pointerdown', pointer);
    document.addEventListener('keydown', key);
    return () => {
      cancelReveal();
      document.removeEventListener('click', click);
      window.removeEventListener('resize', resize);
      window.removeEventListener('wheel', cancelReveal);
      window.removeEventListener('touchstart', cancelReveal);
      document.removeEventListener('pointerdown', pointer);
      document.removeEventListener('keydown', key);
    };
  }, []);
}

function RoleBack({ role, shown }: { role: Role; shown: boolean }) {
  return <div class="platform-back" id={`role-back-${role.id}`} aria-hidden={shown ? 'false' : 'true'} inert={!shown}>
    <div class="role-back-scroll" tabIndex={0} role="region" aria-label={`${role.name}完整技能`} title="点击查看图鉴">
      <div class="role-back-heading"><span class="role-index">{String(role.id).padStart(2, '0')}</span>
        <h3><a href={`/animal.html?id=${role.id}`}>{role.name}</a></h3><RoleBadge role={role} /></div>
      <AuthorLine role={role} withOptimizer />
      <div class="role-rules"><span class="skill-label">{role.skill}</span>
        {role.rules.split('\n').map(rule => <p>{rule}</p>)}
        {role.note && <p class="rule-note">{role.note}</p>}</div>
      <p class="role-back-timing"><span>发动时机</span>{role.when}</p>
    </div>
  </div>;
}

/** 3D hit testing can land on the turn wrapper, so wheel input anywhere on a turned card scrolls its text until an edge. */
function scrollBack(event: WheelEvent, card: HTMLElement | null) {
  if (event.ctrlKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  const area = card?.querySelector<HTMLElement>('.platform-back:not([inert]) .role-back-scroll');
  if (!area || area.scrollHeight <= area.clientHeight + 1) return;
  const unit = event.deltaMode === 1 ? parseFloat(getComputedStyle(area).lineHeight) || 16 : event.deltaMode === 2 ? area.clientHeight : 1;
  const next = Math.max(0, Math.min(area.scrollHeight - area.clientHeight, area.scrollTop + event.deltaY * unit));
  if (next === area.scrollTop) return;
  event.preventDefault();
  area.scrollTop = next;
}

function RoleCard({ role, hidden }: { role: Role; hidden: boolean }) {
  const face = faces.value[role.id];
  const shown = flipped(face);
  const card = useRef<HTMLElement>(null);
  const [focusBack, setFocusBack] = useState(false);
  useEffect(() => {
    if (!focusBack || !shown) return;
    card.current?.querySelector<HTMLElement>('.platform-back .role-back-scroll')?.focus({ preventScroll: true });
    setFocusBack(false);
  }, [focusBack, shown]);
  function enter(event: PointerEvent) {
    if (!hoverAvailable() || event.pointerType === 'touch' || navigating.value) return;
    if (document.elementFromPoint?.(event.clientX, event.clientY)?.closest?.('.role-credits')) return;
    editFace(role.id, { hovered: true });
  }
  function click(event: MouseEvent) {
    const target = event.target as Element;
    if (window.getSelection()?.toString() || target.closest?.('a,.credit-feedback-button')) return;
    if (target.closest?.('.role-toggle') && !shown) {
      editFace(role.id, { pinned: true });
      if (event.detail === 0) setFocusBack(true);
    } else visit(role.id);
  }
  function key(event: KeyboardEvent) {
    const scroll = card.current?.querySelector('.role-back-scroll');
    if (event.key === 'Escape') {
      event.preventDefault();
      setFace(role.id, {});
      card.current?.querySelector<HTMLElement>('.platform-front .role-toggle')?.focus({ preventScroll: true });
    } else if ((event.target === card.current || event.target === scroll) && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      visit(role.id);
    }
  }
  const classes = ['role-card', 'animal-platform', shown && 'is-flipped', face?.pinned && 'is-pinned', face?.hovered && 'is-hovered',
    face?.revealing && 'is-revealing', face?.flash && 'flash'].filter(Boolean).join(' ');
  return <article class={classes} id={`role-${role.id}`} data-animal={role.id} tabIndex={-1} aria-label={`${role.name}角色卡`}
    hidden={hidden} ref={card} onPointerEnter={enter} onPointerLeave={() => editFace(role.id, { hovered: false })}
    onPointerCancel={() => editFace(role.id, { hovered: false })} onClick={click} onKeyDown={key}
    onWheel={event => scrollBack(event, card.current)}>
    <div class="platform-turn"><CardFront role={role} mode="toggle" hidden={shown} /><RoleBack role={role} shown={shown} /></div>
  </article>;
}

/** Hover turns a card on fine pointers; the button pins it; Escape turns it back; the card itself opens the animal page. */
export function RoleGrid({ roles, hide }: { roles: Role[]; hide?: (role: Role) => boolean }) {
  useRevealLinks();
  return <div id="role-grid" class={`role-grid${navigating.value ? ' is-navigating' : ''}`}>
    {roles.map(role => <RoleCard key={role.id} role={role} hidden={hide?.(role) ?? false} />)}
  </div>;
}
