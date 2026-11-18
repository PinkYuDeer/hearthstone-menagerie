import { useState } from 'preact/hooks';
import type { PhaseProps } from '../phase-props';

type Props = Pick<PhaseProps, 'control' | 'busy' | 'submit'>;

export function RoomActions({ control, busy, submit }: Props) {
  const [selected, select] = useState('');
  if (!control.actions?.length) return null;
  const choice = control.actions.find(item => item.id === selected);
  return <details class="room-management">
    <summary>房间管理</summary>
    {control.actions.map(item => <button key={item.id} type="button" disabled={busy} onClick={() => select(item.id)}>{item.title}</button>)}
    {choice && <div role="group" aria-label="确认房间操作">
      <p>{choice.confirmation}</p>
      <button disabled={busy} type="button" onClick={() => {
        select('');
        void submit(choice.command).catch(() => undefined);
      }}>确认移交</button>
      <button type="button" onClick={() => select('')}>取消</button>
    </div>}
  </details>;
}
