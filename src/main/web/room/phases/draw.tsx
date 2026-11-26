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
import { SeatAction } from '../components/seat-action';
import { JudgeDesk } from '../components/judge-desk';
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

/** The seat's own draw actions, on its card: 准备 (or the judge's stand-in confirmation) and the refresh coin. */
interface SeatRows { ready?: PageRegistration; refresh?: PageRegistration }

/** Why the viewer's own refresh button is greyed out, when the room offers no refresh right now. */
function refreshRefusal(draw: DrawState, confirmed: boolean) {
  if (confirmed) return '已准备就绪，不能再刷新';
  if (!draw.refresh) return '本房间不提供刷新';
  return draw.refresh.reason ?? (draw.refresh.remaining ? '暂时不能刷新' : '本局刷新机会已用完');
}

/** The readiness lock: raised while the seat is not ready, pressed in once it is. It acts only where the room offers the
 * action (本人准备 or 取消, the judge's stand-in confirmation); otherwise it only shows the state. */
function ReadyLock({ row, confirmed, own, ...actions }: ActionProps & { row?: PageRegistration; confirmed: boolean; own: boolean }) {
  const cancel = row?.command?.payload.ready === false;
  const label = row && (cancel ? '已就绪' : own ? '准备' : '代确认');
  const hint = row ? cancel ? '已就绪，点击可取消准备' : undefined
    : confirmed ? '已准备就绪' : own ? '暂时不能准备' : '等待选手准备';
  return <span class="draw-lock" data-locked={confirmed || undefined} title={hint}>
    {row && label ? <SeatAction row={row} buttonLabel={label} confirmInDialog {...actions} />
      : <button type="button" class="button outline small" disabled aria-label={hint}>{confirmed ? '已就绪' : '待就绪'}</button>}
  </span>;
}

function DrawSeat({ display, draw, person, index, rows, ...actions }: ActionProps & {
  draw: DrawState;
  person: PageDisplay['participants'][number];
  index: number;
  rows: SeatRows;
}) {
  const state = draw.seats.find(row => row.playerId === person.id);
  const own = display.viewingAs.playerId === person.id;
  const copy = useBattleTagCopy(person.name);
  const confirmed = !!state?.confirmed;
  const readiness = draw.readinessRequired && state ? confirmed ? '已就绪' : '待就绪' : '身份已揭晓';
  // The top-right light: red while offline, then yellow until ready and green once ready; blue when no readiness is asked.
  const light = person.connected === false ? 'red' : !draw.readinessRequired || !state ? 'blue' : confirmed ? 'green' : 'yellow';
  const where = [person.seat !== null && `${person.seat} 号位`, presenceLabel(display.stage, person.connected), readiness]
    .filter(Boolean).join(' · ');
  const ready = rows.ready?.command ? rows.ready : undefined, refresh = rows.refresh?.command ? rows.refresh : undefined;
  // The viewer's own 刷新 always shows; greyed out, it says why.
  const refusal = own && draw.readinessRequired && !refresh ? refreshRefusal(draw, confirmed) : null;
  // --i staggers the old number reveal seat by seat.
  return <DrawReveal display={display} participant={person}
    seat={{ class: own ? 'is-me' : undefined, style: { '--i': String(index) }, ...copy.card, 'data-player-id': person.id,
      'data-confirmed': state?.confirmed, 'data-own': own || undefined } as JSX.HTMLAttributes<HTMLLIElement>}
    heading={<>{copy.hint}<strong title={person.name}><IdentityName id={person.id} name={person.name} /></strong>
      {own && <small class="lineup-own">我</small>}
      <i class="lineup-presence" data-online={person.connected || undefined} data-light={light} title={where} aria-label={where} />
      {copy.status}</>}
    corner={refresh ? <span title={draw.refresh?.balance == null ? undefined : `刷新币余额 ${draw.refresh.balance} 枚`}>
      <SeatAction row={refresh} buttonLabel="↻ 刷新" confirmInDialog display={display} {...actions} /></span>
      : refusal && <span title={refusal}><button type="button" class="button outline small" disabled
        aria-label={`↻ 刷新（${refusal}）`}>↻ 刷新</button></span>}
    action={draw.readinessRequired && state && <ReadyLock row={ready} confirmed={confirmed} own={own} display={display} {...actions} />} />;
}

