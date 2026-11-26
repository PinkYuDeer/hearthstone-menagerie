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
import { SymbiosisPicker } from '../components/symbiosis-picker';
import { RefreshCoin } from '../components/refresh-coin';
import { RegistrationList } from '../registrations/list';
import '../styles/lineup-card.css';
import '../styles/draw.css';

type DrawState = NonNullable<PageDisplay['draw']>;
type ActionProps = Pick<PhaseProps, 'display' | 'submit' | 'busy' | 'upload'>;

/** A seat's draw actions: 准备 (or the judge's stand-in confirmation) and the refresh coin. */
interface SeatRows { ready?: PageRegistration; refresh?: PageRegistration }
type Seat = DrawState['seats'][number];

/** Why the viewer's own refresh button is greyed out, when the room offers no refresh right now. */
function refreshRefusal(draw: DrawState, confirmed: boolean) {
  if (!draw.refresh) return '本房间不提供刷新';
  if (confirmed) return '已准备就绪，不能再刷新';
  return draw.refresh.reason ?? (draw.refresh.remaining ? '暂时不能刷新' : '本局刷新机会已用完');
}

/**
 * The viewer's own draw controls at the top of 首局抽签, as on the main site: 刷新动物 with the wallet beneath it (拥有 N 币 ·
 * 本局 x/5 次), then 准备就绪. Before it is pressed it blinks with a dashed dark-yellow edge; pressed, it turns green, and
 * pressing it again cancels. Both always show; greyed out, they say why.
 */
function OwnControls({ draw, seat, rows, ...actions }: ActionProps & { draw: DrawState; seat: Seat; rows: SeatRows }) {
  const wallet = draw.refresh;
  const refresh = rows.refresh?.command ? rows.refresh : undefined;
  const ready = rows.ready?.command ? rows.ready : undefined;
  const refusal = refresh ? null : refreshRefusal(draw, seat.confirmed);
  const cancel = ready?.command?.payload.ready === false;
  const coin = <RefreshCoin size="xs" />;
  return <div class="draw-own" role="group" aria-label="我的刷新币">
    <div class="draw-refresh">
      {refresh ? <SeatAction row={refresh} buttonLabel="刷新动物" icon={coin}
        buttonClass="button outline small draw-refresh-button refresh-coin-trigger"
        confirmInDialog {...actions} /> : <span title={refusal ?? undefined}><button type="button" disabled
          class="button outline small draw-refresh-button" aria-label={`刷新动物（${refusal}）`}>{coin}刷新动物</button></span>}
      <span class="draw-refresh-meta">{wallet ? <>
        <a href="/refresh-coins#coin-ledger-title" title={wallet.simulated ? '本房间仅模拟刷新，不扣除账户刷新币' : '查看刷新币明细与获取方式'}>
          拥有 {wallet.balance ?? '—'} {wallet.simulated ? '模拟币' : '币'}</a>
        <span>本局 {wallet.remaining}/5 次</span>
      </> : <span>本房间不提供刷新</span>}</span>
    </div>
    <span class="draw-ready" title={ready ? cancel ? '再次点击取消准备' : undefined
      : seat.confirmed ? '本局已准备就绪，不能取消' : '请等待动物揭晓后再准备'}>
      {ready ? <SeatAction row={ready} buttonLabel={cancel ? '已准备就绪 ✓' : '准备就绪 ✓'} confirmInDialog {...actions}
        buttonClass={`button draw-ready-button${cancel ? ' is-ready' : ''}`} />
        : <button type="button" class={`button draw-ready-button${seat.confirmed ? ' is-ready' : ''}`} disabled>
          {seat.confirmed ? '已准备就绪 ✓' : '准备就绪 ✓'}</button>}
    </span>
  </div>;
}

/** The readiness lock on each card: raised while the seat is not ready, pressed in once it is. Only the judge's stand-in
 * confirmation acts from here; the viewer's own 准备就绪 sits at the top of 首局抽签. */
function ReadyLock({ row, confirmed, ...actions }: ActionProps & { row?: PageRegistration; confirmed: boolean }) {
  const hint = row ? undefined : confirmed ? '已准备就绪' : '等待选手准备';
  return <span class="draw-lock" data-locked={confirmed || undefined} title={hint}>
    {row ? <SeatAction row={row} buttonLabel="代确认" confirmInDialog {...actions} />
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
  // Only the judge's stand-in confirmation acts from a card.
  const proxy = !own && rows.ready?.command ? rows.ready : undefined;
  // --i staggers the old number reveal seat by seat.
  return <DrawReveal display={display} participant={person}
    seat={{ class: own ? 'is-me' : undefined, style: { '--i': String(index) }, ...copy.card, 'data-player-id': person.id,
      'data-confirmed': state?.confirmed, 'data-own': own || undefined } as JSX.HTMLAttributes<HTMLLIElement>}
    heading={<>{copy.hint}<strong title={person.name}><IdentityName id={person.id} name={person.name} /></strong>
      {own && <small class="lineup-own">我</small>}
      <i class="lineup-presence" data-online={person.connected || undefined} data-light={light} title={where} aria-label={where} />
      {copy.status}</>}
    action={draw.readinessRequired && state && <ReadyLock row={proxy} confirmed={confirmed} display={display} {...actions} />} />;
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
  // The viewer's own readiness and refresh coin sit at the top of 首局抽签, the judge's stand-in confirmation on each card,
  // and the judge's redraw on the desk.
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
  const own = draw?.seats.find(seat => seat.playerId === mine && display.viewingAs.role === 'player');
  // The judge's desk: 重新抽签 under 可以做, every other registration in its zone (the God's 共生动物 as soon as the draw
  // has placed everyone), and the advance on the right. Players keep their registrations below the draw.
  const desk = redraw.length > 0 && <>{redraw.map(row => <SeatAction key={row.id} row={row} confirmInDialog {...actions} />)}</>;
  // On the desk the God's ability is one pill that reads as its 共生动物 and opens its choice in a dialog.
  const deskRows = extras.filter(row => row !== god);
  const pills = god ? [{ key: god.id, status: god.status,
    node: <SymbiosisPicker row={god} label={symbiosisLabel(god)} busy={busy} submit={submit} /> }] : [];
  const below = judge ? [] : extras;
  return <div class="phase-page draw-page">
    {judge && <JudgeDesk {...actions} control={control} advanceLabel="确认身份，进入赛前准备" registrations={deskRows}
      pills={pills}>
      {desk}</JudgeDesk>}
    <section class="phase-panel draw-intro" aria-label="首局抽签">
      <div class="draw-heading"><h2>首局抽签</h2>
        {draw?.readinessRequired && own && <OwnControls {...actions} draw={draw} seat={own} rows={seatRows.get(own.playerId) ?? {}} />}
      </div>
      {draw && <StageProgress label={progress} count={canRetain ? confirmed : visible} total={draw.seats.length}
        state={complete ? 'ready' : 'waiting'}
        help={canRetain && ready.some(row => row.subject.playerId === mine && row.command?.payload.ready === true)
          ? '确认准备后公开你的动物身份。' : undefined} />}
      {draw?.nextChangeAt && <p class="phase-help" role="status">操作时机会在 <BeijingTime at={draw.nextChangeAt} /> 后更新，不会自动提交。</p>}
      {draw && <Results {...actions} draw={draw} rows={seatRows} />}
      {below.length > 0 && <nav aria-label="抽签导航"><a href="#draw-work">其他登记</a></nav>}
    </section>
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
