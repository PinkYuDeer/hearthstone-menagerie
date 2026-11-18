import { batch, signal } from '@preact/signals';
import { ApiError, type Action } from '../state/api';
import { commandKey, createAction, createPageState, update } from '../state/page';
import type { PageCommand } from '../types';
import { createDemoApi, type Credential, type DemoEnvelope } from './api';
import { forgetCredential, restoreCredential, saveCredential, showDemoUrl } from './session';
import type { DemoControl, DemoLessonView, DemoMode } from './types';

type Value = PageCommand['payload'][string];

interface Visit {
  credential?: Credential;
  lifetime: AbortController;
  read?: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  backoff: number;
  historyUncertain: boolean;
  uncertain: Map<string, Action>;
  files: Map<string, WeakMap<File, string>>;
}

export const endDemoControl: DemoControl = {
  id: 'demo_close', label: '结束演示', command: { type: 'demo_close', payload: {} }, confirmation: '确定结束本次演示？',
};

function message(cause: unknown) {
  return cause instanceof Error ? cause.message : '演示请求失败，请重试';
}

function jsonValue(value: unknown): value is Value {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(jsonValue);
  return typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every(jsonValue);
}

function stopReading(visit: Visit) {
  clearTimeout(visit.timer);
  visit.read?.abort();
}

function definitive(cause: unknown) {
  return cause instanceof ApiError && cause.status >= 400 && cause.status < 500 && cause.status !== 408;
}

