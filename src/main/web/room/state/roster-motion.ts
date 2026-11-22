import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import { reducedMotion } from './dark-gift-motes';

/** The old roster's row slide: when the order changes, every row starts where it was drawn and slides to its new
 * place (offsets are relative to the list, so content growing above it does not count). The first paint never moves. */
export function useRowSlide(list: RefObject<HTMLElement>, order: string) {
  const places = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const root = list.current;
    if (!root?.getBoundingClientRect) return;
    const origin = root.getBoundingClientRect();
    const rows = [...root.children].filter((row): row is HTMLElement => row instanceof HTMLElement && !!row.dataset.participantId);
    const now = new Map(rows.map(row => {
      const box = row.getBoundingClientRect();
      return [row.dataset.participantId!, { x: box.left - origin.left, y: box.top - origin.top }];
    }));
    if (!reducedMotion()) for (const row of rows) {
      const before = places.current.get(row.dataset.participantId!), after = now.get(row.dataset.participantId!)!;
      const dx = before ? before.x - after.x : 0, dy = before ? before.y - after.y : 0;
      if (typeof row.animate !== 'function' || Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      // A climbing row passes over the rows it overtakes.
      row.animate([{ transform: `translate(${dx}px, ${dy}px)`, zIndex: dy > 0 ? 2 : 1 }, { transform: 'none', zIndex: dy > 0 ? 2 : 1 }],
        { duration: 560, easing: 'cubic-bezier(.3,.7,.2,1)' });
    }
    places.current = now;
  }, [order]);
}

/** The old loadout cross-fade: when the shown value changes, the previous one stays as a decorative copy that fades out
 * while the new one fades in. Reduced motion swaps at once. */
export function useCrossFade<T>(value: T, signature: string) {
  const state = useRef<{ signature: string; value: T; leaving: T | null; generation: number } | null>(null);
  const [, refresh] = useState(0);
  if (!state.current) state.current = { signature, value, leaving: null, generation: 0 };
  else if (state.current.signature !== signature) state.current = { signature, value, generation: state.current.generation + 1,
    leaving: reducedMotion() ? null : state.current.value };
  const current = state.current, leaving = current.leaving;
  const done = () => {
    if (!current.leaving) return;
    current.leaving = null;
    refresh(count => count + 1);
  };
  // The copy also leaves when no animation runs (an unsupported browser or a hidden tab).
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(done, 450);
    return () => clearTimeout(timer);
  }, [current.generation]);
  return { leaving, generation: current.generation, done };
}

/** Move a confirmed portrait from its visible choice to its seat when the last player picks. */
export function useHeroLanding(list: RefObject<HTMLElement>, game: number | null, ready: boolean) {
  const previous = useRef({ game, ready });
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { game, ready };
    if (!ready || before.ready || game !== before.game || reducedMotion()) return;
    const flights: Animation[] = [];
    for (const row of list.current?.children ?? []) {
      const selected = row.querySelector<HTMLElement>('.selection-preview[data-category="hero_selection"] [data-selected] [data-hero]');
      const avatar = row.querySelector<HTMLElement>('.seat-loadout-current .seat-loadout-portrait');
      if (!selected || !avatar?.animate || selected.dataset.hero !== avatar.dataset.hero) continue;
      const from = selected.getBoundingClientRect();
      const to = avatar.getBoundingClientRect();
      if (!from.height || !to.height) continue;
      const dx = from.left + from.width / 2 - to.left - to.width / 2;
      const dy = from.top + from.height / 2 - to.top - to.height / 2;
      flights.push(avatar.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(${from.height / to.height})` },
        { transform: `translate(${dx / 2}px, ${dy / 2 - 28}px)`, offset: .5 },
        { transform: 'none' },
      ], { duration: 720, easing: 'cubic-bezier(.45,.05,.35,1)' }));
    }
    return () => flights.forEach(flight => flight.cancel());
  }, [game, ready]);
}
