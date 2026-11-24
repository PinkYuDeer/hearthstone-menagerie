import { BeijingTime } from '../components/beijing-time';
import { useEffect, useState } from 'preact/hooks';
import type { PhaseProps } from '../phase-props';
import { IdentityEffects, IdentityName } from '../components/identity-effect';
import { useBattleTagCopy } from '../components/battletag-copy';
import type { PageDisplay, PageRegistration } from '../types';
import { useCatalogAnimal } from '../components/animal-card';
import { DrawReveal } from '../components/draw-reveal';
import { Officials } from '../components/officials';
import { StageProgress } from '../components/stage-progress';
import { RoomScores } from '../components/results';
import { SeatAction } from '../components/seat-action';
import { RegistrationList } from '../registrations/list';
import '../styles/draw.css';

type DrawState = NonNullable<PageDisplay['draw']>;
type Refresh = NonNullable<DrawState['refresh']>;
type ActionProps = Pick<PhaseProps, 'display' | 'submit' | 'busy' | 'upload'>;

function Wallet({ refresh }: { refresh: Refresh }) {
  return <section class="phase-panel draw-wallet" aria-label="我的刷新币">
    <h2>{refresh.simulated ? '我的模拟刷新币' : '我的刷新币'}</h2>
    <dl>
      <div><dt>{refresh.simulated ? '模拟余额' : '可用余额'}</dt><dd>{refresh.balance === null ? '尚未取得' : `${refresh.balance} 枚`}</dd></div>
      <div><dt>本局剩余刷新机会</dt><dd>{refresh.remaining} 次</dd></div>
    </dl>
    {refresh.simulated ? <p>本房间仅模拟刷新，不扣除账户刷新币。</p> : <p>
      付费刷新会消耗一枚刷新币，结果不能撤销。<a href="/refresh-coins#coin-ledger-title">查看刷新币明细与获取方式</a>
    </p>}
    {refresh.reason && <p class="draw-wallet-reason">{refresh.reason}</p>}
    {refresh.opensAt && <p class="phase-help">本次操作开放时间：<BeijingTime at={refresh.opensAt} />（北京时间）</p>}
  </section>;
}

function ActionGroup({ rows, title, ...props }: ActionProps & { rows: PageRegistration[]; title: string }) {
  if (!rows.length) return null;
  return <div class="draw-action-group"><h3>{title}</h3>
    <div class="draw-buttons">{rows.map(row => <SeatAction key={row.id} row={row} {...props} />)}</div>
  </div>;
}

function DrawSeat({ display, draw, person, index }: {
  display: PageDisplay;
  draw: DrawState;
  person: PageDisplay['participants'][number];
  index: number;
}) {
  const state = draw.seats.find(row => row.playerId === person.id);
  const own = display.viewingAs.playerId === person.id;
  const copy = useBattleTagCopy(person.name);
  const animal = useCatalogAnimal(person.animalKey);
  // --i staggers the old number reveal seat by seat.
  return <li class="animal-platform" data-animal={animal?.id} data-player-id={person.id} data-confirmed={state?.confirmed}
    data-own={own || undefined} style={{ '--i': String(index) }}
    {...copy.card}>
    {copy.hint}
    <div class="draw-seat-heading">
      <div><small>{person.seat === null ? '参赛席位' : `${person.seat} 号位`}</small>
        <h3><IdentityName id={person.id} name={person.name} />{own && <span>我</span>}</h3></div>
      <small>{person.connected ? '在线' : '离线'}</small>
    </div>
    <DrawReveal display={display} participant={person} />
    {draw.readinessRequired && state && <p class="draw-seat-status">{state.confirmed ? '已确认准备' : '尚无准备记录'}</p>}
    {copy.status}
  </li>;
}

function Results({ display, draw }: { display: PageDisplay; draw: DrawState }) {
  const people = [...display.participants].sort((a, b) => (a.seat ?? Infinity) - (b.seat ?? Infinity));
  return <div id="draw-results" role="region" aria-label="抽签结果">
    <ol class="draw-seats">{people.map((person, index) => <DrawSeat key={person.id} display={display} draw={draw}
      person={person} index={index} />)}</ol>
  </div>;
}

function DrawGate({ control, submit, busy }: Pick<PhaseProps, 'control' | 'submit' | 'busy'>) {
  const command = control.command;
  if (!command && !control.next && !control.blockers.length) return null;
  return <section class="phase-panel draw-gate" aria-label="阶段推进">
    <h2>阶段推进</h2>
    {!!control.blockers.length && <><p>进入赛前准备前，还需处理：</p>
      <ul>{control.blockers.map(reason => <li key={reason}>{reason}</li>)}</ul></>}
    {command && <button type="button" class="draw-advance" disabled={busy}
      onClick={() => { void submit(command).catch(() => undefined); }}>确认身份，进入赛前准备</button>}
  </section>;
}

