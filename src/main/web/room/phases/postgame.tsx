import { useState } from 'preact/hooks';
import type { PhaseProps } from '../phase-props';
import type { PageDisplay, PageRegistration, PhaseControl } from '../types';
import { AnimalCard } from '../components/animal-card';
import { Officials } from '../components/officials';
import { RoomScores, ResultWarning } from '../components/results';
import { RegistrationList } from '../registrations/list';
import { statuses } from '../registrations/types';
import '../styles/postgame.css';

type Jump = (row: PageRegistration) => void;
type NameFor = (id: string) => string;
const roleNames = { judge: '裁判视角', player: '选手视角', observer: '观战视角' };
const buckets = ['required', 'waiting', 'available', 'completed'] as const;

function Progress({ entries, jump, name }: { entries: PageRegistration[]; jump: Jump; name: NameFor }) {
  const important = entries.filter(row => row.status === 'required' || row.status === 'waiting' && row.blocking);
  return <section class="phase-panel postgame-progress" aria-label="局后进度">
    <h3>当前视角的局后进度</h3>
    <p>以下是你能看到的登记事项数，不是全房间已完成人数。</p>
    <dl class="postgame-counts">{buckets.map(status => <div key={status} data-status={status}>
      <dt>{statuses[status]}</dt><dd>{entries.filter(row => row.status === status).length}</dd>
    </div>)}</dl>
    {important.length > 0 ? <>
      <h4>优先核对</h4>
      <ul class="postgame-priorities">{important.map(row => <li key={row.id}>
        <span>{statuses[row.status]}{row.subject.playerId && ` · ${name(row.subject.playerId)}`}</span>
        <button type="button" onClick={() => jump(row)}>{row.title}</button>
      </li>)}</ul>
    </> : <p class="phase-help">这个视角暂无必须先处理的事项。可在下方清单查看等待中的登记与已完成的记录。</p>}
    <a href="#postgame-work">查看全部登记</a>
  </section>;
}

function PhaseGate({ control, waiver, busy, jump, submit }: {
  control: PhaseControl;
  waiver?: PageRegistration;
  busy: boolean;
  jump: Jump;
  submit: PhaseProps['submit'];
}) {
  const command = control.command;
  if (!command && !control.next && !control.blockers.length && !waiver) return null;
  return <section class="phase-panel postgame-gate" aria-label="阶段推进">
    <h3>阶段推进</h3>
    {control.blockers.length > 0 && <>
      <p>正常进入积分结算前，还需处理：</p>
      <ul>{control.blockers.map(reason => <li key={reason}>{reason}</li>)}</ul>
    </>}
    {command && <button class="postgame-advance" type="button" disabled={busy}
      onClick={() => { void submit(command).catch(() => undefined); }}>进入积分结算</button>}
    {waiver && <div class="postgame-waiver">
      <strong>另行确认未发动名单</strong>
      <p>{waiver.confirmation}</p>
      <p>只有名单中的人本局确实不发动时，才在登记表内确认。查看名单不会推进阶段。</p>
      <button type="button" disabled={busy} onClick={() => jump(waiver)}>查看未发动名单</button>
    </div>}
  </section>;
}

function LockedRolls({ rolls }: { rolls: NonNullable<PageDisplay['postgame']>['rolls'] }) {
  if (!rolls.length) return null;
  return <section class="phase-panel postgame-rolls" aria-label="公开骰点">
    <h2>公开骰点</h2><p>点数已由服务器锁定。刷新页面不会重掷。</p>
    <div aria-live="polite" aria-relevant="additions"><ol class="postgame-roll-list">{rolls.map(roll => <li key={roll.id}>
      <span>服务器已锁定</span><ol class="postgame-faces" aria-label="锁定的骰点">{roll.dice.map((die, i) =>
        <li key={i} aria-label={`第 ${i + 1} 颗：${die} 点`}>{die}</li>)}
      </ol>
    </li>)}</ol></div>
  </section>;
}

function RoundPlacements({ display, registrations, jump }: Pick<PhaseProps, 'display' | 'registrations'> & { jump: Jump }) {
  const ordered = [...display.participants].sort((a, b) => (a.placement ?? Infinity) - (b.placement ?? Infinity));
  return <section id="postgame-placements" class="phase-panel" aria-label="本局名次">
    <h2>本局名次</h2><p class="phase-help">名次按当前登记展示，积分尚未结算。</p>
    <ol class="postgame-seats">{ordered.map(person => {
      const relevant = registrations.filter(row => row.subject.playerId === person.id && row.blocking
        && (row.status === 'required' || row.status === 'waiting'));
      return <li key={person.id}>
        <div><span class="postgame-place">{person.placement === null ? '名次待登记' : `第 ${person.placement} 名`}</span>
          <strong>{person.name}{person.id === display.viewingAs.playerId && '（我）'}</strong></div>
        <AnimalCard animalKey={person.animalKey} />
        {relevant.map(row => <button type="button" key={row.id} onClick={() => jump(row)}>{row.title}</button>)}
      </li>;
    })}</ol>
  </section>;
}

export function Postgame({ display, registrations, control, busy, submit, upload }: PhaseProps) {
  const [focusRow, setFocus] = useState<{ id: string }>();
  const jump = (row: PageRegistration) => setFocus({ id: row.id });
  const names = new Map(display.participants.map(person => [person.id, person.name]));
  if (display.symbiosis) names.set(display.symbiosis.id, display.symbiosis.name);
  const name = (id: string) => names.get(id) ?? '未识别选手';
  const waiver = registrations.find(row => row.id === 'waive:postgame' && row.command && row.confirmation);
  return <div class="phase-page postgame-page">
    <section class="phase-panel postgame-intro" aria-label="局后核对">
      <p class="postgame-kicker">
        {display.gameNumber === null ? '本局' : `第 ${display.gameNumber} 局`} / {roleNames[display.viewingAs.role]}
      </p>
      <h2>局后核对</h2>
      <p>炉石对局已结束。核对本局的名次、技能、战斗和证据；没有记录不等于没有触发。</p>
      <nav aria-label="局后导航"><a href="#postgame-work">登记清单</a><a href="#postgame-placements">本局名次</a>
        <a href="#postgame-results">赛事积分</a></nav>
      <ResultWarning conflicts={display.resultConflicts} name={name} workHref="#postgame-work" />
    </section>
    <div class="postgame-summary">
      <Progress entries={registrations} jump={jump} name={name} />
      <PhaseGate control={control} waiver={waiver} busy={busy} jump={jump} submit={submit} />
    </div>
    <LockedRolls rolls={display.postgame?.rolls ?? []} />
    <div id="postgame-work">
      <RegistrationList display={display} registrations={registrations} focusRow={focusRow} submit={submit} upload={upload} />
    </div>
    <RoundPlacements display={display} registrations={registrations} jump={jump} />
    <Officials display={display} name={name} />
    <RoomScores display={display} name={name} id="postgame-results" />
  </div>;
}
