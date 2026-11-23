import type { PhaseProps } from '../phase-props';
import type { PageDisplay, PageRegistration } from '../types';
import { SeatAction } from '../components/seat-action';
import { SeatInvitation } from '../components/seat-invitation';
import { StageProgress } from '../components/stage-progress';
import { Officials } from '../components/officials';
import { RegistrationList } from '../registrations/list';
import { IdentityEffects, IdentityName, useStarrySurface } from '../components/identity-effect';
import { useBattleTagCopy } from '../components/battletag-copy';
import '../styles/phase-results.css';
import '../styles/lobby.css';

type ActionsProps = Pick<PhaseProps, 'busy' | 'display' | 'submit' | 'upload'>;
type Slot = NonNullable<PageDisplay['lobby']>['seats'][number];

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
  return <div class="lobby-gate" aria-label="阶段推进">
    {control.blockers.length > 0 && <>
      <p>抽签前，还需处理：</p>
      <ul>{control.blockers.map(reason => <li key={reason}>{reason}</li>)}</ul>
    </>}
    {command && <button type="button" class="lobby-draw" disabled={busy}
      onClick={() => { void submit(command).catch(() => undefined); }}>确认入座，开始抽签</button>}
  </div>;
}

function LobbyPage({ display, registrations, control, busy, submit, upload, isolated, inRoomLayout }: PhaseProps) {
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
  const ready = seats.length > 0 && seated === seats.length;
  const judge = display.viewingAs.role === 'judge';
  return <div class="phase-page lobby-page">
    <section id="lobby-seats" class="phase-panel lobby-intro" aria-label="房间座位" data-ready={ready || undefined}>
      <div><p class="room-phase-kicker">TAKE YOUR SEAT</p><h2>八个座位，一场好局。</h2></div>
      <StageProgress label={ready ? '等待裁判开始游戏' : '等待选手入座'} count={seated} total={seats.length}
        state={ready ? 'ready' : 'waiting'} help={ready ? '八名选手已入座，由裁判确认开始本局赛前流程。'
          : '选手到齐后，由裁判确认开始本局流程。'} />
      <p class="lobby-description">{judge ? '选手可用各自电脑加入，你可以登记名单、安排换座或移出选手。'
        : '选择空位入座。入座后可换到空位、与他人互换，或主动离场。'}</p>
      <ol class="lobby-seat-grid">{seats.map(seat =>
        <Seat key={seat.seat} seat={seat} {...actionProps} rows={bySeat.get(seat.seat) ?? []} />)}</ol>
      {judge ? <DrawGate control={control} busy={busy} submit={submit} />
        : <p class="lobby-wait-note">{display.viewingAs.playerId ? '你已准备就绪，等待裁判抽签。' : '先入座，才能参与本次赛事。'}</p>}
    </section>
    {actions.length > 0 && <section class="phase-panel" aria-label="房间与参赛操作">
      <h2>房间与参赛操作</h2>
      {ordinary.length > 0 && <RosterActions {...actionProps} rows={ordinary} />}
      {dangerous.length > 0 && <div class="lobby-caution"><h3>需要确认的操作</h3><RosterActions {...actionProps} rows={dangerous} /></div>}
    </section>}
    {!!others.length && <RegistrationList registrations={others} display={display} submit={submit} upload={upload} />}
    <Officials display={display} name={name} />
    {!isolated && !inRoomLayout && <SeatInvitation roomId={display.roomId} joinCode={lobby?.joinCode ?? null} />}
  </div>;
}

/** Name effects come from this page's participants, so every phase carries its own provider. */
export function Lobby(props: PhaseProps) {
  return <IdentityEffects display={props.display} profiles={!props.isolated}><LobbyPage {...props} /></IdentityEffects>;
}
