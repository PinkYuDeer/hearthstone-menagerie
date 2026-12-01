import type { PhaseProps } from '../phase-props';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PageDisplay, PageRegistration } from '../types';
import { SeatAction } from '../components/seat-action';
import { SeatInvitation } from '../components/seat-invitation';
import { StageProgress } from '../components/stage-progress';
import { JudgeDesk } from '../components/judge-desk';
import { Officials } from '../components/officials';
import { RegistrationList } from '../registrations/list';
import { IdentityEffects, IdentityName, useStarrySurface } from '../components/identity-effect';
import { useBattleTagCopy } from '../components/battletag-copy';
import { presenceLabel } from '../components/presence';
import '../styles/phase-results.css';
import '../styles/lobby.css';

type ActionsProps = Pick<PhaseProps, 'busy' | 'display' | 'submit' | 'upload'>;
type Slot = NonNullable<PageDisplay['lobby']>['seats'][number];
const directLabels: Readonly<Record<string, string>> = { join: '在此入座', leave: '离席', move_seat: '换到此处' };

function RosterActions({ rows, ...props }: ActionsProps & { rows: PageRegistration[] }) {
  return <div class="lobby-operations">{rows.map(row => <SeatAction key={row.id} {...props} row={row} />)}</div>;
}

function SeatControls({ rows, seat, ...props }: ActionsProps & { rows: PageRegistration[]; seat: Slot }) {
  const [editing, edit] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (editing) dialog.current?.showModal();
  }, [editing]);
  if (!rows.length) return null;
  const action = rows.length === 1 ? rows[0] : undefined;
  const directLabel = action?.command?.type === 'join' && action.confirmation
    ? '继承席位' : action?.command && directLabels[action.command.type];
  if (action && directLabel) return <SeatAction row={action} buttonLabel={directLabel} confirmInDialog {...props} />;
  const label = `${seat.seat} 号位操作`;
  return <>
    <button ref={trigger} type="button" class="button outline small" aria-label={label} aria-haspopup="dialog"
      onClick={() => edit(true)}>{props.display.viewingAs.role === 'judge' ? '管理席位' : '席位操作'}</button>
    {editing && <dialog ref={dialog} class="lobby-seat-dialog" aria-label={label} onClose={() => {
      edit(false);
      trigger.current?.focus();
    }}>
      <div class="lobby-dialog-heading"><h3>{label}</h3>
        <button type="button" onClick={() => dialog.current?.close()}>关闭</button></div>
      <RosterActions {...props} rows={rows} submit={async command => {
        await props.submit(command);
        dialog.current?.close();
      }} />
    </dialog>}
  </>;
}

export function Seat({ seat, rows, ...props }: ActionsProps & { seat: Slot; rows: PageRegistration[] }) {
  const { display } = props;
  const person = display.participants.find(player => player.id === seat.playerId);
  const own = !!person && person.id === display.viewingAs.playerId;
  const name = person?.name ?? (seat.playerId ? '已入座选手' : '等待入座');
  const starry = useStarrySurface([person?.id], 'seat');
  const copy = useBattleTagCopy(person && !seat.testBot ? person.name : null);
  // Along the bottom: the seat's presence, then its companion link once the companion has reported.
  const companion = person?.companionConnected == null ? null : person.companionConnected ? '伴侣已接入' : '伴侣未接入';
  const states = seat.testBot ? ['测试人机', companion] : person ? [presenceLabel(display.stage, person.connected), companion] : [];
  const classes = ['lobby-seat', 'seat-card', seat.playerId ? 'occupied' : 'vacant-seat', own && 'is-me', starry.className];
  return <li class={classes.filter(Boolean).join(' ')} data-seat={seat.seat} data-occupied={!!seat.playerId} data-own={own || undefined}
    {...copy.card}>
    {starry.ornament}{copy.hint}
    <div class="lobby-seat-top seat-top"><span class="seat-label">SEAT {String(seat.seat).padStart(2, '0')}</span>
      {own && <span class="tag gold-tag">我</span>}</div>
    <div class="lobby-seat-center player-name-row"><h3 class="player-name"><IdentityName id={person?.id} name={name} /></h3></div>
    {states.length > 0 && <span class="lobby-seat-state seat-state">
      {states.filter(Boolean).map(state => <span key={state} data-companion={state === companion || undefined}>{state}</span>)}
    </span>}
    {copy.status}
    {rows.length > 0 && <div class="seat-actions"
      data-reveal-on-hover={(display.viewingAs.role === 'judge' || rows.some(row => row.command?.type !== 'join')) || undefined}>
      <SeatControls key={seat.playerId ?? 'empty'} {...props} rows={rows} seat={seat} />
    </div>}
  </li>;
}

