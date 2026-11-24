import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { roomStageLabels } from '../components/room-header';
import { navigateArena } from '../shell/arena-navigation';
import type { HallApi, Summary } from './api';
import { hallPath, hallUrl } from './routes';

const pageSize = 40;
function stageName(phase: string) {
  return Object.entries(roomStageLabels).find(([id]) => id === phase)?.[1] ?? '赛事进行中';
}

interface DirectoryProps {
  api: HallApi;
  historical: boolean;
  judge?: boolean;
  children?: ComponentChildren;
}

export function RoomDirectory({ api, historical, judge, children }: DirectoryProps) {
  const [rooms, setRooms] = useState<Summary[]>([]);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(true);
  const [problem, setProblem] = useState('');
  const serial = useRef(0);
  async function refresh() {
    const seq = ++serial.current;
    setBusy(true);
    try {
      const list = await api.rooms();
      if (seq !== serial.current) return;
      setRooms(list);
      setProblem('');
    } catch (error) {
      if (seq === serial.current) setProblem(error instanceof Error ? error.message : '无法取得房间列表');
    } finally {
      if (seq === serial.current) setBusy(false);
    }
  }
  useEffect(() => {
    void refresh();
    return () => {
      ++serial.current;
    };
  }, [api]);
  const visible = rooms.filter(r => (r.phase === 'finished') === historical);
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const current = Math.min(page, pages);
  const items = visible.slice((current - 1) * pageSize, current * pageSize);
  return <section class="panel hall-rooms" aria-label={historical ? '历史对局' : '当前房间'}>
    <div class="panel-heading"><div><h2>{historical ? '历史对局' : '赛事房间'}</h2>
      {historical && <p class="history-description">回看胜利者、历局动物与计分明细。开启加赛的赛事会回到当前房间。</p>}</div>
      <div class="history-hall-actions">{historical && <a class="button outline small" href={hallUrl()}>返回赛事大厅</a>}
        <button class="button subtle small" type="button" disabled={busy} onClick={() => { void refresh(); }}>刷新</button></div>
    </div>
    {!historical && <form action={hallPath} method="get" class="join-room-form" onSubmit={event => {
      event.preventDefault();
      const code = new FormData(event.currentTarget).get('room');
      if (typeof code === 'string' && /^[A-Za-z0-9]{6}$/u.test(code.trim())) navigateArena(hallUrl(code.trim()));
    }}>
      <input aria-label="房间号" name="room" required maxLength={6} pattern="[A-Za-z0-9]{6}" autoComplete="off" spellcheck={false}
        placeholder="输入 6 位房间号" /><button class="button outline" type="submit">加入</button></form>}
    {busy && <p role="status">正在读取房间…</p>}
    {problem && <p role="alert">{problem}</p>}
    {!busy && !problem && !items.length && <div class="empty-state"><span class="empty-symbol">{historical ? '∑' : '08'}</span>
      <h3>{historical ? '好局的故事，留在这里。' : '等一个房间，等一场好局。'}</h3>
      <p>{historical ? '赛事完赛后自动收录，可回看历局动物与每一项计分。' : judge ? '创建赛事后，八名选手即可加入。'
        : '等待裁判创建赛事，或输入房间号加入。'}</p></div>}
    {items.length > 0 && <ul class={historical ? 'history-room-grid' : 'active-room-list'}>{items.map(r => <li key={r.id}>
      <a class={`room-list-item${historical ? ' historical-room-item' : ''}`} href={hallUrl(r.joinCode || r.id)}>
        <div><span class="room-number">{r.joinCode || r.id.slice(0, 8).toUpperCase()}</span><h3>{r.title}</h3>
          <p>{historical ? `已完赛 · ${r.roundNumber ?? r.plannedRounds ?? 1} 局已结算` : `${stageName(r.phase)} · 第 ${r.roundNumber ?? 1} 局`}
            {!historical && r.plannedRounds && ` / ${r.plannedRounds} 局`}</p></div>
        {historical ? <div class="history-card-winners"><span class="history-winner-label">
          {(r.winners?.length ?? 0) > 1 ? '并列获胜' : '最终获胜者'}</span>
          {r.winners?.length ? r.winners.map(w => <span class="history-winner-row" key={w.name}>{w.name}<strong>{w.score} 分</strong></span>)
            : <span>获胜者待同步</span>}</div> : <span class="room-occupancy"><strong>{r.occupied ?? 0}</strong> / 8 入座</span>}
        <span class="text-link">{historical ? '查看履历 →' : '进入房间'}</span></a></li>)}</ul>}
    {(pages > 1 || historical && items.length > 0) && <nav class="history-pagination" aria-label="房间列表分页">
      <button class="button outline small" disabled={current === 1} onClick={() => setPage(current - 1)}>上一页</button>
      <span role="status">第 {current} / {pages} 页，共 {visible.length} 场</span>
      <button class="button outline small" disabled={current === pages} onClick={() => setPage(current + 1)}>下一页</button>
    </nav>}
    {children}
  </section>;
}
