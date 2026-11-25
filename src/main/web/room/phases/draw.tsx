import { BeijingTime } from '../components/beijing-time';
import { useEffect, useState } from 'preact/hooks';
import type { PhaseProps } from '../phase-props';
import { presenceLabel } from '../components/presence';
import { IdentityEffects, IdentityName } from '../components/identity-effect';
import { useBattleTagCopy } from '../components/battletag-copy';
import type { JSX } from 'preact';
import type { PageDisplay, PageRegistration } from '../types';
import { DrawReveal } from '../components/draw-reveal';
import { Officials } from '../components/officials';
import { StageProgress } from '../components/stage-progress';
import { RoomScores } from '../components/results';
import { SeatAction } from '../components/seat-action';
import { RegistrationList } from '../registrations/list';
import '../styles/lineup-card.css';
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

/** The seat's own draw actions, on its card: 准备 (or the judge's stand-in confirmation) and the refresh coin. */
interface SeatRows { ready?: PageRegistration; refresh?: PageRegistration }

function DrawSeat({ display, draw, person, index, rows, ...actions }: ActionProps & {
  draw: DrawState;
  person: PageDisplay['participants'][number];
  index: number;
  rows: SeatRows;
}) {
  const state = draw.seats.find(row => row.playerId === person.id);
  const own = display.viewingAs.playerId === person.id;
  const copy = useBattleTagCopy(person.name);
  const where = `${person.seat !== null ? `${person.seat} 号位 · ` : ''}${presenceLabel(display.stage, person.connected)}`;
  const readiness = draw.readinessRequired && state ? state.confirmed ? '已就绪' : '待就绪' : '身份已揭晓';
  // A row whose command is gone (already done) leaves its corner empty.
  const ready = rows.ready?.command ? rows.ready : undefined, refresh = rows.refresh?.command ? rows.refresh : undefined;
  const readyLabel = ready && (ready.command?.payload.ready === false ? '取消准备' : own ? '准备' : '代确认');
  // --i staggers the old number reveal seat by seat.
  return <DrawReveal display={display} participant={person}
    seat={{ class: own ? 'is-me' : undefined, style: { '--i': String(index) }, ...copy.card, 'data-player-id': person.id,
      'data-confirmed': state?.confirmed, 'data-own': own || undefined } as JSX.HTMLAttributes<HTMLLIElement>}
    heading={<>{copy.hint}<strong title={person.name}><IdentityName id={person.id} name={person.name} /></strong>
      {own && <small class="lineup-own">我</small>}
      <i class="lineup-presence" data-online={person.connected || undefined} title={where} aria-label={where} />{copy.status}</>}
    corner={refresh && <span title={draw.refresh?.balance == null ? undefined : `刷新币余额 ${draw.refresh.balance} 枚`}>
      <SeatAction row={refresh} buttonLabel="↻ 刷新" confirmInDialog display={display} {...actions} /></span>}
    status={<span class={`lineup-skill-status skill-state ${state?.confirmed ? 'approved' : 'idle'}`}>{readiness}</span>}
    action={ready && readyLabel && <SeatAction row={ready} buttonLabel={readyLabel} confirmInDialog display={display} {...actions} />} />;
}

function Results({ draw, rows, ...actions }: ActionProps & { draw: DrawState; rows: Map<string, SeatRows> }) {
  const people = [...actions.display.participants].sort((a, b) => (a.seat ?? Infinity) - (b.seat ?? Infinity));
  return <div id="draw-results" role="region" aria-label="抽签结果">
    <ol class="draw-seats playing-lineup-grid">{people.map((person, index) => <DrawSeat key={person.id} {...actions} draw={draw}
      person={person} index={index} rows={rows.get(person.id) ?? {}} />)}</ol>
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
  // Readiness and the refresh coin live on each player's card; only the judge's redraw stays in a panel.
  const seatRows = new Map<string, SeatRows>();
  for (const row of work) {
    const kind = row.id.startsWith('draw:ready:') ? 'ready' : row.id.startsWith('draw:refresh:') ? 'refresh' : null;
    const playerId = row.subject.playerId;
    if (kind && playerId) seatRows.set(playerId, { ...seatRows.get(playerId), [kind]: row });
  }
  const redraw = work.filter(row => row.id === 'draw:redraw');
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
      <h2>首局抽签</h2>
      {draw && <StageProgress label={progress} count={canRetain ? confirmed : visible} total={draw.seats.length}
        state={complete ? 'ready' : 'waiting'}
        help={canRetain && ready.some(row => row.subject.playerId === mine && row.command?.payload.ready === true)
          ? '确认准备后公开你的动物身份。' : undefined} />}
      {draw?.nextChangeAt && <p class="phase-help" role="status">操作时机会在 <BeijingTime at={draw.nextChangeAt} /> 后更新，不会自动提交。</p>}
      {draw && <Results {...actions} draw={draw} rows={seatRows} />}
      {(redraw.length > 0 || extras.length > 0) && <nav aria-label="抽签导航">
        {(redraw.length > 0 || god) && <a href="#draw-actions">裁判操作</a>}
        {extras.length > 0 && <a href="#draw-work">其他登记</a>}</nav>}
    </section>
    {draw?.refresh && <Wallet refresh={draw.refresh} />}
    {(redraw.length > 0 || god) && <section class="phase-panel draw-action-panel" id="draw-actions" aria-label="裁判操作">
      <h2>裁判操作</h2>
      <ActionGroup {...actions} rows={redraw} title="重新抽签" />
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
