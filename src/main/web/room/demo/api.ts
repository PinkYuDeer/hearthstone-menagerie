import { ApiError } from '../state/api';
import type { Action } from '../state/api';
import type { PublicRoomPage } from '../types';
import type { DemoLessonView, DemoMode } from './types';

export interface Credential {
  id: string;
  token: string;
}
export interface DemoEnvelope {
  room: PublicRoomPage;
  demo: DemoLessonView;
  reset?: boolean;
}

const root = '/api/demo/rooms';
const view = '?view=page';
export const isRoomId = (id: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
export const isMode = (mode: string): mode is DemoMode => ['judge', 'player', 'auto', 'test'].includes(mode);
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function snapshot(v: unknown, id?: string): v is DemoEnvelope {
  if (!object(v) || !object(v.room) || !object(v.demo)) return false;
  const { room, demo } = v;
  if (!object(room.display) || typeof room.display.roomId !== 'string' || !isRoomId(room.display.roomId)) return false;
  if (id && id !== room.display.roomId) return false;
  return Number.isSafeInteger(room.display.revision) && Array.isArray(room.registrations) && object(room.control)
    && (demo.mode === null || typeof demo.mode === 'string' && isMode(demo.mode)) && Array.isArray(demo.controls)
    && typeof demo.paused === 'boolean' && (demo.nextInMs === null || typeof demo.nextInMs === 'number' && Number.isFinite(demo.nextInMs));
}

export function createDemoApi(request: typeof fetch = fetch) {
  async function json(path: string, signal: AbortSignal, auth?: Credential, init: RequestInit = {}): Promise<unknown> {
    const headers = new Headers(init.headers);
    if (auth) headers.set('Authorization', `Bearer ${auth.token}`);
    const response = await request(path + view, { ...init, signal, headers,
      credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
    const value: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message = object(value) && typeof value.error === 'string' ? value.error : `演示请求失败（${response.status}）`;
      throw new ApiError(response.status, message);
    }
    return value;
  }
  function path(auth: Credential, suffix = '') {
    if (!isRoomId(auth.id) || !auth.token) throw new Error('缺少本标签页的演示会话。');
    return `${root}/${auth.id}${suffix}`;
  }
  const post = (body: object): RequestInit => ({ method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' } });
  return {
    async create(mode: DemoMode | null, signal: AbortSignal) {
      const data = await json(root, signal, undefined, post(mode ? { mode } : {}));
      if (!object(data) || !object(data.session) || typeof data.session.token !== 'string' || !data.session.token || !snapshot(data)) {
        throw new Error('服务器未返回有效的独立演示会话。');
      }
      return { credential: { id: data.room.display.roomId, token: data.session.token }, page: { room: data.room, demo: data.demo } };
    },
    async read(auth: Credential, signal: AbortSignal) {
      const data = await json(path(auth), signal, auth);
      if (!snapshot(data, auth.id)) throw new Error('未收到本次演示的公开清单。');
      return data;
    },
    async act(auth: Credential, signal: AbortSignal, body: Action, companion = false) {
      const data = await json(path(auth, companion ? '/companion' : '/actions'), signal, auth, post(body));
      if (object(data) && data.deleted === true && data.roomId === auth.id) return null;
      if (!snapshot(data, auth.id)) throw new Error('未收到本次演示的动作结果。');
      return data;
    },
    async close(auth: Credential, signal: AbortSignal) {
      await json(path(auth, '/actions'), signal, auth, post({ type: 'demo_close' }));
    },
    async upload(auth: Credential, signal: AbortSignal, useId: string, file: File) {
      const mime = file.type || ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }[file.name.split('.').pop()!
        .toLowerCase()]);
      if (!useId || !mime || !['image/png', 'image/jpeg', 'image/webp'].includes(mime) || file.size > 6 * 1024 * 1024) {
        throw new Error('演示截图须为 PNG、JPEG 或 WebP，单张不超过 6 MB。');
      }
      const data = await json(path(auth, '/attachments'), signal, auth, { method: 'POST', body: file,
        headers: { 'Content-Type': mime, 'X-File-Name': encodeURIComponent(file.name), 'X-Skill-Request': useId } });
      if (!object(data) || !object(data.attachment) || typeof data.attachment.id !== 'string') throw new Error('演示截图没有有效编号。');
      return data.attachment.id;
    },
  };
}