/**
 * Splits the roster rows between the seats they act on and the rest. A player's move offer becomes one click on every seat it
 * can reach (换到此处, or a swap with whoever sits there).
 */
function seatRows(display: PageDisplay, seats: Slot[], roster: PageRegistration[]) {
  const bySeat = new Map<number, PageRegistration[]>();
  const seatById = new Map(seats.map(seat => [seat.playerId, seat.seat]));
  const actions: PageRegistration[] = [];
  const moving = display.viewingAs.role === 'player'
    ? roster.find(row => row.command?.type === 'move_seat' && row.subject.playerId === display.viewingAs.playerId)
    : undefined;
  const moveCommand = moving?.command;
  for (const row of roster) {
    if (row === moving) continue;
    const seat = row.subject.seat ?? (row.subject.playerId ? seatById.get(row.subject.playerId) : undefined);
    if (seat === undefined || display.viewingAs.role === 'player' && row.command?.type === 'rename') actions.push(row);
    else bySeat.set(seat, [...(bySeat.get(seat) ?? []), row]);
  }
  if (moving && moveCommand) {
    for (const slot of seats) {
      if (!moving.form.properties?.seat?.enum?.includes(slot.seat)) continue;
      // Swapping is one click: the seat itself names the move, so no second confirmation dialog.
      const title = slot.playerId ? `与 ${slot.seat} 号位互换` : `换到 ${slot.seat} 号位`;
      bySeat.set(slot.seat, [{ ...moving, title, confirmation: undefined, subject: { ...moving.subject, seat: slot.seat },
        command: { ...moveCommand, payload: { ...moveCommand.payload, seat: slot.seat } } }]);
    }
  }
  return { bySeat, actions };
}

function SeatGrid({ seats, bySeat, ...props }: ActionsProps & { seats: Slot[]; bySeat: Map<number, PageRegistration[]> }) {
  return <ol class="lobby-seat-grid seat-grid">{seats.map(seat =>
    <Seat key={seat.seat} seat={seat} {...props} rows={bySeat.get(seat.seat) ?? []} />)}</ol>;
}

const seatNumbers = [1, 2, 3, 4, 5, 6, 7, 8];
/** The judge's 房间操作: renaming or dissolving the room, and filling the empty seats with test bots. In the lobby the bot fill is
 * the judge's own next step, so it sits on the desk under 可以做 instead. */
const roomOperations = new Set(['rename_room', 'dissolve_room', 'start_beta_test']);
const roomOperation = (row: PageRegistration) => roomOperations.has(row.command?.type ?? '');
const botFill = (row: PageRegistration) => row.command?.type === 'start_beta_test';

/** A form whose only open fields are acknowledgements (a box that must be ticked) becomes one button: its dialog's 确认 is
 * the acknowledgement. */
function acknowledged(row: PageRegistration): PageRegistration {
  const command = row.command;
  if (!command) return row;
  const open = Object.entries(row.form.properties ?? {}).filter(([field]) => !Object.hasOwn(command.payload, field));
  const ticks = open.every(([, field]) => field.type === 'boolean' && field.enum?.length === 1 && field.enum[0] === true);
  if (!open.length || !ticks) return row;
  return { ...row, command: { ...command, payload: { ...command.payload, ...Object.fromEntries(open.map(([field]) => [field, true])) } } };
}

/** 房间操作: one row of compact buttons. Every confirmation and form (更改房间名称) opens in a dialog, whose go-ahead reads 确认. It stays outside
 * the folding 房间席位, so the judge always finds it. */
function RoomOperations({ rows, ...props }: ActionsProps & { rows: PageRegistration[] }) {
  return <details class="phase-panel room-management">
    <summary><h2>房间操作</h2></summary>
    <div class="lobby-operations room-operations">{rows.map(row => <SeatAction key={row.id} {...props} row={acknowledged(row)}
      confirmInDialog formInDialog confirmLabel="确认" submitLabel="确认" />)}</div>
  </details>;
}

