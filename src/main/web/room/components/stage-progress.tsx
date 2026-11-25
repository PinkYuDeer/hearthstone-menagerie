import { createContext, type ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useContext, useLayoutEffect, useState } from 'preact/hooks';
import '../styles/stage-progress.css';

type ProgressState = 'waiting' | 'pending' | 'ready';

interface ProgressProps {
  label: string;
  count: number;
  total: number;
  help?: string;
  state?: ProgressState;
  /** The satellite ring's colour when a stage shows several sub-progresses at once: 0, 1 or 2. */
  tone?: number;
  children?: ComponentChildren;
}

/** One sub-progress as the header draws it: a satellite ring around the current stage. */
export interface OrbitRing {
  label: string;
  count: number;
  total: number;
  state: ProgressState;
  tone: number;
}

/** The room header's progress host: the line under the stage track, and the rings drawn around the current stage. */
export interface ProgressHost {
  slot: HTMLElement | null;
  ring: (key: object, ring: OrbitRing | null) => void;
}

export const ProgressSlot = createContext<ProgressHost | null>(null);
const dotLimit = 16;

/**
 * A stage's sub-progress. Inside the room header it becomes a satellite ring around the current stage (solid for what is
 * done, dashed for what is left) and one note on the line under the track, in the ring's colour, with any actions. Without a
 * header it renders in place as a dotted line. The native progress element stays for assistive technology either way.
 */
export function StageProgress({ label, count, total, help, state = 'pending', tone = 0, children }: ProgressProps) {
  const host = useContext(ProgressSlot);
  const [key] = useState(() => ({}));
  useLayoutEffect(() => host?.ring(key, { label, count, total, state, tone }), [host, key, label, count, total, state, tone]);
  useLayoutEffect(() => () => host?.ring(key, null), [host, key]);
  const meter = total > 0 && <progress aria-label={label} value={count} max={total} />;
  const complete = total > 0 && count >= total;
  if (host?.slot) return createPortal(<div class="room-orbit-note" data-tone={tone} data-state={state}
    data-complete={complete || undefined}>
    <span class="room-orbit-note-label">{label}</span><strong>{count}<small> / {total}</small></strong>
    {help && <span class="room-orbit-note-help">{help}</span>}
    {meter}
    {children && <span class="room-orbit-note-actions">{children}</span>}
  </div>, host.slot);
  const dots = total > 0 && total <= dotLimit;
  return <div class="room-stage-progress" data-state={state}>
    <div class="room-stage-progress-main">
      <div class="room-stage-progress-heading"><span>{label}</span><strong>{count}<small> / {total}</small></strong></div>
      {total > 0 && <div class="room-stage-progress-track" data-dots={dots || undefined}
        style={{ '--progress-ratio': String(Math.min(1, count / total)) }}>
        {dots && <ol aria-hidden="true" style={{ '--progress-count': total }}>
          {Array.from({ length: total }, (_, index) => <li key={index}
            class={index < count ? 'done' : index === count && state !== 'ready' ? 'current' : undefined} />)}
        </ol>}
        {meter}
      </div>}
      {help && <p>{help}</p>}
    </div>
    {children && <div class="room-stage-progress-actions">{children}</div>}
  </div>;
}
