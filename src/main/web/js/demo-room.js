'use strict';

// The temporary judge identity belongs to this tab only. Existing identity
// cookies and the user's normal tournament session are left intact.
window.ZooDemoClient = class ZooDemoClient {
  constructor({ onRoom, onError }) {
    this.onRoom = onRoom;
    this.onError = onError;
    this.context = null;
    this.previousSession = null;
    this.timer = null;
    this.pending = false;
    this.generation = 0;
    this.lastSnapshot = '';
    this.actionDepth = 0;
  }

  get active() { return !!this.context; }

  route(path) {
    if (!this.active) return path;
    const prefix = `/api/rooms/${encodeURIComponent(this.context.roomId)}`;
    return path === prefix || path.startsWith(prefix + '/') ? path.replace('/api/rooms/', '/api/demo/rooms/') : path;
  }

  async create(previousSession) {
    if (this.active) this.leave();
    const response = await fetch('/api/demo/rooms', { method: 'POST' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '暂时无法创建演示房间');
    this.previousSession = previousSession;
    this.context = { roomId: data.room.id, session: data.session };
    this.save();
    return data;
  }

  save() {
    try { sessionStorage.setItem('zoo_demo_room', JSON.stringify(this.context)); } catch {}
  }

  async restore(id) {
    let saved;
    try { saved = JSON.parse(sessionStorage.getItem('zoo_demo_room') || 'null'); } catch {}
    if (!saved || saved.roomId !== id || !saved.session?.token) return null;
    this.context = saved;
    const response = await fetch(`/api/demo/rooms/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${saved.session.token}` } });
    const data = await response.json();
    if (!response.ok) { this.leave(); return null; }
    return { ...data, session: saved.session };
  }

  snapshotKey(room) {
    const { nextInMs, ...state } = room.demo;
    return `${room.revision}:${JSON.stringify(state)}`;
  }

  beginAction() {
    if (!this.active) return null;
    this.actionDepth++;
    clearTimeout(this.timer);
    this.generation++;
    return this.context.roomId;
  }

  endAction(id, room) {
    if (!id || id !== this.context?.roomId) return;
    this.actionDepth = Math.max(0, this.actionDepth - 1);
    if (!this.actionDepth) this.watch(room);
  }

  watch(acceptedRoom) {
    if (this.actionDepth) return;
    clearTimeout(this.timer);
    if (acceptedRoom?.id === this.context?.roomId) this.lastSnapshot = this.snapshotKey(acceptedRoom);
    const generation = ++this.generation;
    const frozen = !!acceptedRoom?.demo?.observer && acceptedRoom.demo.paused;
    const poll = async () => {
      if (!this.active || generation !== this.generation) return;
      try {
        const response = await fetch(`/api/demo/rooms/${encodeURIComponent(this.context.roomId)}`, { headers: { Authorization: `Bearer ${this.context.session.token}` } });
        const data = await response.json();
        if (!this.active || generation !== this.generation) return;
        if (!response.ok) throw Object.assign(new Error(data.error || '演示连接暂时中断'), { status: response.status });
        const { nextInMs } = data.room.demo;
        const key = this.snapshotKey(data.room);
        // A paused observer changes only through an explicit action response.
        // Keep heartbeat/error handling without replaying delayed autoplay.
        if (!frozen && key !== this.lastSnapshot) { this.lastSnapshot = key; this.onRoom(data.room); }
        this.pollDelay = frozen || data.room.demo.paused ? 1800 : data.room.demo.filling || data.room.demo.confirmingRecipients ? Math.max(50, Math.min(650, nextInMs)) : data.room.demo.waiting ? 1800 : 650;
      } catch (error) {
        if (!this.active || generation !== this.generation) return;
        if ([403, 404].includes(error.status)) { this.onError(error); return; }
      }
      if (this.active && generation === this.generation) this.timer = setTimeout(poll, document.hidden ? 3000 : this.pollDelay || 650);
    };
    void poll();
  }

  leave() {
    const previous = this.previousSession;
    const context = this.context;
    clearTimeout(this.timer);
    this.generation++;
    this.context = null;
    this.previousSession = null;
    this.lastSnapshot = '';
    this.actionDepth = 0;
    try { sessionStorage.removeItem('zoo_demo_room'); } catch {}
    if (context) void fetch(`/api/demo/rooms/${encodeURIComponent(context.roomId)}/actions`, {
      method: 'POST', headers: { Authorization: `Bearer ${context.session.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'demo_close' }), keepalive: true,
    }).catch(() => {});
    return previous;
  }
};
