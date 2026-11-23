import type { ComponentChildren } from 'preact';
import '../styles/stage-progress.css';

interface ProgressProps {
  label: string;
  count: number;
  total: number;
  help?: string;
  state?: 'waiting' | 'pending' | 'ready';
  children?: ComponentChildren;
}

export function StageProgress({ label, count, total, help, state = 'pending', children }: ProgressProps) {
  return <div class="room-stage-progress" data-state={state}>
    <div class="room-stage-progress-main">
      <div class="room-stage-progress-heading"><span>{label}</span><strong>{count}<small> / {total}</small></strong></div>
      {total > 0 && <progress aria-label={label} value={count} max={total} />}
      {help && <p>{help}</p>}
    </div>
    {children && <div class="room-stage-progress-actions">{children}</div>}
  </div>;
}
