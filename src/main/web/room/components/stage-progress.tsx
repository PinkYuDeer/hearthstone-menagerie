import { createContext, type ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useContext } from 'preact/hooks';
import '../styles/stage-progress.css';

interface ProgressProps {
  label: string;
  count: number;
  total: number;
  help?: string;
  state?: 'waiting' | 'pending' | 'ready';
  children?: ComponentChildren;
}

/** The room header's slot under the stage steps; every phase's sub-progress renders there when the header is present. */
export const ProgressSlot = createContext<HTMLElement | null>(null);
const dotLimit = 16;

/**
 * A stage's sub-progress drawn like the stage steps above it: one dot per item on the same line, done dots filled and the
 * next one ringed. Larger totals fall back to a continuous line. The native progress element stays for assistive technology.
 */
export function StageProgress({ label, count, total, help, state = 'pending', children }: ProgressProps) {
  const slot = useContext(ProgressSlot);
  const dots = total > 0 && total <= dotLimit;
  const body = <div class="room-stage-progress" data-state={state}>
    <div class="room-stage-progress-main">
      <div class="room-stage-progress-heading"><span>{label}</span><strong>{count}<small> / {total}</small></strong></div>
      {total > 0 && <div class="room-stage-progress-track" data-dots={dots || undefined}
        style={{ '--progress-ratio': String(Math.min(1, count / total)) }}>
        {dots && <ol aria-hidden="true" style={{ '--progress-count': total }}>
          {Array.from({ length: total }, (_, index) => <li key={index}
            class={index < count ? 'done' : index === count && state !== 'ready' ? 'current' : undefined} />)}
        </ol>}
        <progress aria-label={label} value={count} max={total} />
      </div>}
      {help && <p>{help}</p>}
    </div>
    {children && <div class="room-stage-progress-actions">{children}</div>}
  </div>;
  return slot ? createPortal(body, slot) : body;
}
