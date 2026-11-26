import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
import { SeatAction } from './seat-action';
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
  /** Registrations shown as one pill in their zone, opening their form or confirmation in a dialog (选择共生动物). */
  pills?: { row: PageRegistration; label: string }[];
  /** Quick operations the judge may take now (重新抽签…), shown first under 可以做. */
  children?: ComponentChildren;
};

const zones = ['required', 'available', 'waiting', 'completed'] as const;

/**
 * The judge's desk at the top of a phase. The left holds everything the judge has to handle, in zones: 必须做 (what still
 * blocks the advance and the required registrations), 可以做, 等待处理 and 已完成. The stage advance is the last box on the
 * right, built like the zones: its button blinks once nothing blocks it, and hovering it tells what still does.
 */
export function JudgeDesk({ display, control, busy, submit, upload, advanceLabel, registrations = [], focusRow, pills = [],
  children }: DeskProps) {
  const tip = useId();
  const { command } = control;
  // A blocker that a registration below already names is not listed twice.
  const blockers = control.blockers.filter(reason => !registrations.some(row => row.blocking === reason));
  const ready = !!command && !control.blockers.length;
  const quick = children != null && children !== false;
  const scope = JSON.stringify([display.roomId, display.gameNumber, display.viewingAs.role]);
  const filled = zones.map(zone => {
    const rows = registrations.filter(row => row.status === zone);
    const own = pills.filter(pill => pill.row.status === zone);
    const items = rows.length + own.length + (zone === 'required' ? blockers.length : 0) + (zone === 'available' && quick ? 1 : 0);
    return { zone, rows, own, items };
  }).filter(({ items }) => items > 0);
  if (!filled.length && !command && !control.next) return null;
  const pending = control.blockers.length;
  const actions = { display, busy, submit, upload };
  return <section class="phase-panel judge-desk" id="judge-desk" aria-label="裁判台" data-ready={ready || undefined}>
    <h2>裁判台</h2>
    <div class="judge-desk-body">
      {filled.length > 0 ? <div class="judge-desk-zones">{filled.map(({ zone, rows, own }) =>
        <section key={zone} class="judge-desk-zone" data-zone={zone} aria-label={statuses[zone]}>
          <h3>{statuses[zone]}</h3>
          {zone === 'required' && blockers.length > 0 && <ul class="judge-desk-blockers">
            {blockers.map(reason => <li key={reason}>{reason}</li>)}</ul>}
          {(own.length > 0 || zone === 'available' && quick) && <div class="judge-desk-actions">
            {zone === 'available' && children}
            {own.map(({ row, label }) => <SeatAction key={row.id} {...actions} row={row} buttonLabel={label} confirmInDialog formInDialog
              confirmLabel="确认" submitLabel="确认" />)}
          </div>}
          {rows.map(row => <RegistrationView key={scope + row.id} registration={row} display={display} submit={submit}
            upload={upload} focusRow={focusRow} />)}
        </section>)}
      </div> : <p class="judge-desk-note">{ready ? '一切就绪，可以推进到下一阶段。' : '暂时没有需要处理的事项。'}</p>}
      <div class="judge-desk-advance" role="group" aria-label="阶段推进" data-ready={ready || undefined}>
        <h3>阶段推进</h3>
        <button type="button" class="judge-desk-next" disabled={busy || !command} data-ready={ready || undefined} aria-describedby={tip}
          onClick={() => { if (command) void submit(command).catch(() => undefined); }}>{advanceLabel}</button>
        <span class="judge-desk-tip" id={tip} role="tooltip">{ready ? '无阻塞，可以推进到下一阶段。' : pending ? <>
          还有 {pending} 项待处理：<ul>{control.blockers.map(reason => <li key={reason}>{reason}</li>)}</ul></> : '暂时不能推进。'}</span>
      </div>
    </div>
  </section>;
}
