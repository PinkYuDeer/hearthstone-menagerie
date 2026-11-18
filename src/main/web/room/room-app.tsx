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
  playing: Playing, postgame: Postgame, settlement: Settlement,
};
const stages: Record<PageDisplay['stage'], string> = {
  lobby: '等候入座', draw: '抽签', ban: '依次选禁', pick: '选角', pregame: '赛前准备',
  playing: '对局中', postgame: '局后核对', settlement: '结算', finished: '已完赛',
};
const connections = {
  idle: '尚未连接', connecting: '正在连接', live: '实时同步', reconnecting: '正在重新连接', offline: '连接已断开',
};

function PickRoom() {
  return <section class="room-entry">
    <h1>打开赛事房间</h1>
    <p>输入对战大厅显示的房间短码。没有入座也可以观战。</p>
    <form method="get">
      <label>房间短码或编号<input name="room" required autoComplete="off" spellcheck={false} /></label>
      <button type="submit">打开房间</button>
    </form>
    <a href="/arena">回到对战大厅</a>
  </section>;
}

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
      }}>进入{control.next ? stages[control.next] : '下一阶段'}</button>}
    </footer>}
  </>;
}

export function RoomApp({ client, reference }: { client: Client; reference: string }) {
  const display = client.display.value;
  const control = client.control.value;
  const error = client.error.value;
  if (!reference) return <PickRoom />;
  if (!display || !control) return <section aria-live="polite">
    <h1>赛事房间</h1>
    <p>{error || '正在读取房间…'}</p>
    {error && <><a href="/arena">返回大厅选择身份</a> · <a href={location.href}>重新连接</a></>}
  </section>;
  const viewer = display.viewingAs;
  const scope = `${display.roomId}:${viewer.role}:${viewer.playerId ?? ''}:${display.gameNumber}`;
  const props: PhaseProps = { display, control, registrations: client.registrations.value, busy: client.busy.value,
    submit: client.submit, upload: client.upload };
  const Phase = phases[display.stage] ?? StagePreview;
  return <>
    <header class="room-heading">
      <a href="/arena">对战大厅</a><span role="status">{connections[client.connection.value]}</span>
      <h1>{display.title || '赛事房间'}</h1>
      <p>{display.gameNumber ? `第 ${display.gameNumber} 局 · ` : ''}{stages[display.stage]}</p>
    </header>
    {error && <p role="alert">{error}</p>}
    <RoomCatalog>
      <Phase key={scope} {...props} />
    </RoomCatalog>
    <RoomActions key={scope} control={control} busy={props.busy} submit={props.submit} />
  </>;
}
