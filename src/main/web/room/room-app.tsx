import { Draw } from './phases/draw';
import { ArenaHall } from './hall/arena-hall';
import { Lobby } from './phases/lobby';
import { SeatAction } from './components/seat-action';
import { Draft } from './phases/draft';
import { RoomHeader, roomStageLabels } from './components/room-header';
import { Pregame } from './phases/pregame';
import { Settlement } from './phases/settlement';
import { Postgame } from './phases/postgame';
import type { ComponentType } from 'preact';
import type { PageDisplay } from './types';
import { RoomCatalog } from './components/animal-card';
import { RoomActions } from './components/room-actions';
import { Playing } from './phases/playing';
import { RegistrationList } from './registrations/list';
import type { PhaseProps } from './phase-props';
import type { createRoomClient } from './state/room';

type Client = ReturnType<typeof createRoomClient>;
const phases: Partial<Record<PageDisplay['stage'], ComponentType<PhaseProps>>> = {
  lobby: Lobby, draw: Draw, ban: Draft, pick: Draft, pregame: Pregame, playing: Playing, postgame: Postgame, settlement: Settlement,
};
const connections = {
  idle: '尚未连接', connecting: '正在连接', live: '实时同步', reconnecting: '正在重新连接', offline: '连接已断开',
};

function StagePreview(props: PhaseProps) {
  const { display, control, submit, busy } = props;
  return <>
    <section aria-label="本局选手"><h2>本局选手</h2>
      <ul class="room-roster">{display.participants.map(person => <li key={person.id}>
        <span>{person.name}{person.id === display.viewingAs.playerId ? '（我）' : ''}</span>
        <small>{person.placement ? `第 ${person.placement} 名 · ` : ''}累计 {person.total} 分</small>
      </li>)}</ul>
    </section>
    <RegistrationList {...props} />
    {control && <footer aria-label="阶段推进">
      {control.blockers.length > 0 && <ul>{control.blockers.map(message => <li key={message}>{message}</li>)}</ul>}
      {control.command && <button disabled={busy} onClick={() => {
        if (control.command) void submit(control.command).catch(() => undefined);
      }}>进入{control.next ? roomStageLabels[control.next] : '下一阶段'}</button>}
    </footer>}
  </>;
}

export function RoomApp({ client, reference, chooseIdentity }: { client: Client; reference: string; chooseIdentity: boolean }) {
  const display = client.display.value;
  const control = client.control.value;
  const error = client.error.value;
  if (!reference || chooseIdentity) return <ArenaHall reference={reference} />;
  if (!display || !control) return <section aria-live="polite">
    <h1>赛事房间</h1>
    <p>{error || '正在读取房间…'}</p>
    {error && <><a href="/arena-next?identity=choose">返回大厅选择身份</a> · <a href={location.href}>重新连接</a></>}
  </section>;
  const viewer = display.viewingAs;
  const scope = `${display.roomId}:${viewer.role}:${viewer.playerId ?? ''}:${display.gameNumber}`;
  const rows = client.registrations.value;
  const seatWork = display.stage === 'lobby' ? [] : rows.filter(row => row.id.startsWith('roster:'));
  const entries = seatWork.length ? rows.filter(row => !row.id.startsWith('roster:')) : rows;
  const props: PhaseProps = { display, control, registrations: entries, busy: client.busy.value,
    submit: client.submit, upload: client.upload };
  const Phase = phases[display.stage] ?? StagePreview;
  return <>
    <RoomHeader display={display} connectionLabel={connections[client.connection.value]} />
    {error && <p role="alert">{error}</p>}
    <RoomCatalog>
      <Phase key={scope} {...props} />
    </RoomCatalog>
    {seatWork.length > 0 && <details class="room-management" key={'seats:' + scope}>
      <summary>出入房间与席位</summary>
      {seatWork.map(row => <SeatAction key={row.id} row={row} {...props} />)}
    </details>}
    <RoomActions key={scope} control={control} busy={props.busy} submit={props.submit} />
  </>;
}
