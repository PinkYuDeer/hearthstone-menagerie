import { useState } from 'preact/hooks';
import type { PageDisplay, PageRegistration } from './types';
import { SchemaForm } from './components/schema-form';
import type { createRoomClient } from './state/room';

type Client = ReturnType<typeof createRoomClient>;
const stages: Record<PageDisplay['stage'], string> = {
  lobby: '等候入座', draw: '抽签', ban: '依次选禁', pick: '选角', pregame: '赛前准备',
  playing: '对局中', postgame: '局后核对', settlement: '结算', finished: '已完赛',
};
const statusNames: Record<PageRegistration['status'], string> = {
  required: '必须做', available: '可以做', waiting: '等待', completed: '已完成',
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

function WorkItem({ row, client, display }: { row: PageRegistration; client: Client; display: PageDisplay }) {
  const [visited, setVisited] = useState(false);
  return <details onToggle={event => {
    if (event.currentTarget.open) setVisited(true);
  }}>
    <summary><strong>{row.title}</strong> <span>{statusNames[row.status]}</span></summary>
    {row.blocking && <p>{row.blocking}</p>}
    {visited && <SchemaForm registration={row} participants={display.participants} submit={client.submit} upload={client.upload} />}
  </details>;
}

function WorkList({ client, display }: { client: Client; display: PageDisplay }) {
  const entries = client.registrations.value;
  if (!entries.length) return <p>这个视角当前没有登记事项。</p>;
  return <div class="room-work">
    {entries.map(row => <WorkItem key={row.id} row={row} client={client} display={display} />)}
  </div>;
}

export function RoomApp({ client, reference }: { client: Client; reference: string }) {
  const display = client.display.value;
  const control = client.control.value;
  const error = client.error.value;
  if (!reference) return <PickRoom />;
  if (!display) return <section aria-live="polite">
    <h1>赛事房间</h1>
    <p>{error || '正在读取房间…'}</p>
    {error && <><a href="/arena">返回大厅选择身份</a> · <a href={location.href}>重新连接</a></>}
  </section>;
  const viewer = display.viewingAs;
  const scope = `${display.roomId}:${viewer.role}:${viewer.playerId ?? ''}:${display.gameNumber}`;
  return <>
    <header class="room-heading">
      <a href="/arena">对战大厅</a><span role="status">{connections[client.connection.value]}</span>
      <h1>{display.title || '赛事房间'}</h1>
      <p>{display.gameNumber ? `第 ${display.gameNumber} 局 · ` : ''}{stages[display.stage]}</p>
    </header>
    {error && <p role="alert">{error}</p>}
    <section aria-label="本局选手"><h2>本局选手</h2>
      <ul class="room-roster">{display.participants.map(person => <li key={person.id}>
        <span>{person.name}{person.id === viewer.playerId ? '（我）' : ''}</span>
        <small>{person.placement ? `第 ${person.placement} 名 · ` : ''}累计 {person.total} 分</small>
      </li>)}</ul>
    </section>
    <section aria-label="当前登记"><h2>当前登记</h2><WorkList key={scope} client={client} display={display} /></section>
    {control && <footer aria-label="阶段推进">
      {control.blockers.length > 0 && <ul>{control.blockers.map(message => <li key={message}>{message}</li>)}</ul>}
      {control.command && <button disabled={client.busy.value} onClick={() => {
        if (control.command) void client.submit(control.command).catch(() => undefined);
      }}>进入{control.next ? stages[control.next] : '下一阶段'}</button>}
    </footer>}
  </>;
}