export function createDemoClient(api = createDemoApi()) {
  const { display, registrations, control, connection, error, busy, show } = createPageState();
  const lesson = signal<DemoLessonView | null>(null);
  let active: Visit | null = null;

  function close() {
    const visit = active;
    active = null;
    if (visit) stopReading(visit);
    visit?.lifetime.abort();
    batch(() => {
      show(null);
      lesson.value = null;
    });
  }

  function begin(): Visit {
    close();
    const visit: Visit = { lifetime: new AbortController(), backoff: 1000, historyUncertain: false,
      uncertain: new Map(), files: new Map() };
    active = visit;
    connection.value = 'connecting';
    return visit;
  }

  function offline(cause: unknown) {
    batch(() => {
      close();
      connection.value = 'offline';
      error.value = message(cause);
    });
  }

  function accept(visit: Visit, { room, demo, reset }: DemoEnvelope) {
    const previous = display.peek();
    // Test navigation may restore an older snapshot. A lost navigation reply can only be reconciled by an authoritative GET.
    if (previous && room.display.revision < previous.revision && !reset && !visit.historyUncertain) return;
    if (reset || visit.historyUncertain || previous?.gameNumber !== room.display.gameNumber
      || JSON.stringify(previous?.viewingAs) !== JSON.stringify(room.display.viewingAs)) {
      visit.files.clear();
      visit.uncertain.clear();
    }
    visit.historyUncertain = false;
    visit.backoff = 1000;
    batch(() => {
      show(room);
      update(lesson, demo);
      if (connection.peek() !== 'live') error.value = '';
      connection.value = 'live';
    });
  }

  // A paused simulation can still have a server-side draw reveal deadline.
  function schedule(visit: Visit, delay = lesson.peek()?.nextInMs) {
    clearTimeout(visit.timer);
    if (visit !== active || delay == null) return;
    visit.timer = setTimeout(() => {
      void read(visit).catch(() => {}); // read publishes either the retry state or a terminal error.
    }, Math.max(50, delay));
  }

  async function read(visit: Visit) {
    const auth = visit.credential;
    if (!auth || active !== visit) return;
    const request = new AbortController();
    visit.read = request;
    try {
      const page = await api.read(auth, request.signal);
      if (request.signal.aborted) return;
      if (!display.peek()) showDemoUrl(auth.id);
      accept(visit, page);
      schedule(visit);
    } catch (cause) {
      if (request.signal.aborted) return;
      if (cause instanceof ApiError && [401, 403, 404, 410].includes(cause.status)) {
        forgetCredential(auth);
        offline(cause);
      } else {
        connection.value = 'reconnecting';
        error.value = message(cause);
        schedule(visit, visit.backoff);
        visit.backoff = Math.min(16000, visit.backoff * 2);
      }
      throw cause;
    } finally {
      if (visit.read === request) visit.read = undefined;
    }
  }

  async function start(mode: DemoMode | null) {
    const visit = begin();
    try {
      const { credential, page } = await api.create(mode, visit.lifetime.signal);
      if (active !== visit) return;
      visit.credential = credential;
      let warning = '';
      try {
        saveCredential(credential);
        showDemoUrl(credential.id);
      } catch {
        warning = '浏览器未能保存演示会话，刷新后需重新开始';
      }
      batch(() => {
        accept(visit, page);
        error.value = warning;
      });
      schedule(visit);
    } catch (cause) {
      if (active !== visit) return;
      offline(cause);
      throw cause;
    }
  }

  async function resume(id: string) {
    const visit = begin();
    try {
      visit.credential = restoreCredential(id);
    } catch (cause) {
      offline(cause);
      throw cause;
    }
    await read(visit);
  }

  function checkVisit(visit: Visit) {
    if (active !== visit) throw new Error('已离开此演示');
  }

  async function write<T>(operation: (visit: Visit, auth: Credential) => Promise<T>) {
    const visit = active;
    if (!visit?.credential || !display.peek()) throw new Error('请先打开本标签页的演示会话');
    if (busy.peek()) throw new Error('正在提交，请勿重复操作');
    if (connection.peek() !== 'live') throw new Error('正在恢复演示连接，请稍后重试');
    stopReading(visit);
    busy.value = true;
    error.value = '';
    try {
      const result = await operation(visit, visit.credential);
      if (active === visit) schedule(visit);
      return result;
    } catch (cause) {
      if (active !== visit) throw cause;
      // Even a 403/404 on a command or attachment may just mean the current viewer cannot perform that action.
      // Only the room GET can invalidate credentials. It also reconciles a write whose reply was lost.
      if (!definitive(cause) || cause instanceof ApiError && [401, 403, 404, 409, 410].includes(cause.status)) {
        await read(visit).catch(() => {});
      } else schedule(visit);
      if (active === visit && connection.peek() === 'live') error.value = message(cause);
      throw cause;
    } finally {
      if (active === visit) busy.value = false;
    }
  }

  async function send(command: PageCommand, navigation = false) {
    await write(async (visit, auth) => {
      const key = commandKey(command);
      const action = visit.uncertain.get(key) ?? createAction(command, display.peek()!.revision);
      try {
        const page = await api.act(auth, visit.lifetime.signal, action, command.target === 'companion');
        checkVisit(visit);
        visit.uncertain.delete(key);
        if (page) accept(visit, page);
        else {
          forgetCredential(auth);
          close();
        }
      } catch (cause) {
        if (!definitive(cause)) {
          if (navigation) visit.historyUncertain = true;
          else visit.uncertain.set(key, action);
        } else visit.uncertain.delete(key);
        throw cause;
      }
    });
  }

  async function submit(command: PageCommand) {
    if (command.type.startsWith('demo_')) throw new Error('请使用当前演示步骤的操作');
    await send(command);
  }

  async function run(item: DemoControl, payload: Record<string, unknown> = {}) {
    if (item.command.type === 'demo_close') {
      await write(async (visit, auth) => {
        await api.close(auth, visit.lifetime.signal);
        checkVisit(visit);
        forgetCredential(auth);
        close();
      });
      return;
    }
    const current = lesson.peek()?.controls.find(candidate => candidate.id === item.id);
    if (!current || JSON.stringify(current) !== JSON.stringify(item)) throw new Error('演示步骤已变化，请查看当前提示');
    const fields: PageCommand['payload'] = {};
    for (const [name, value] of Object.entries(payload)) {
      if (!Object.hasOwn(current.form?.properties ?? {}, name)) continue;
      if (!jsonValue(value)) throw new Error('演示表单值无效');
      fields[name] = value;
    }
    await send({ type: current.command.type, payload: { ...fields, ...current.command.payload } },
      current.command.type.startsWith('demo_observer_'));
  }

  async function upload(useId: string, files: readonly File[]): Promise<string[]> {
    if (!useId || files.length < 1 || files.length > 4) throw new Error('每次须选择 1 至 4 张技能截图');
    return write(async (visit, auth) => {
      const saved = visit.files.get(useId) ?? new WeakMap<File, string>();
      visit.files.set(useId, saved);
      const ids: string[] = [];
      for (const file of files) {
        const id = saved.get(file) ?? await api.upload(auth, visit.lifetime.signal, useId, file);
        checkVisit(visit);
        saved.set(file, id);
        ids.push(id);
      }
      return ids;
    });
  }

  return { display, registrations, control, connection, error, busy, submit, upload, lesson, start, resume, run, close };
}
