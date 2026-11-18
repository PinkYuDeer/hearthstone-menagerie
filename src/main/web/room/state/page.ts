import { batch, signal, type Signal } from '@preact/signals';
import type { PageCommand, PublicRoomPage } from '../types';
import type { Action } from './api';

type Connection = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'offline';

export function update<T>(part: Signal<T>, next: T) {
  if (JSON.stringify(part.peek()) !== JSON.stringify(next)) part.value = next;
}

export function createPageState() {
  const display = signal<PublicRoomPage['display'] | null>(null);
  const registrations = signal<PublicRoomPage['registrations']>([]);
  const control = signal<PublicRoomPage['control'] | null>(null);
  const connection = signal<Connection>('idle');
  const error = signal('');
  const busy = signal(false);
  function show(page: PublicRoomPage | null) {
    batch(() => {
      update(display, page?.display ?? null);
      update(registrations, page?.registrations ?? []);
      update(control, page?.control ?? null);
      if (!page) {
        busy.value = false;
        error.value = '';
        connection.value = 'idle';
      }
    });
  }
  return { display, registrations, control, connection, error, busy, show };
}

export function commandKey(command: PageCommand) {
  return JSON.stringify(command, (_name, value: unknown) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left < right ? -1 : Number(left > right)));
  });
}

export function createAction(command: PageCommand, revision: number): Action {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const operationId = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return { ...structuredClone(command.payload), type: command.type, operationId, revision };
}
