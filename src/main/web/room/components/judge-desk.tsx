import type { ComponentChildren } from 'preact';
import type { PhaseProps } from '../phase-props';
import '../styles/judge-desk.css';

type DeskProps = Pick<PhaseProps, 'control' | 'busy' | 'submit'> & {
  /** The advance button's words, e.g. 确认身份，进入赛前准备. */
  advanceLabel: string;
  /** The line before the list of what still blocks the advance. */
  blockersLead: string;
  /** The operations the judge needs right now. */
  children?: ComponentChildren;
};

/**
 * The judge's desk at the top of a phase: the operations needed right now on the left and the stage advance on the right.
 * Once nothing blocks the advance its button blinks, so the next step is never missed.
 */
export function JudgeDesk({ control, busy, submit, advanceLabel, blockersLead, children }: DeskProps) {
  const { command, blockers } = control;
  const ready = !!command && !blockers.length;
  const work = children != null && children !== false;
  if (!work && !command && !control.next && !blockers.length) return null;
  return <section class="phase-panel judge-desk" id="judge-desk" aria-label="裁判台" data-ready={ready || undefined}>
    <div class="judge-desk-work">
      <h2>裁判台</h2>
      {work && <div class="judge-desk-actions">{children}</div>}
      {blockers.length > 0 && <div class="judge-desk-blockers"><p>{blockersLead}</p>
        <ul>{blockers.map(reason => <li key={reason}>{reason}</li>)}</ul></div>}
      {!work && !blockers.length && <p class="judge-desk-note">{ready ? '一切就绪，可以推进到下一阶段。' : '暂时没有需要处理的事项。'}</p>}
    </div>
    <div class="judge-desk-advance" role="group" aria-label="阶段推进">
      <button type="button" class="judge-desk-next" disabled={busy || !command} data-ready={ready || undefined}
        onClick={() => { if (command) void submit(command).catch(() => undefined); }}>{advanceLabel}</button>
    </div>
  </section>;
}