function Results({ draw, rows, ...actions }: ActionProps & { draw: DrawState; rows: Map<string, SeatRows> }) {
  const people = [...actions.display.participants].sort((a, b) => (a.seat ?? Infinity) - (b.seat ?? Infinity));
  return <div id="draw-results" role="region" aria-label="抽签结果">
    <ol class="draw-seats playing-lineup-grid">{people.map((person, index) => <DrawSeat key={person.id} {...actions} draw={draw}
      person={person} index={index} rows={rows.get(person.id) ?? {}} />)}</ol>
  </div>;
}

/** The God's borrowed animal (共生动物): its button reads the chosen animal once one is set. */
function symbiosisLabel(row: PageRegistration) {
  const key = row.values && typeof row.values === 'object' && !Array.isArray(row.values) ? row.values.animalKey : undefined;
  const name = typeof key === 'string' ? row.form.properties?.animalKey?.optionLabels?.[key] ?? key : null;
  return name ? `共生动物 · ${name}` : '选择共生动物';
}

/** The draw shows no match scores: nothing has been scored before the first game. */
function DrawPage({ display, registrations, control, busy, submit, upload }: PhaseProps) {
  const draw = display.draw;
  const mine = display.viewingAs.playerId;
  const work = registrations.filter(row => row.id.startsWith('draw:'));
  const ready = work.filter(row => row.id.startsWith('draw:ready:'));
  // Readiness and the refresh coin live on each player's card; the judge's redraw sits on the desk.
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
  const judge = display.viewingAs.role === 'judge';
  // The judge's desk: 重新抽签 under 可以做, every other registration in its zone (the God's 共生动物 as soon as the draw
  // has placed everyone), and the advance on the right. Players keep their registrations below the draw.
  const desk = redraw.length > 0 && <>{redraw.map(row => <SeatAction key={row.id} row={row} confirmInDialog {...actions} />)}</>;
  // On the desk the God's ability reads as its 共生动物.
  const deskRows = extras.map(row => row === god ? { ...row, title: symbiosisLabel(row) } : row);
  const below = judge ? [] : extras;
  return <div class="phase-page draw-page">
    {judge && <JudgeDesk {...actions} control={control} advanceLabel="确认身份，进入赛前准备" registrations={deskRows}>
      {desk}</JudgeDesk>}
    <section class="phase-panel draw-intro" aria-label="首局抽签">
      <h2>首局抽签</h2>
      {draw && <StageProgress label={progress} count={canRetain ? confirmed : visible} total={draw.seats.length}
        state={complete ? 'ready' : 'waiting'}
        help={canRetain && ready.some(row => row.subject.playerId === mine && row.command?.payload.ready === true)
          ? '确认准备后公开你的动物身份。' : undefined} />}
      {draw?.nextChangeAt && <p class="phase-help" role="status">操作时机会在 <BeijingTime at={draw.nextChangeAt} /> 后更新，不会自动提交。</p>}
      {draw && <Results {...actions} draw={draw} rows={seatRows} />}
      {below.length > 0 && <nav aria-label="抽签导航"><a href="#draw-work">其他登记</a></nav>}
    </section>
    {draw?.refresh && <Wallet refresh={draw.refresh} />}
    {below.length > 0 && <div id="draw-work">
      <RegistrationList registrations={below} display={display} submit={submit} upload={upload} />
    </div>}
    <Officials display={display} name={name} />
  </div>;
}

/** Name effects come from this page's participants, so every phase carries its own provider. */
export function Draw(props: PhaseProps) {
  return <IdentityEffects display={props.display} profiles={!props.isolated}><DrawPage {...props} /></IdentityEffects>;
}
