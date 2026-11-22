import { useEffect, useRef } from 'preact/hooks';

// The game's EDRFX_DarkGift_Discover_Motes particles, drawn by the shared native renderer (the old collector's) into one
// canvas and copied onto every visible dark gift. The renderer and its assets load only when a dark gift first appears;
// nothing runs when the reader asked for reduced motion, the page is hidden or WebGL2 is unavailable.
interface Renderer { render(seconds: number, options: { effects: { darkGift: boolean }; seed: number }): void }
interface RendererClass { create(canvas: HTMLCanvasElement, options: { assetBase: string }): Promise<Renderer> }
interface Entry { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; seed: number; visible: boolean }

const width = 300, height = 330, interval = 1000 / 24;
const entries = new Map<HTMLElement, Entry>();
let engine: Promise<Renderer> | null = null, shared: HTMLCanvasElement | null = null, observer: IntersectionObserver | null = null;
let frame = 0, last = -Infinity, failed = false, listening = false;

export const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
const rendererClass = () => (globalThis as { NativeKeywordRenderer?: RendererClass }).NativeKeywordRenderer;

function load(): Promise<Renderer> {
  engine ??= new Promise<void>((resolve, reject) => {
    if (rendererClass()) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = '/js/native-keyword-renderer.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('native renderer unavailable'));
    document.head.append(script);
  }).then(() => {
    const native = rendererClass();
    if (!native) throw new Error('native renderer unavailable');
    shared = document.createElement('canvas');
    shared.width = width;
    shared.height = height;
    return native.create(shared, { assetBase: '/assets/battlegrounds/native-fx/' });
  });
  return engine;
}

function paint(renderer: Renderer, entry: Entry, seconds: number) {
  if (!shared) return;
  renderer.render(seconds, { effects: { darkGift: true }, seed: entry.seed });
  entry.context.clearRect(0, 0, width, height);
  entry.context.drawImage(shared, 0, 0);
  entry.canvas.hidden = false;
}

function schedule() {
  if (frame || failed || document.hidden || reducedMotion() || ![...entries.values()].some(entry => entry.visible)) return;
  frame = requestAnimationFrame(timestamp => {
    frame = 0;
    void engine?.then(renderer => {
      if (timestamp - last >= interval) {
        last = timestamp;
        for (const entry of entries.values()) if (entry.visible) paint(renderer, entry, timestamp / 1000);
      }
      schedule();
    }).catch(() => undefined);
  });
}

function visibility(records: IntersectionObserverEntry[]) {
  for (const record of records) {
    const entry = entries.get(record.target as HTMLElement);
    if (entry) entry.visible = record.isIntersecting;
  }
  schedule();
}

function stop() {
  failed = true;
  for (const [target, entry] of entries) {
    entry.canvas.remove();
    observer?.unobserve(target);
  }
  entries.clear();
}

/** Draws the motes over `target` until the returned function detaches them. */
export function attachDarkGiftMotes(target: HTMLElement): () => void {
  const detach = () => {
    entries.get(target)?.canvas.remove();
    entries.delete(target);
    observer?.unobserve(target);
  };
  if (failed || entries.has(target) || reducedMotion() || typeof requestAnimationFrame !== 'function'
    || typeof IntersectionObserver !== 'function') return () => undefined;
  const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
  if (!context) return () => undefined;
  canvas.className = 'dark-gift-motes';
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.hidden = true;
  target.append(canvas);
  entries.set(target, { canvas, context, seed: Math.floor(Math.random() * 1e6), visible: false });
  observer ??= new IntersectionObserver(visibility);
  if (!listening) {
    listening = true;
    document.addEventListener('visibilitychange', schedule);
  }
  observer.observe(target);
  load().then(schedule, stop);
  return detach;
}

/** A ref whose element carries the dark gift motes while it is mounted. */
export function useDarkGiftMotes<T extends HTMLElement>(enabled = true) {
  const ref = useRef<T>(null);
  useEffect(() => enabled && ref.current ? attachDarkGiftMotes(ref.current) : undefined, [enabled]);
  return ref;
}

