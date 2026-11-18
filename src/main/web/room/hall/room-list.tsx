import { useEffect, useRef, useState } from 'preact/hooks';
import { roomStageLabels } from '../components/room-header';
import type { HallApi, Summary } from './api';
import { hallPath, hallUrl } from './routes';

const pageSize = 40;
function stageName(phase: string) {
  return Object.entries(roomStageLabels).find(([id]) => id === phase)?.[1] ?? '赛事进行中';
}

export function RoomDirectory({ api, historical }: { api: HallApi; historical: boolean }) {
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
  return <section class="hall-panel" aria-label={historical ? '历史对局' : '当前房间'}>
    <div class="hall-section-line"><h2>{historical ? '历史对局' : '当前房间'}</h2>
      <button type="button" disabled={busy} onClick={() => { void refresh(); }}>刷新列表</button>
    </div>
    {!historical && <form action={hallPath} method="get" class="hall-join">
      <label>房间短码<input name="room" required maxLength={6} pattern="[A-Za-z0-9]{6}" autoComplete="off" spellcheck={false}
        placeholder="6 位房间号" /></label><button type="submit">进入房间</button>
    </form>}
    {busy && <p role="status">正在读取房间…</p>}
    {problem && <p role="alert">{problem}</p>}
    {!busy && !problem && items.length === 0 && <p>{historical ? '暂无已完赛赛事。' : '当前没有开放房间。'}</p>}
    <ul class="hall-rooms">{items.map(r => <li key={r.id}>
      <a href={hallUrl(r.joinCode || r.id)}><strong>{r.title}</strong>{r.joinCode && <small>房间号 {r.joinCode}</small>}</a>
      <span>{stageName(r.phase)}{r.roundNumber != null && ` · 第 ${r.roundNumber} 局`}{r.plannedRounds && ` / 共 ${r.plannedRounds} 局`}</span>
      {historical ? <small>{r.winners?.length ? `${r.winners.length > 1 ? '并列获胜' : '最终获胜'}：`
        + r.winners.map(w => `${w.name}（${w.score} 分）`).join('、') : '获胜者待同步'}</small> : <small>{r.occupied ?? 0} / 8 人入座</small>}
    </li>)}</ul>
    {visible.length > 0 && <nav class="hall-pagination" aria-label="房间列表分页">
      <button type="button" disabled={current === 1} onClick={() => setPage(current - 1)}>上一页</button>
      <span role="status">第 {current} / {pages} 页，共 {visible.length} 场</span>
      <button type="button" disabled={current === pages} onClick={() => setPage(current + 1)}>下一页</button>
    </nav>}
  </section>;
}
