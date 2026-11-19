export type StatFormat = 'number' | 'integer' | 'signed' | 'positive' | 'negative';

const resetDuration = 120;
const pauseDuration = 50;
const revealDuration = 730;
const ease = (progress: number) => 1 - (1 - progress) ** 3;
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;


export function formatStat(value: number, format: StatFormat | string | undefined): string {
  const text = Math.abs(value).toLocaleString('zh-CN', { maximumFractionDigits: format === 'integer' ? 0 : 2 });
  if (format === 'positive') return '+' + text;
  if (format === 'negative') return '−' + text;
  if (Number(text.replaceAll(',', '')) === 0) return '0';
  return (value < 0 ? format === 'signed' ? '−' : '-' : value > 0 && format === 'signed' ? '+' : '') + text;
}

interface Item {
  element: HTMLElement;
  target: number;
  start: number;
  format?: string;
  finalText?: string;
  property?: 'width' | 'height';
}

/** Numbers count down to zero, the new version replaces them, then they count up again; bars follow.
 * Text nodes are edited in place so the component that rendered them still owns the same nodes. */
export function createStatsMotion(container: HTMLElement) {
  let frame = 0;
  let generation = 0;
  const displayed = new WeakMap<Element, number>();
  const collect = (): Item[] => [
    ...[...container.querySelectorAll<HTMLElement>('[data-stat-value]')].map(element => ({
      element, target: Number(element.dataset.statValue), format: element.dataset.statFormat, finalText: element.textContent ?? '',
    })),
    ...[...container.querySelectorAll<HTMLElement>('[data-stat-width],[data-stat-height]')].map(element => ({
      element, target: Number(element.dataset.statWidth ?? element.dataset.statHeight),
      property: element.dataset.statWidth === undefined ? 'height' as const : 'width' as const,
    })),
  ].map(item => ({ ...item, start: displayed.get(item.element) ?? item.target }));
  const setText = (element: HTMLElement, text: string) => {
    const node = element.firstChild;
    if (node?.nodeType === Node.TEXT_NODE) (node as Text).data = text;
    else element.textContent = text;
  };
  const draw = (items: Item[], progress: number, reveal: boolean) => {
    for (const item of items) {
      const value = reveal ? item.target * progress : item.start * (1 - progress);
      displayed.set(item.element, value);
      if (item.property) item.element.style[item.property] = value + '%';
      else setText(item.element, reveal && progress === 1 ? item.finalText! : formatStat(value, item.format));
    }
  };
  const cancel = () => {
    generation++;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };
  /** commit renders the next statistics synchronously into the container. */
  function show(commit: () => void, animate: boolean) {
    cancel();
    const finish = () => {
      frame = 0;
      container.setAttribute('aria-busy', 'false');
    };
    if (!animate || typeof requestAnimationFrame !== 'function' || reduced()) {
      commit();
      for (const item of collect()) displayed.delete(item.element);
      finish();
      return;
    }
    const oldItems = collect();
    const current = generation;
    const started = performance.now();
    let newItems: Item[] | undefined;
    container.setAttribute('aria-busy', 'true');
    const tick = (timestamp: number) => {
      if (current !== generation) return;
      if (reduced()) {
        if (newItems) draw(newItems, 1, true);
        else commit();
        finish();
        return;
      }
      const elapsed = timestamp - started;
      if (elapsed < resetDuration) draw(oldItems, ease(Math.max(0, elapsed / resetDuration)), false);
      else {
        if (!newItems) {
          commit();
          newItems = collect();
          draw(newItems, 0, true);
        }
        const progress = Math.max(0, Math.min(1, (elapsed - resetDuration - pauseDuration) / revealDuration));
        draw(newItems, ease(progress), true);
        if (progress === 1) {
          finish();
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }
  return { show, cancel };
}
