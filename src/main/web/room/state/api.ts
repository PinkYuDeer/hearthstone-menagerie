import type { PageCommand, PublicRoomPage } from '../types.ts';

export interface Session {
  token: string | null;
  signal: AbortSignal;
}

export interface PageEnvelope {
  room: PublicRoomPage;
  streamId?: string;
}

export interface StreamHandlers {
  page(page: PublicRoomPage): void;
  opened(): void;
  disconnected(): void;
  deleted(): void;
}

export type Action = PageCommand['payload'] & { type: string; revision: number; operationId: string };

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Check the wire envelope / discriminants here. Individual field shapes belong to the shared page contract.
function page(value: unknown): value is PublicRoomPage {
  return object(value) && object(value.display) && typeof value.display.roomId === 'string' && Number.isSafeInteger(value.display.revision)
    && Array.isArray(value.registrations) && object(value.control);
}

function envelope(value: unknown): PageEnvelope {
  if (!object(value) || !page(value.room)) throw new Error('房间响应不是新版公开清单');
  return { room: value.room, ...(typeof value.streamId === 'string' && { streamId: value.streamId }) };
}

function path(reference: string, tail = '') {
  if (!reference || reference === '.' || reference === '..') throw new Error('请输入有效的房间号');
  return `/api/rooms/${encodeURIComponent(reference)}${tail}?view=page`;
}

export function createRoomApi(request: typeof fetch = fetch, events = (url: string) => new EventSource(url)) {
  async function json(url: string, session: Session, init: RequestInit = {}): Promise<unknown> {
    const headers = new Headers(init.headers);
    if (session.token) headers.set('Authorization', `Bearer ${session.token}`);
    const response = await request(url, { ...init, headers, signal: session.signal, credentials: 'same-origin', cache: 'no-store' });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message = object(data) && typeof data.error === 'string' ? data.error : `房间请求失败（${response.status}）`;
      throw new ApiError(response.status, message);
    }
    return data;
  }

  return {
    async read(reference: string, session: Session) {
      const snapshot = envelope(await json(path(reference), session));
      if (session.token && !/^[a-f0-9]{24}$/.test(snapshot.streamId ?? '')) throw new Error('房间连接缺少观看者标识');
      return snapshot;
    },
    async act(id: string, session: Session, action: Action, target?: PageCommand['target']): Promise<PublicRoomPage | null> {
      const data = await json(path(id, target === 'companion' ? '/companion' : '/actions'), session, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
      });
      if (object(data) && data.deleted === true && data.roomId === id) return null;
      return envelope(data).room;
    },
    subscribe(id: string, streamId: string | undefined, handlers: StreamHandlers): () => void {
      // The selector only chooses the HttpOnly cookie tied to this canonical room and viewer.
      const url = path(id, '/events') + (streamId ? `&viewer=${encodeURIComponent(streamId)}` : '');
      const stream = events(url);
      stream.onopen = handlers.opened;
      stream.onerror = handlers.disconnected;
      stream.onmessage = event => {
        try {
          handlers.page(envelope(JSON.parse(event.data)).room);
        } catch {
          handlers.disconnected();
        }
      };
      stream.addEventListener('room_deleted', handlers.deleted);
      return () => {
        stream.onmessage = null;
        stream.onerror = null;
        stream.onopen = null;
        stream.removeEventListener('room_deleted', handlers.deleted);
        stream.close();
      };
    },
    async upload(id: string, session: Session, useId: string, file: File) {
      const formats: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
      const type = file.type || formats[file.name.split('.').at(-1)?.toLowerCase() ?? ''];
      if (!Object.values(formats).includes(type) || file.size > 6 * 1024 * 1024) throw new Error('截图须为 PNG、JPEG 或 WebP，单张不超过 6 MB');
      const data = await json(path(id, '/attachments'), session, { method: 'POST', body: file,
        headers: { 'Content-Type': type, 'X-File-Name': encodeURIComponent(file.name), 'X-Skill-Request': useId } });
      if (!object(data) || !object(data.attachment) || typeof data.attachment.id !== 'string') throw new Error('截图上传未返回编号');
      return data.attachment.id;
    },
  };
}
