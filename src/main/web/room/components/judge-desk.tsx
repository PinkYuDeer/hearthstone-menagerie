import { Fragment, type ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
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
  /** Controls placed as pills in a zone by their registration's status (选择共生动物 and its dialog). */
  pills?: { key: string; status: PageRegistration['status']; node: ComponentChildren }[];
  /** Quick operations the judge may take now (重新抽签…), shown first under 可以做. */
  children?: ComponentChildren;
};

const zones = ['required', 'available', 'waiting', 'completed'] as const;

/**
 * The judge's desk at the top of a phase. The left holds what the judge can act on, in zones: 必须做 (the judge's own required
 * registrations), 可以做, 等待处理 and 已完成; waiting for others is not the judge's work and stays out of them. The stage
 * advance is the last box on the right, built like the zones: grey while others are still due, a blinking dashed yellow once
 * it can be pressed, and hovering it tells what still blocks it.
 */
export function JudgeDesk({ display, control, busy, submit, upload, advanceLabel, registrations = [], focusRow, pills = [],
  children }: DeskProps) {
  const tip = useId();
  const { command } = control;
  const ready = !!command && !control.blockers.length;
  const quick = children != null && children !== false;
  const scope = JSON.stringify([display.roomId, display.gameNumber, display.viewingAs.role]);
  const filled = zones.map(zone => {
    const rows = registrations.filter(row => row.status === zone);
    const own = pills.filter(pill => pill.status === zone);
    const items = rows.length + own.length + (zone === 'available' && quick ? 1 : 0);
    return { zone, rows, own, items };
  }).filter(({ items }) => items > 0);
  if (!filled.length && !command && !control.next) return null;
  const pending = control.blockers.length;
  return <section class="phase-panel judge-desk" id="judge-desk" aria-label="裁判台" data-ready={ready || undefined}>
    <h2>裁判台</h2>
    <div class="judge-desk-body">
      {filled.length > 0 ? <div class="judge-desk-zones">{filled.map(({ zone, rows, own }) =>
        <section key={zone} class="judge-desk-zone" data-zone={zone} aria-label={statuses[zone]}>
          <h3>{statuses[zone]}</h3>
          {(own.length > 0 || zone === 'available' && quick) && <div class="judge-desk-actions">
            {zone === 'available' && children}
            {own.map(pill => <Fragment key={pill.key}>{pill.node}</Fragment>)}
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
