import { SchemaForm } from '../components/schema-form';
import { hallPath } from '../hall/routes';
import { navigateArena } from '../shell/arena-navigation';
import { RoomApp } from '../room-app';
import { endDemoControl, type createDemoClient } from './client';
import type { DemoControl } from './types';
import '../styles/demo.css';

type Client = ReturnType<typeof createDemoClient>;

function DemoAction({ item, client }: { item: DemoControl; client: Client }) {
  const row = { id: item.id, title: item.label, command: item.command, subject: {},
    form: item.form ?? { type: 'object' as const }, confirmation: item.confirmation };
  return <SchemaForm registration={row} participants={client.display.value?.participants ?? []} submitLabel={item.label}
    submit={async command => {
      await client.run(item, command.payload);
      if (item.command.type === 'demo_close') navigateArena(hallPath, true);
    }} />;
}

export function DemoApp({ client }: { client: Client }) {
  const lesson = client.lesson.value;
  const display = client.display.value;
  if (!lesson || !display) return <section aria-live="polite" data-screen={client.error.value ? undefined : 'loading'}>
    <h1>演示与教程</h1><p>{client.error.value || '正在读取演示…'}</p><a href={hallPath}>返回大厅</a>
  </section>;
  const focused = client.registrations.value.find(row => row.id === lesson.focusId);
  return <>
    <section class="hall-panel demo-panel" aria-label="演示引导">
      <h1>{lesson.title}</h1>
      <div aria-live="polite"><p>{lesson.message}</p>
        {focused && <p>本步登记：{focused.title}</p>}
        {lesson.graduated && <p>本次教程已完成。</p>}
      </div>
      <fieldset disabled={client.busy.value}><legend>演示操作</legend>
        {lesson.controls.filter(item => item.id !== endDemoControl.id).map(item =>
          <DemoAction key={item.id} item={item} client={client} />)}
        <DemoAction item={endDemoControl} client={client} />
      </fieldset>
      {!lesson.mode && client.error.value && <p role="alert">{client.error.value}</p>}
    </section>
    {lesson.mode && <RoomApp client={client} reference={display.roomId} isolated />}
  </>;
}
