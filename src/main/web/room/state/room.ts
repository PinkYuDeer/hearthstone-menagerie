import { batch, signal, type Signal } from '@preact/signals';
import type { PageCommand, PublicRoomPage } from '../types.ts';
import { ApiError, createRoomApi, type Action, type Session } from './api.ts';

type Connection = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'offline';
type Transport = ReturnType<typeof createRoomApi>;

interface Visit extends Session {
  roomId: string;
  controller: AbortController;
  stop?: () => void;
  timer?: ReturnType<typeof setTimeout>;
  deadline?: ReturnType<typeof setTimeout>;
  sequence: number;
  backoff: number;
  uncertain: Map<string, Action>;
  files: Map<string, WeakMap<File, string>>;
}

function update<T>(part: Signal<T>, next: T) {
  if (JSON.stringify(part.peek()) !== JSON.stringify(next)) part.value = next;
}

function message(value: unknown) {
  return value instanceof Error ? value.message : '请求失败，请重试';
}

function commandKey(command: PageCommand) {
  return JSON.stringify(command, (_name, value: unknown) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : Number(a > b)));
  });
}

function operationId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function createRoomClient(api: Transport = createRoomApi()) {
  const display = signal<PublicRoomPage['display'] | null>(null);
  const registrations = signal<PublicRoomPage['registrations']>([]);
  const control = signal<PublicRoomPage['control'] | null>(null);
  const connection = signal<Connection>('idle');
  const error = signal('');
  const busy = signal(false);
  let active: Visit | null = null;

  function close() {
    const visit = active;
    active = null;
    visit?.controller.abort();
    visit?.stop?.();
    clearTimeout(visit?.timer);
    clearTimeout(visit?.deadline);
    batch(() => {
      display.value = null;
      registrations.value = [];
      control.value = null;
      busy.value = false;
      error.value = '';
      connection.value = 'idle';
    });
  }

  function unavailable(reason: string) {
    batch(() => {
      close();
      connection.value = 'offline';
      error.value = reason;
    });
  }

  // A reveal/refresh deadline can change an action without a room mutation or SSE edge.
  // Read once at that server-relative time (works even if the browser clock is wrong); never synthesize an action.
  function scheduleRead(visit: Visit, page: PublicRoomPage) {
    clearTimeout(visit.deadline);
    const draw = page.display.draw;
    if (!draw?.nextChangeAt) return;
    const delay = Date.parse(draw.nextChangeAt) - Date.parse(draw.serverNow);
    if (!Number.isFinite(delay) || delay <= 0) return;
    visit.deadline = setTimeout(() => {
      visit.deadline = undefined;
      if (active !== visit) return;
      const start = visit.sequence;
      api.read(visit.roomId, visit).then(({ room }) => accept(visit, room, start)).catch((cause: unknown) => {
        if (active !== visit) return;
        if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) unavailable(message(cause));
        else reconnect(visit);
      });
    }, delay + 30);
  }

  function accept(visit: Visit, page: PublicRoomPage, start: number) {
    if (active !== visit || visit.roomId !== page.display.roomId) return;
    const before = display.peek();
    const revision = before?.revision ?? -1;
    // A push may include a presence change without advancing the room. Don't roll it back with an older in-flight read/write response.
    if (page.display.revision < revision || page.display.revision === revision && start < visit.sequence) return;
    if (page.display.revision === revision && before?.draw && page.display.draw
      && Date.parse(page.display.draw.serverNow) < Date.parse(before.draw.serverNow)) return;
    visit.sequence++;
    scheduleRead(visit, page);
    batch(() => {
      update(display, page.display);
      update(registrations, page.registrations);
      update(control, page.control);
    });
  }

  function reconnect(visit: Visit) {
    if (active !== visit || visit.timer !== undefined) return;
    visit.stop?.();
    clearTimeout(visit.deadline);
    visit.stop = undefined;
    connection.value = 'reconnecting';
    visit.timer = setTimeout(() => {
      visit.timer = undefined;
      void connect(visit).catch(() => {}); // connect owns the retry / terminal error policy
    }, visit.backoff);
    visit.backoff = Math.min(visit.backoff * 2, 16000);
  }

  async function connect(visit: Visit) {
    const start = visit.sequence;
    try {
      const { room, streamId } = await api.read(visit.roomId, visit);
      if (active !== visit) return;
      visit.roomId = room.display.roomId;
      accept(visit, room, start);
      // On a reconnect the GET renews the correct viewer cookie and covers equal-revision auxiliary changes missed while disconnected.
      visit.stop = api.subscribe(visit.roomId, streamId, {
        page: page => accept(visit, page, visit.sequence),
        opened() {
          if (active !== visit) return;
          connection.value = 'live';
          visit.backoff = 1000;
        },
        disconnected: () => reconnect(visit),
        deleted() {
          if (active === visit) unavailable('房间已解散');
        },
      });
      error.value = '';
    } catch (cause) {
      if (active !== visit) return;
      if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) unavailable(message(cause));
      else {
        error.value = message(cause);
        reconnect(visit);
      }
      throw cause;
    }
  }

  async function open(reference: string, token: string | null = null) {
    close();
    const controller = new AbortController();
    const visit: Visit = { roomId: reference.trim(), token, signal: controller.signal, controller, backoff: 1000,
      sequence: 0, uncertain: new Map(), files: new Map() };
    active = visit;
    connection.value = 'connecting';
    await connect(visit);
  }

  function ready() {
    if (!active || !display.peek() || !active.token) throw new Error('请先以参赛选手或裁判身份打开房间');
    if (busy.peek()) throw new Error('正在提交，请勿重复操作');
    return active;
  }

  async function submit(command: PageCommand) {
    const visit = ready();
    const key = commandKey(command);
    const revision = display.peek()!.revision;
    // Keep only submissions whose outcome is unknown. A deliberate retry reuses the original revision and id, never a second roll / score.
    const action = visit.uncertain.get(key) ?? {
      ...structuredClone(command.payload), type: command.type, operationId: operationId(), revision,
    };
    visit.uncertain.set(key, action);
    const start = visit.sequence;
    busy.value = true;
    error.value = '';
    try {
      const page = await api.act(visit.roomId, visit, action, command.target);
      if (active !== visit) throw new Error('已离开此房间');
      visit.uncertain.delete(key);
      if (page) accept(visit, page, start);
      else unavailable('房间已解散');
    } catch (cause) {
      if (active !== visit) throw cause;
      if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500 && cause.status !== 408) {
        visit.uncertain.delete(key);
        if (cause.status === 409) {
          const readAt = visit.sequence;
          try {
            const { room } = await api.read(visit.roomId, visit);
            accept(visit, room, readAt);
          } catch {
            // Keep the original rejection; a disconnected stream has its own recovery.
          }
        }
      }
      if (active === visit) error.value = message(cause);
      throw cause;
    } finally {
      if (active === visit) busy.value = false;
    }
  }

  async function upload(useId: string, files: readonly File[]): Promise<string[]> {
    const visit = ready();
    if (!useId || files.length < 1 || files.length > 4) throw new Error('每次须选择 1 至 4 张技能截图');
    const saved = visit.files.get(useId) ?? new WeakMap<File, string>();
    visit.files.set(useId, saved);
    busy.value = true;
    error.value = '';
    try {
      const ids: string[] = [];
      for (const file of files) {
        const id = saved.get(file) ?? await api.upload(visit.roomId, visit, useId, file);
        if (active !== visit) throw new Error('已离开此房间');
        saved.set(file, id);
        ids.push(id);
      }
      return ids;
    } catch (cause) {
      if (active === visit) error.value = message(cause);
      throw cause;
    } finally {
      if (active === visit) busy.value = false;
    }
  }

  return { display, registrations, control, connection, error, busy, open, submit, upload, close };
}