/**
 * 房间席位 after the lobby: the lobby's seat cards and their actions (在此入座, 离席, 换到此处, 管理席位) for the rest of the
 * match. A player who closed the page keeps the seat, shown as 暂时离线, and reopening the room reconnects it. With every seat
 * taken the panel starts folded; it opens by itself as soon as a seat frees up. The judge's 房间操作 follows it, unfolded.
 */
export function RoomSeats({ rows, isolated, ...props }: ActionsProps & { rows: PageRegistration[]; isolated?: boolean }) {
  const { display } = props;
  const seats = display.lobby?.seats ?? seatNumbers.map(seat => ({ seat, testBot: false,
    playerId: display.participants.find(person => person.seat === seat)?.id ?? null }));
  const { bySeat, actions } = seatRows(display, seats, rows);
  const management = actions.filter(roomOperation);
  const ordinary = actions.filter(row => !management.includes(row));
  const full = seats.every(seat => seat.playerId !== null);
  return <IdentityEffects display={display} profiles={!isolated}>
    <details class="phase-panel room-seats seat-phase" aria-label="房间席位" open={!full}>
      <summary><h2>房间席位</h2>{full && <span class="room-seats-note">八席已到齐</span>}</summary>
      <SeatGrid {...props} seats={seats} bySeat={bySeat} />
      {ordinary.length > 0 && <RosterActions {...props} rows={ordinary} />}
    </details>
    {management.length > 0 && <RoomOperations {...props} rows={management} />}
  </IdentityEffects>;
}

function LobbyPage({ display, registrations, control, busy, submit, upload, isolated, inRoomLayout }: PhaseProps) {
  const { lobby } = display;
  const seats = lobby?.seats ?? [];
  const roster = registrations.filter(row => row.id.startsWith('roster:'));
  const others = registrations.filter(row => !row.id.startsWith('roster:'));
  const { bySeat, actions } = seatRows(display, seats, roster);
  const name = (id: string) => display.participants.find(player => player.id === id)?.name ?? '未识别选手';
  const seated = seats.filter(seat => seat.playerId !== null).length;
  const actionProps = { display, busy, submit, upload };
  const fill = actions.filter(botFill);
  const management = actions.filter(row => roomOperation(row) && !botFill(row));
  const ordinary = actions.filter(row => !roomOperation(row));
  const ready = seats.length > 0 && seated === seats.length;
  const judge = display.viewingAs.role === 'judge';
  return <div class="phase-page lobby-page">
    {judge && <JudgeDesk {...actionProps} control={control} advanceLabel="确认入座，开始抽签" registrations={others}>
      {fill.length > 0 && <>{fill.map(row => <SeatAction key={row.id} {...actionProps} row={row} confirmInDialog
        confirmLabel="确认" />)}</>}</JudgeDesk>}
    <section id="lobby-seats" class={`phase-panel lobby-intro seat-phase${ready ? ' is-roster-ready' : ''}`}
      aria-label="房间座位" data-ready={ready || undefined}>
      <h2>房间座位</h2>
      <StageProgress label={ready ? '等待裁判开始游戏' : '等待选手入座'} count={seated} total={seats.length}
        state={ready ? 'ready' : 'waiting'} />
      <SeatGrid {...actionProps} seats={seats} bySeat={bySeat} />
    </section>
    {ordinary.length > 0 && <section class="phase-panel" aria-label="参赛操作">
      <h2>参赛操作</h2><RosterActions {...actionProps} rows={ordinary} />
    </section>}
    {judge && !!management.length && <RoomOperations {...actionProps} rows={management} />}
    {!judge && !!others.length && <RegistrationList registrations={others} display={display} submit={submit} upload={upload} />}
    <Officials display={display} name={name} />
    {!isolated && !inRoomLayout && <SeatInvitation roomId={display.roomId} joinCode={lobby?.joinCode ?? null} />}
  </div>;
}

/** Name effects come from this page's participants, so every phase carries its own provider. */
export function Lobby(props: PhaseProps) {
  return <IdentityEffects display={props.display} profiles={!props.isolated}><LobbyPage {...props} /></IdentityEffects>;
}