function DrawPage({ display, registrations, control, busy, submit, upload, inRoomLayout }: PhaseProps) {
  const [focus, setFocus] = useState<{ id: string }>();
  const draw = display.draw;
  const mine = display.viewingAs.playerId;
  const work = registrations.filter(row => row.id.startsWith('draw:'));
  const ready = work.filter(row => row.id.startsWith('draw:ready:'));
  const personal = ready.filter(row => mine !== null && row.subject.playerId === mine);
  const delegated = ready.filter(row => !personal.includes(row));
  const changes = work.filter(row => !ready.includes(row));
  const extras = registrations.filter(row => !work.includes(row));
  const god = extras.find(row => row.id === 'setup:god-role');
  const name = (id: string) => display.participants.find(player => player.id === id)?.name ?? '未识别选手';
  const actions = { display, submit, busy, upload };
  const confirmed = draw?.seats.filter(seat => seat.confirmed).length ?? 0;
  const [elapsedReveal, setElapsedReveal] = useState('');
  const deadline = draw?.revealAt ?? '';
  const wait = Date.parse(deadline) - Date.parse(draw?.serverNow ?? '');
  useEffect(() => {
    if (!(wait > 0)) return;
    const timer = setTimeout(() => setElapsedReveal(deadline), wait);
    return () => clearTimeout(timer);
  }, [deadline, wait]);
  const assigned = display.participants.some(person => person.animalKey !== null);
  const revealed = deadline ? wait <= 0 || elapsedReveal === deadline : assigned;
  const canRetain = draw?.readinessRequired && revealed;
  const visible = revealed ? display.participants.filter(person => person.animalKey !== null).length : 0;
  const complete = !!draw?.seats.length && (canRetain ? confirmed : visible) === draw.seats.length;
  const progress = complete ? '等待裁判确认' : canRetain ? '等待选手准备就绪' : '身份揭晓进度';
  return <div class="phase-page draw-page">
    <section class="phase-panel draw-intro" aria-label="首局抽签">
      <p class="room-phase-kicker">ROUND 01</p>
      <h2>首局抽签</h2>
      {draw && <StageProgress label={progress} count={canRetain ? confirmed : visible} total={draw.seats.length}
        state={complete ? 'ready' : 'waiting'}
        help={canRetain && ready.some(row => row.subject.playerId === mine && row.command?.payload.ready === true)
          ? '确认准备后公开你的动物身份。' : undefined} />}
      {draw?.nextChangeAt && <p class="phase-help" role="status">操作时机会在 <BeijingTime at={draw.nextChangeAt} /> 后更新，不会自动提交。</p>}
      {draw && <Results display={display} draw={draw} />}
      {(work.length > 0 || extras.length > 0) && <nav aria-label="抽签导航">
        {(work.length > 0 || god) && <a href="#draw-actions">查看抽签操作</a>}
        {extras.length > 0 && <a href="#draw-work">其他登记</a>}</nav>}
    </section>
    {draw?.refresh && <Wallet refresh={draw.refresh} />}
    {(work.length > 0 || god) && <section class="phase-panel draw-action-panel" id="draw-actions" aria-label="抽签操作">
      <h2>抽签操作</h2>
      <ActionGroup {...actions} rows={personal} title="我的准备" />
      <ActionGroup {...actions} rows={delegated} title="离线选手代确认" />
      <ActionGroup {...actions} rows={changes} title={mine ? '刷新本局动物' : '重新抽签'} />
      {god && <div class="draw-action-group"><h3>上帝能力选择</h3>
        <button type="button" aria-label="查看上帝能力选择" onClick={() => setFocus({ id: god.id })}>{god.title}</button></div>}
    </section>}
    <DrawGate control={control} submit={submit} busy={busy} />
    {extras.length > 0 && <div id="draw-work">
      <RegistrationList registrations={extras} display={display} submit={submit} upload={upload} focusRow={focus} />
    </div>}
    <Officials display={display} name={name} />
    <RoomScores display={display} name={name} id="draw-scores" showStandings={!inRoomLayout} />
  </div>;
}

/** Name effects come from this page's participants, so every phase carries its own provider. */
export function Draw(props: PhaseProps) {
  return <IdentityEffects display={props.display} profiles={!props.isolated}><DrawPage {...props} /></IdentityEffects>;
}
