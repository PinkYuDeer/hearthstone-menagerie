import type { PhaseProps } from '../phase-props';
import type { PageRegistration } from '../types';
import { statuses } from '../registrations/types';
import '../styles/preparation.css';

const buckets = ['required', 'waiting', 'available', 'completed'] as const;
type SummaryProps = Pick<PhaseProps, 'registrations' | 'control' | 'busy' | 'submit'> & {
  label: string;
  workHref: string;
  advanceLabel: string;
  blockedIntro: string;
  waiver?: PageRegistration;
  jump: (row: PageRegistration) => void;
  name: (id: string) => string;
};

// Count the rows in this viewer's projection, not participants in the room or locally inferred obligations.
function VisibleProgress({ registrations, label, workHref, jump, name }: SummaryProps) {
  const important = registrations.filter(row => row.status === 'required' || row.status === 'waiting' && row.blocking);
  return <section class="phase-panel preparation-progress" aria-label={label}>
    <h3>当前视角的{label}</h3>
    <p>以下是你能看到的登记事项数，不是全房间已完成人数。</p>
    <dl class="preparation-counts">{buckets.map(status => <div key={status} data-status={status}>
      <dt>{statuses[status]}</dt><dd>{registrations.filter(row => row.status === status).length}</dd>
    </div>)}</dl>
    {important.length > 0 ? <>
      <h4>优先核对</h4>
      <ul class="preparation-priorities">{important.map(row => <li key={row.id}>
        <span>{statuses[row.status]}{row.subject.playerId && ` · ${name(row.subject.playerId)}`}</span>
        <button type="button" onClick={() => jump(row)}>{row.title}</button>
      </li>)}</ul>
    </> : <p class="phase-help">这个视角暂无必须先处理的事项。可在下方清单查看等待中的登记与已完成的记录。</p>}
    <a href={workHref}>查看全部登记</a>
  </section>;
}

function ForwardGate({ control, advanceLabel, blockedIntro, waiver, busy, jump, submit }: SummaryProps) {
  const command = control.command;
  if (!command && !control.next && !control.blockers.length && !waiver) return null;
  return <section class="phase-panel preparation-gate" aria-label="阶段推进">
    <h3>阶段推进</h3>
    {control.blockers.length > 0 && <>
      <p>{blockedIntro}</p>
      <ul>{control.blockers.map(reason => <li key={reason}>{reason}</li>)}</ul>
    </>}
    {command && <button class="preparation-advance" type="button" disabled={busy}
      onClick={() => { void submit(command).catch(() => undefined); }}>{advanceLabel}</button>}
    {waiver && <div class="preparation-waiver">
      <strong>另行确认未发动名单</strong>
      <p>{waiver.confirmation}</p>
      <p>只有名单中的人本局确实不发动时，才在登记表内确认。查看名单不会推进阶段。</p>
      <button type="button" disabled={busy} onClick={() => jump(waiver)}>查看未发动名单</button>
    </div>}
  </section>;
}

export function PreparationSummary(props: SummaryProps) {
  return <div class="preparation-summary"><VisibleProgress {...props} /><ForwardGate {...props} /></div>;
}
