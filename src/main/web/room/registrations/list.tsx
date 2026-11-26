import { useId } from 'preact/hooks';
import { BattleRecord } from './battle-record';
import { Declaration } from './declaration';
import { Execution } from './execution';
import { FactRecord } from './fact-record';
import { Review } from './review';
import { Settlement } from './settlement';
import { statuses } from './types';
import type { RegistrationListProps, RegistrationProps } from './types';
import '../styles/registrations.css';

export type { RegistrationListProps, RegistrationProps } from './types';

const views = { declaration: Declaration, execution: Execution, 'battle-record': BattleRecord,
  'fact-record': FactRecord, review: Review, settlement: Settlement };
const order = ['required', 'available', 'waiting', 'completed'] as const;

/** One registration in its own view (declaration, execution, review…). */
export function RegistrationView(props: RegistrationProps) {
  const View = views[props.registration.kind];
  return <View {...props} />;
}

/** Group only what was delivered to this viewer. A status is not permission to invent an action. */
export function RegistrationList({ registrations, display, focusRow, submit, upload }: RegistrationListProps) {
  const heading = useId();
  const scope = JSON.stringify([display.roomId, display.gameNumber, display.viewingAs.role, display.viewingAs.playerId]);
  return <section class="reg-list" aria-label="当前登记">
    <h2>当前登记</h2>
    {!registrations.length && <p>这个视角当前没有登记事项。</p>}
    {order.map(status => {
      const group = registrations.filter(row => row.status === status);
      if (!group.length) return null;
      const id = `${heading}-${status}`;
      return <section key={status} class="reg-group" data-status={status} aria-labelledby={id}>
        <h3 id={id}>{statuses[status]} <small>{group.length} 项</small></h3>
        {group.map(row => {
          const View = views[row.kind];
          return <View key={scope + row.id} registration={row} display={display} submit={submit} upload={upload} focusRow={focusRow} />;
        })}
      </section>;
    })}
  </section>;
}
