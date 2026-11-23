import { useEffect, useState } from 'preact/hooks';
import { hallApi, type HallAccess, type HallApi } from './api';
import { CreateRoom } from './create-room';
import { IdentityPicker, Tutorials } from './identity-picker';
import { RoomDirectory } from './room-list';
import '../styles/hall.css';

interface Loaded {
  api: HallApi;
  access: HallAccess;
}

/** A hall surface, not a room viewer. An identity choice never opens the referenced room until the server confirms the role. */
export function ArenaHall({ reference = '' }: { reference?: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [retry, tryAgain] = useState(0);
  const query = new URLSearchParams(location.search);
  const historical = query.get('view') === 'history';
  const choosing = !!reference || query.get('identity') === 'choose';
  useEffect(() => {
    const controller = new AbortController();
    const api = hallApi(controller.signal);
    setError('');
    setLoaded(null);
    api.access().then(access => {
      if (!controller.signal.aborted) setLoaded({ access, api });
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '暂时无法载入大厅');
    });
    return () => controller.abort();
  }, [retry]);
  const session = loaded?.access.session;
  const access = loaded?.access;
  const loginRequired = !!access?.enabled && !access.account;
  const pick = choosing || !session || session.requiresBattleTag;
  const mayCreate = session && !session.requiresBattleTag && (session.role === 'judge' || access?.creation === 'automatic');
  useEffect(() => {
    const status = document.getElementById('connection-status');
    if (status) status.textContent = error || (!loaded ? '正在连接…' : historical ? '历史对局 · 已连接' : '赛事大厅 · 已连接');
  }, [loaded, historical, error]);
  if (!loaded) return error ? <div role="alert">{error} <button type="button" onClick={() => tryAgain(n => n + 1)}>重试</button></div>
    : <p role="status">正在核实账户和赛事身份…</p>;
  if (pick || loginRequired || !session) return <div class="arena-hall">
    <IdentityPicker access={loaded.access} api={loaded.api} reference={reference} /></div>;
  const create = <CreateRoom api={loaded.api} session={session} creation={loaded.access.creation} />;
  return <div class="arena-hall hall-screen">
    <header class="page-heading"><div><p class="eyebrow muted">{historical ? 'THE ARCHIVE' : 'THE LOBBY'}</p>
      <h1>{historical ? '每一场，都有迹可循。' : '好局，从入座开始。'}</h1></div>
      <p class="heading-description">{session.name} · {session.role === 'judge' ? '裁判' : '选手'}</p></header>
    <div class={historical ? 'history-hall-screen' : 'hall-grid'}>
      <RoomDirectory api={loaded.api} historical={historical} judge={session.role === 'judge'}>
        <Tutorials access={loaded.access} showHistory={!historical} /></RoomDirectory>
      {!historical && (session.role === 'judge' ? create : <div><aside class="hall-guide">
        <p class="eyebrow">YOUR NEXT MOVE</p><h2>找到房间，<br />选择一个座位。</h2>
        <p>八人到齐先开席，动物身份凭手气；选禁技能轮番上，最后积分见高低。</p>
        <a class="button outline" href="/manual.html">翻看规则图鉴</a></aside>
        {mayCreate && <details class="automatic-create"><summary>创建自动裁判赛事</summary>{create}</details>}</div>)}
    </div>
  </div>;
}
