import { useMemo, useState } from 'preact/hooks';
import { hallPath } from '../hall/routes';
import { RoomApp } from '../room-app';
import { createPageState } from '../state/page';
import type { PageCommand } from '../types';
import { previewLobby } from './preview-lobby';
import { evidenceUse } from './preview-work';
import { previewPage, scenes, viewers, type Scene, type Viewer } from './preview-data';
import '../styles/demo-preview.css';

function initial<T extends string>(options: Record<T, string>, field: string, fallback: T) {
  const value = new URLSearchParams(location.search).get(field);
  return value && Object.hasOwn(options, value) ? value as T : fallback;
}

function previewClient(scene: Scene, viewer: Viewer, lobby: ReturnType<typeof previewLobby>) {
  const state = createPageState();
  const page = scene === 'lobby' ? lobby.read(viewer) : previewPage(scene, viewer);
  state.show(page);
  state.connection.value = 'live';
  let serial = 0;
  function replay() {
    const current = state.display.peek();
    if (!current) return;
    if (current.postgame) {
      state.display.value = { ...current, postgame: { ...current.postgame,
        rolls: [{ id: `preview-roll-${++serial}`, dice: [3, 5] }] } };
    }
    if (current.playing) {
      state.display.value = { ...current, playing: { ...current.playing,
        notices: [...current.playing.notices, `第 ${12 + ++serial} 回合已开始。`],
        clock: { gameRound: 12 + serial, phase: 'combat' }, observedRound: 12 + serial } };
    }
  }
  async function submit(command: PageCommand) {
    if (scene === 'lobby') {
      state.show(lobby.apply(viewer, command));
      return;
    }
    // Several seats can offer the same command (the judge's stand-in 准备), so the player in the payload picks the row.
    const row = state.registrations.peek().find(item => item.command?.type === command.type
      && item.command.payload.playerId === command.payload.playerId);
    if (!row) throw new Error('当前场景没有此操作');
    const current = state.display.peek()!;
    // The player's own 准备就绪 toggles, as the room offers 取消准备 while refreshes remain; a stand-in confirmation stays.
    const ready = command.payload.ready !== false;
    const toggles = command.type === 'confirm_draw_animal' && viewer === 'player';
    const readied = command.type === 'confirm_draw_animal' && current.draw ? { ...current, draw: { ...current.draw,
      seats: current.draw.seats.map(seat => seat.playerId === command.payload.playerId ? { ...seat, confirmed: ready } : seat) } }
      : current;
    const display = command.type === 'preview_review' ? { ...current, resultConflicts: [] } : readied;
    const returned = command.type === 'preview_verdict' && command.payload.verdict === 'returned';
    // Once ready, the room stops offering that player a refresh, as the server does; cancelling offers it again.
    const refreshId = `draw:refresh:${String(command.payload.playerId)}`;
    const kept = state.registrations.peek().filter(item => readied === current || item.id !== refreshId);
    const offered = toggles && !ready ? [...kept, ...page.registrations.filter(item => item.id === refreshId)] : kept;
    state.show({ ...page, display, registrations: offered.map(item => {
      if (item === row && toggles && row.command) return { ...item, title: ready ? '取消本人准备' : '确认本人准备就绪',
        status: ready ? 'completed' : 'available', command: { ...row.command, payload: { ...row.command.payload, ready: !ready } } };
      // The God's 共生动物 stays open to change once chosen, as on the server; other rows close.
      if (item === row) return { ...item, status: 'completed', values: command.payload,
        command: row.id === 'setup:god-role' ? row.command : null };
      if (returned && item.id === 'preview:execution:proof') return { ...item, status: 'waiting' };
      return item;
    }) });
  }
  async function upload(useId: string, files: readonly File[]): Promise<string[]> {
    if (useId !== evidenceUse || !files.length || files.length > 4) throw new Error('请选择 1 至 4 张执行截图');
    if (files.some(file => !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 6 * 1024 * 1024)) {
      throw new Error('请选择不超过 6 MB 的 PNG、JPEG 或 WebP 截图');
    }
    return files.map((_, i) => `preview-attachment-${i + 1}`);
  }
  return { ...state, submit, replay, upload };
}

export function RoomPreview() {
  const [scene, chooseScene] = useState(() => initial<Scene>(scenes, 'scene', 'playing'));
  const [viewer, chooseViewer] = useState(() => initial<Viewer>(viewers, 'viewer', 'judge'));
  const [lobby] = useState(() => previewLobby(previewPage('lobby', 'player')));
  const client = useMemo(() => previewClient(scene, viewer, lobby), [scene, viewer, lobby]);
  function select(next: Scene, role: Viewer) {
    chooseScene(next);
    chooseViewer(role);
    const url = new URL(location.href);
    url.searchParams.set('scene', next);
    url.searchParams.set('viewer', role);
    url.hash = '';
    history.replaceState(history.state, '', url);
  }
  return <>
    <nav class="preview-tools" aria-label="房间演示控制">
      <strong class="preview-title">房间演示</strong>
      <label class="preview-scene"><span>场景</span>
        <select value={scene} onChange={e => select(e.currentTarget.value as Scene, viewer)}>
          {Object.entries(scenes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <div class="preview-views" role="group" aria-label="观察视角">
        {(Object.keys(viewers) as Viewer[]).map(role => <button key={role} type="button" aria-pressed={role === viewer}
          onClick={() => select(scene, role)}>{viewers[role]}</button>)}
      </div>
      {scene === 'evidence' && <a href="#playing-work">查看技能登记 ↓</a>}
      {(scene === 'playing' || scene === 'postgame') && <button class="preview-event" type="button" onClick={client.replay}>
        {scene === 'playing' ? '模拟回合通知' : '演示锦鲤掷骰'}</button>}
      <a class="preview-exit" href={hallPath}>返回大厅 <span aria-hidden="true">↗</span></a>
    </nav>
    <RoomApp key={`${scene}:${viewer}`} client={client} isolated reference={client.display.peek()!.roomId} />
  </>;
}
