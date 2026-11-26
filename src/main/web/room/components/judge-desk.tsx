import type { ComponentChildren } from 'preact';
import type { PhaseProps } from '../phase-props';
import type { PageRegistration } from '../types';
import { RegistrationView } from '../registrations/list';
import { statuses } from '../registrations/types';
import '../styles/judge-desk.css';

type DeskProps = Pick<PhaseProps, 'display' | 'control' | 'busy' | 'submit' | 'upload'> & {
  /** The advance button's words, e.g. 确认身份，进入赛前准备. */
  advanceLabel: string;
  /** The judge's registrations for this phase, sorted into the desk's zones by status. */
  registrations?: PageRegistration[];
  focusRow?: { id: string };
  /** Quick operations the judge may take now (重新抽签…), shown first under 可以做. */
  children?: ComponentChildren;
};

const zones = ['required', 'available', 'waiting', 'completed'] as const;

/**
 * The judge's desk at the top of a phase. The left holds everything the judge has to handle, in zones: 必须做 (what still
 * blocks the advance and the required registrations), 可以做, 等待处理 and 已完成. The stage advance is the last box on the
 * right, built like the zones, and once nothing blocks it the button blinks, so the next step is never missed.
 */
export function JudgeDesk({ display, control, busy, submit, upload, advanceLabel, registrations = [], focusRow, children }: DeskProps) {
  const { command } = control;
  // A blocker that a registration below already names is not listed twice.
  const blockers = control.blockers.filter(reason => !registrations.some(row => row.blocking === reason));
  const ready = !!command && !control.blockers.length;
  const quick = children != null && children !== false;
  const scope = JSON.stringify([display.roomId, display.gameNumber, display.viewingAs.role]);
  const filled = zones.map(zone => {
    const rows = registrations.filter(row => row.status === zone);
    const items = rows.length + (zone === 'required' ? blockers.length : 0) + (zone === 'available' && quick ? 1 : 0);
    return { zone, rows, items };
  }).filter(({ items }) => items > 0);
  if (!filled.length && !command && !control.next) return null;
  const pending = control.blockers.length;
  const state = ready ? '无阻塞，可以推进' : pending ? `还有 ${pending} 项待处理` : '暂时不能推进';
  return <section class="phase-panel judge-desk" id="judge-desk" aria-label="裁判台" data-ready={ready || undefined}>
    <h2>裁判台</h2>
    <div class="judge-desk-body">
      {filled.length > 0 ? <div class="judge-desk-zones">{filled.map(({ zone, rows }) =>
        <section key={zone} class="judge-desk-zone" data-zone={zone} aria-label={statuses[zone]}>
          <h3>{statuses[zone]}</h3>
          {zone === 'required' && blockers.length > 0 && <ul class="judge-desk-blockers">
            {blockers.map(reason => <li key={reason}>{reason}</li>)}</ul>}
          {zone === 'available' && quick && <div class="judge-desk-actions">{children}</div>}
          {rows.map(row => <RegistrationView key={scope + row.id} registration={row} display={display} submit={submit}
            upload={upload} focusRow={focusRow} />)}
        </section>)}
      </div> : <p class="judge-desk-note">{ready ? '一切就绪，可以推进到下一阶段。' : '暂时没有需要处理的事项。'}</p>}
      <div class="judge-desk-advance" role="group" aria-label="阶段推进" data-ready={ready || undefined}>
        <h3>阶段推进</h3>
        <p>{state}</p>
        <button type="button" class="judge-desk-next" disabled={busy || !command} data-ready={ready || undefined}
          onClick={() => { if (command) void submit(command).catch(() => undefined); }}>{advanceLabel}</button>
      </div>
    </div>
  </section>;
}
