import { forgetInvalidTabToken, tabRoomToken } from '../identity';
import type { ArenaIdentity } from '../identity';

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

class HallError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface Account {
  name: string;
  judge: boolean;
  expired: boolean;
  tutorial: boolean;
  demo: boolean;
  played: number;
  required: number;
  /** The current tutorial versions. */
  versions: { player?: number; judge?: number };
  /** The versions this account passed, by tutorial. */
  passed: { player?: number; judge?: number };
}
export interface HallAccess {
  enabled: boolean;
  account: Account | null;
  session: ArenaIdentity | null;
  creation: 'judge' | 'automatic' | 'companion-test';
}
export interface Summary {
  id: string;
  title: string;
  phase: string;
  joinCode?: string;
  roundNumber?: number;
  plannedRounds?: number;
  occupied?: number;
  winners?: { name: string; score: number }[];
}

function readAccount(value: unknown): Account | null {
  if (!object(value) || typeof value.name !== 'string') return null;
  const progress = object(value.judgeCertification) ? value.judgeCertification : {};
  const played = typeof progress.completedPlayerRounds === 'number' ? progress.completedPlayerRounds : 0;
  const required = typeof progress.requiredPlayerRounds === 'number' ? Math.max(3, progress.requiredPlayerRounds) : 3;
  const versions = object(value.tutorialVersions) ? value.tutorialVersions : {};
  const completions = object(value.tutorialCompletions) ? value.tutorialCompletions : {};
  const passed = (mode: 'player' | 'judge') => {
    const entry = completions[mode];
    return object(entry) && typeof entry.version === 'number' ? entry.version : undefined;
  };
  return { name: value.name, judge: value.canJudge === true, demo: value.canUseDemoRooms === true, played, required,
    expired: object(value.judgeCertificate) && value.judgeCertificate.expired === true,
    tutorial: value.canJudge === true || value.hasJudgeCertification === true || played >= required,
    versions: { player: typeof versions.player === 'number' ? versions.player : undefined,
      judge: typeof versions.judge === 'number' ? versions.judge : undefined },
    passed: { player: passed('player'), judge: passed('judge') } };
}

function identity(value: unknown, bearer?: string): ArenaIdentity {
  if (!object(value) || typeof value.name !== 'string' || (value.role !== 'player' && value.role !== 'judge')) {
    throw new Error('未收到有效赛事身份。');
  }
  const token = bearer || value.token;
  if (typeof token !== 'string' || !token) throw new Error('服务器没有确认赛事会话。');
  return { name: value.name, role: value.role, requiresBattleTag: value.requiresBattleTag === true, token };
}

export function hallApi(signal: AbortSignal, request: typeof fetch = fetch) {
  async function call(path: string, body?: object, token?: string): Promise<Record<string, unknown>> {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (body) headers.set('Content-Type', 'application/json');
    const res = await request(path, { signal, headers, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      credentials: 'same-origin', cache: 'no-store' });
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) throw new HallError(res.status, object(data) && typeof data.error === 'string' ? data.error : `请求失败（${res.status}）`);
    if (!object(data)) throw new Error('赛事大厅响应无效。');
    return data;
  }
  return {
    async access(view: 'hall' | 'identity' = 'hall'): Promise<HallAccess> {
      const saved = tabRoomToken();
      const shared = (window as Window & { ZooAccountResponse?: Promise<{ enabled: boolean; account: unknown }> }).ZooAccountResponse;
      const accountResponse = shared ? shared.catch(() => call('/api/auth/me')) : call('/api/auth/me');
      const [accountResult, settings, verification] = await Promise.allSettled([
        accountResponse, view === 'hall' ? call('/api/info?view=hall') : null, saved ? call('/api/session', undefined, saved) : null,
      ]);
      if (accountResult.status === 'rejected') throw accountResult.reason;
      const me = accountResult.value;
      if (typeof me.enabled !== 'boolean') throw new Error('无法确认网站账户状态。');
      const account = readAccount(me.account);
      const access: HallAccess = { enabled: me.enabled, account, session: null, creation: 'judge' };
      if (me.enabled && !account) return access;
      if (settings.status === 'rejected') throw settings.reason;
      const info = settings.value;
      if (info?.creationMode === 'automatic' || info?.creationMode === 'companion-test') access.creation = info.creationMode;
      if (!saved) return access;
      try {
        if (verification.status === 'rejected') throw verification.reason;
        const session = identity(verification.value, saved);
        const same = !account || account.name.normalize('NFC') === session.name.normalize('NFC');
        if (same && (!account || session.role !== 'judge' || account.judge)) access.session = session;
        else forgetInvalidTabToken(saved);
      } catch (error) {
        if (!(error instanceof HallError) || ![401, 403].includes(error.status)) throw error;
        forgetInvalidTabToken(saved);
      }
      return access;
    },
    async select(role: ArenaIdentity['role'], guestName?: string) {
      const data = await call('/api/session', guestName === undefined ? { role } : { role, name: guestName });
      return identity(data);
    },
    async repair(name: string, token: string) {
      return identity(await call('/api/session/identity', { name }, token), token);
    },
    async rooms() {
      const data = await call('/api/rooms');
      if (!Array.isArray(data.rooms)) throw new Error('未收到有效房间列表。');
      return data.rooms.filter((r): r is Summary => object(r) && typeof r.id === 'string'
        && typeof r.title === 'string' && typeof r.phase === 'string');
    },
    async create(token: string, title: string, rounds: number, baseScores: number[], test: boolean) {
      const data = await call('/api/rooms', { title, plannedRounds: rounds, baseScores, orderBasis: 'total',
        ...(test && { settings: { betaTest: true } }) }, token);
      if (!object(data.room) || !object(data.room.display) || typeof data.room.display.roomId !== 'string') {
        throw new Error('房间请求已发送，但未收到有效房间号。请刷新大厅核实，不要重复创建。');
      }
      return data.room.display.roomId;
    },
  };
}
export type HallApi = ReturnType<typeof hallApi>;

export interface HallContext { api: HallApi; access: Promise<HallAccess> }
type HallWindow = Window & { ZooHallContext?: HallContext };

export function getHallContext(): HallContext | null {
  return (window as HallWindow).ZooHallContext ?? null;
}

export function publishHallContext(context: HallContext) {
  const host = window as HallWindow;
  host.ZooHallContext = context;
  return () => {
    if (host.ZooHallContext === context) delete host.ZooHallContext;
  };
}
