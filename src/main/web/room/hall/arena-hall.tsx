import { useEffect, useState } from 'preact/hooks';
import { ThemeButton } from '../components/room-header';
import { hallApi, type HallAccess, type HallApi } from './api';
import { CreateRoom } from './create-room';
import { IdentityPicker, Tutorials } from './identity-picker';
import { RoomDirectory } from './room-list';
import { hallUrl } from './routes';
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
  return <div class="arena-hall">
    <header class="hall-panel hall-mast">
      <a href="/">动物园里有什么？</a><ThemeButton />
      <h1>对战大厅</h1>
      <nav aria-label="大厅导航">
        <a href={hallUrl()} aria-current={!choosing && !historical ? 'page' : undefined}>当前房间</a>
        <a href={hallUrl('', false, true)} aria-current={!choosing && historical ? 'page' : undefined}>历史对局</a>
        <a href={hallUrl(reference, true)} aria-current={choosing ? 'page' : undefined}>选择参赛身份</a>
        {access?.account && <a href="/profile">个人主页</a>}
      </nav>
      {session && <p>当前赛事身份：<strong>{session.name}</strong> · {session.role === 'judge' ? '裁判' : '选手'}</p>}
    </header>
    {!loaded && !error && <p role="status">正在核实账户和赛事身份…</p>}
    {error && <div role="alert">{error} <button type="button" onClick={() => tryAgain(n => n + 1)}>重试</button></div>}
    {loaded && <>
      {pick && <IdentityPicker access={loaded.access} api={loaded.api} reference={reference} />}
      {!choosing && !loginRequired && <div class="hall-layout">
        <RoomDirectory api={loaded.api} historical={historical} />
        {!historical && mayCreate && session && <CreateRoom api={loaded.api} session={session} creation={loaded.access.creation} />}
      </div>}
      {!loginRequired && <Tutorials access={loaded.access} />}
    </>}
  </div>;
}
