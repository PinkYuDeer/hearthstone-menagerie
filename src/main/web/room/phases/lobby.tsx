import type { PhaseProps } from '../phase-props';
import type { PageDisplay, PageRegistration } from '../types';
import { SeatAction } from '../components/seat-action';
import { SeatInvitation } from '../components/seat-invitation';
import { Officials } from '../components/officials';
import { RegistrationList } from '../registrations/list';
import { IdentityEffects, IdentityName, useStarrySurface } from '../components/identity-effect';
import { useBattleTagCopy } from '../components/battletag-copy';
import '../styles/phase-results.css';
import '../styles/lobby.css';

type ActionsProps = Pick<PhaseProps, 'busy' | 'display' | 'submit' | 'upload'>;
type Slot = NonNullable<PageDisplay['lobby']>['seats'][number];
const roleNames = { judge: '本房裁判', player: '本房选手', observer: '当前未入座' };

function RosterActions({ rows, ...props }: ActionsProps & { rows: PageRegistration[] }) {
  return <div class="lobby-operations">{rows.map(row => <SeatAction key={row.id} {...props} row={row} />)}</div>;
}

export function Seat({ seat, rows, ...props }: ActionsProps & { seat: Slot; rows: PageRegistration[] }) {
  const { display } = props;
  const person = display.participants.find(player => player.id === seat.playerId);
  const own = !!person && person.id === display.viewingAs.playerId;
  const name = person?.name ?? (seat.playerId ? '已入座选手' : '空位');
  const starry = useStarrySurface([person?.id], 'seat');
  const copy = useBattleTagCopy(person && !seat.testBot ? person.name : null);
  return <li class={`lobby-seat ${starry.className}`.trim()} data-seat={seat.seat} data-occupied={!!seat.playerId}
    data-own={own || undefined} {...copy.card}>
    {starry.ornament}{copy.hint}
    <div class="lobby-seat-top"><strong>{seat.seat} 号位</strong>{own && <span>我的座位</span>}</div>
    <h3><IdentityName id={person?.id} name={name} /></h3>
    <p class="lobby-seat-state">{seat.testBot ? '测试人机' : person ? person.connected ? '已入座 · 在线' : '已入座 · 离线' : '等待选手入座'}</p>
    {copy.status}
    {!!rows.length && <RosterActions {...props} rows={rows} />}
  </li>;
}

function DrawGate({ control, submit, busy }: Pick<PhaseProps, 'control' | 'submit' | 'busy'>) {
  const command = control.command;
  if (!command && !control.next && !control.blockers.length) return null;
  return <section class="phase-panel lobby-gate" aria-label="阶段推进">
    <h2>阶段推进</h2>
    {control.blockers.length > 0 && <>
      <p>抽签前，还需处理：</p>
      <ul>{control.blockers.map(reason => <li key={reason}>{reason}</li>)}</ul>
    </>}
    {command && <button type="button" class="lobby-draw" disabled={busy}
      onClick={() => { void submit(command).catch(() => undefined); }}>确认入座，开始抽签</button>}
  </section>;
}

function LobbyPage({ display, registrations, control, busy, submit, upload, isolated }: PhaseProps) {
  const { lobby } = display;
  const seats = lobby?.seats ?? [];
  const roster = registrations.filter(row => row.id.startsWith('roster:'));
  const others = registrations.filter(row => !row.id.startsWith('roster:'));
  const bySeat = new Map<number, PageRegistration[]>();
  const seatById = new Map(seats.map(seat => [seat.playerId, seat.seat]));
  const actions: PageRegistration[] = [];
  for (const row of roster) {
    const seat = row.subject.seat ?? (row.subject.playerId ? seatById.get(row.subject.playerId) : undefined);
    if (seat === undefined) actions.push(row);
    else bySeat.set(seat, [...(bySeat.get(seat) ?? []), row]);
  }
  const name = (id: string) => display.participants.find(player => player.id === id)?.name ?? '未识别选手';
  const seated = seats.filter(seat => seat.playerId !== null).length;
  const actionProps = { display, busy, submit, upload };
  const dangerous = actions.filter(row => row.confirmation);
  const ordinary = actions.filter(row => !row.confirmation);
  return <div class="phase-page lobby-page">
    <section class="phase-panel lobby-intro" aria-label="等候入座">
      <p class="lobby-kicker">赛前大厅 / {roleNames[display.viewingAs.role]}</p>
      <h2>等候入座</h2><p>在空位入座，或选择当前身份可用的座位操作。名单确认后，由裁判开始首局抽签。</p>
      <p class="lobby-meter"><strong>{seated} / {seats.length}</strong> 席已入座</p>
      {seats.length > 0 && <progress aria-label="选手入座进度" value={seated} max={seats.length} />}
    </section>
    <section id="lobby-seats" class="phase-panel" aria-label="房间座位">
      <h2>房间座位</h2>
      <ol class="lobby-seat-grid">{seats.map(seat =>
        <Seat key={seat.seat} seat={seat} {...actionProps} rows={bySeat.get(seat.seat) ?? []} />)}</ol>
    </section>
    <DrawGate control={control} busy={busy} submit={submit} />
    {actions.length > 0 && <section class="phase-panel" aria-label="房间与参赛操作">
      <h2>房间与参赛操作</h2>
      {ordinary.length > 0 && <RosterActions {...actionProps} rows={ordinary} />}
      {dangerous.length > 0 && <div class="lobby-caution"><h3>需要确认的操作</h3><RosterActions {...actionProps} rows={dangerous} /></div>}
    </section>}
    {!!others.length && <RegistrationList registrations={others} display={display} submit={submit} upload={upload} />}
    <Officials display={display} name={name} />
    {!isolated && <SeatInvitation roomId={display.roomId} joinCode={lobby?.joinCode ?? null} />}
  </div>;
}

/** Name effects come from this page's participants, so every phase carries its own provider. */
export function Lobby(props: PhaseProps) {
  return <IdentityEffects display={props.display} profiles={!props.isolated}><LobbyPage {...props} /></IdentityEffects>;
}
