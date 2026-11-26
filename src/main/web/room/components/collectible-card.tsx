import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { useCatalogAnimal } from './animal-card';
import '../styles/collectible-card.css';

/**
 * The master lineup card face: the front shows the public animal (or the registered placement), the back its full skill
 * text. Turning, the whole card turns over (embedded, the whole seat: its number, light and watermark too) and the back
 * covers it as one scroll area, top to bottom; only the seat's light shows on both faces. Once the back is in view the footer
 * (收起 and the seat's action) moves into the end of that scroll area, and back again on turning. A mouse hover turns it, 详情 pins it
 * for touch and keyboard, and only the face in view is reachable by assistive technology. The photo watermark sits flush
 * with the card's right edge. Embedded in a lineup seat it borrows the seat's animal platform and edges; alone it is its
 * own platform. The draw puts its refresh coin in the front face's top-right corner and 准备 in the footer, after 详情.
 */
export function CollectibleCard({ animalKey, label = '本局身份', placement, effectiveKey, embedded, status, action, corner }: {
  animalKey: string | null; label?: string; placement?: number | null; effectiveKey?: string | null;
  embedded?: boolean; status?: ComponentChildren; action?: ComponentChildren; corner?: ComponentChildren;
}) {
  const card = useCatalogAnimal(animalKey);
  const copied = useCatalogAnimal(effectiveKey && effectiveKey !== animalKey ? effectiveKey : null);
  const id = useId();
  const [pinned, pin] = useState(false);
  const [hovered, hover] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const turned = useRef(false);
  const flipButton = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  // The face in view: it follows the turn at its midpoint, when the card is edge-on.
  const [face, setFace] = useState<'front' | 'back'>('front');
  // The turning card narrows to an edge mid-turn, so the hover ends only once the pointer leaves the card's resting box.
  const outside = (event: PointerEvent) => {
    const self = root.current;
    const box = self?.closest<HTMLElement>('.lineup-card') ?? self;
    if (!box?.offsetWidth || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return true;
    const rect = box.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    return Math.abs(event.clientX - x) > box.offsetWidth / 2 || Math.abs(event.clientY - y) > box.offsetHeight / 2;
  };
  useEffect(() => {
    if (!hovered) return;
    const moved = (event: PointerEvent) => {
      if (outside(event)) hover(false);
    };
    const left = () => hover(false);
    window.addEventListener('pointermove', moved);
    document.documentElement.addEventListener('pointerleave', left);
    return () => {
      window.removeEventListener('pointermove', moved);
      document.documentElement.removeEventListener('pointerleave', left);
    };
  }, [hovered]);
  const flipped = pinned || hovered;
  turned.current ||= flipped;
  const wanted = flipped ? 'back' : 'front';
  useEffect(() => {
    if (wanted === face) return;
    refocus.current = document.activeElement === flipButton.current;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => setFace(wanted), still ? 0 : 225);
    return () => clearTimeout(timer);
  }, [wanted, face]);
  // The footer moved to the other face: keyboard focus follows its 详情 / 收起 button.
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    flipButton.current?.focus({ preventScroll: true });
  }, [face]);
  if (!animalKey || !card) {
    const missing = <span class="collectible-missing">{animalKey ? '图鉴资料加载中' : '身份未公开'}</span>;
    // A status, action (准备) or corner (刷新) must stay reachable while the catalog loads.
    if (!status && !action && !corner) return missing;
    return <div class="collectible-card collectible-card-pending">
      {corner && <span class="collectible-corner">{corner}</span>}{missing}
      <div class="collectible-footer">{status}{action && <span class="collectible-action">{action}</span>}</div></div>;
  }
  const shown = copied ?? card;
  const placed = placement != null;
  const footer = <div class="collectible-footer">
    {status}
    <button ref={flipButton} type="button" class="collectible-flip arena-flip-button" aria-controls={id} aria-expanded={flipped}
      aria-label={`${flipped ? '收起' : '查看'}${shown.name}的技能`} onClick={() => {
        pin(!flipped);
        hover(false);
      }}><span>{flipped ? '收起' : '详情'}</span><span aria-hidden="true">↻</span></button>
    {action && <span class="collectible-action">{action}</span>}
  </div>;
  // data-turn plays the turn: in on flipping, out on turning back (never on the first render).
  return <div ref={root} class={`collectible-card${embedded ? '' : ' animal-platform'}`}
    data-animal={embedded ? undefined : String(card.id)} data-placed={placed || undefined} data-winner={placement === 1 || undefined}
    data-flipped={flipped || undefined} data-turn={flipped ? 'in' : turned.current ? 'out' : undefined}
    onPointerEnter={event => { if (event.pointerType === 'mouse') hover(true); }}
    onPointerLeave={event => { if (event.pointerType !== 'mouse' || outside(event)) hover(false); }}>
    {card.photo && !placed && <img class="collectible-photo" src={'/' + card.photo.src}
      style={{ objectPosition: card.photo.position }} loading="lazy" decoding="async" alt="" />}
    <div class="collectible-stage">
      <div class="collectible-turn">
        <div class="collectible-face collectible-front" aria-hidden={flipped} inert={flipped}>
          {corner && <span class="collectible-corner">{corner}</span>}
          {placed ? <div class="collectible-placement-face">
            <span class="collectible-label animal-face-label">{placement === 1 ? '本局名次' : '出局名次'}</span>
            <strong class="collectible-placement" aria-label={`第 ${placement} 名`}>{String(placement).padStart(2, '0')}</strong>
            <span class="collectible-placement-state">{placement === 1 ? '本局胜者' : '已出局'}</span>
            <small class="collectible-placement-animal">{card.name}{copied && ` · 生效 ${copied.name}`}</small>
          </div> : <>
            <span class="collectible-label animal-face-label">{label}</span>
            <strong class="collectible-name">{card.name}</strong>
            <small class="collectible-skill lineup-animal-skill">{card.skill}{copied && ` · 生效 ${copied.name}`}</small>
            <p class="collectible-brief">{shown.effect || shown.brief}</p>
          </>}
        </div>
      </div>
    </div>
    <div id={id} class="collectible-back" aria-hidden={!flipped} inert={!flipped}>
      <div class="collectible-scroll" tabIndex={flipped ? 0 : -1}>
        <strong>{shown.name} · {shown.skill}</strong>
        <p>{shown.rules || shown.brief}</p>
        {shown.note && <small>{shown.note}</small>}
        {face === 'back' && footer}
      </div>
    </div>
    {face === 'front' && footer}
  </div>;
}
