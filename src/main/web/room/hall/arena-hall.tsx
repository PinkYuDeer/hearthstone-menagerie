import { useEffect, useMemo, useState } from 'preact/hooks';
import type { ArenaIdentity } from '../identity';
import { hallApi, publishHallContext, type HallAccess } from './api';
import { CreateRoom } from './create-room';
import { Tutorials } from './identity-picker';
import { RoomDirectory } from './room-list';
import '../styles/hall.css';

function chooseIdentity() {
  window.dispatchEvent(new Event('zoo:choose-identity'));
}

export function ArenaHall(_props: { reference?: string }) {
  const [access, setAccess] = useState<HallAccess | null>(null);
  const [error, setError] = useState('');
  const [retry, tryAgain] = useState(0);
  const historical = new URLSearchParams(location.search).get('view') === 'history';
  const { api, controller } = useMemo(() => {
    const controller = new AbortController();
    return { controller, api: hallApi(controller.signal) };
  }, [retry]);
  useEffect(() => {
    let saved: ArenaIdentity | null = null;
    let current: HallAccess | null = null;
    const context = { api, access: api.access().then(result => {
      current = saved ? { ...result, session: saved } : result;
      return current;
    }) };
    const unpublish = publishHallContext(context);
    function update(event: Event) {
      saved = (event as CustomEvent<ArenaIdentity>).detail;
      if (current) {
        current = { ...current, session: saved };
        context.access = Promise.resolve(current);
        setAccess(current);
      }
    }
    window.addEventListener('zoo:identity-saved', update);
    setError('');
    setAccess(null);
    context.access.then(() => {
      if (controller.signal.aborted) return;
      const session = current?.session;
      setAccess(current);
      if (!session || session.requiresBattleTag) chooseIdentity();
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '暂时无法载入大厅');
    });
    return () => {
      window.removeEventListener('zoo:identity-saved', update);
      unpublish();
      controller.abort();
    };
  }, [api, controller]);
  useEffect(() => {
    const status = document.getElementById('connection-status');
    if (status) status.textContent = error || (!access ? '正在连接…' : historical ? '历史对局 · 已连接' : '赛事大厅 · 已连接');
  }, [access, historical, error]);
  const session = access?.session?.requiresBattleTag ? null : access?.session;
  const judge = session?.role === 'judge';
  const create = access && session && <CreateRoom api={api} session={session} creation={access.creation} />;
  return <div class="arena-hall hall-screen">
    <header class="page-heading"><div><p class="eyebrow muted">{historical ? 'THE ARCHIVE' : 'THE LOBBY'}</p>
      <h1>{historical ? '每一场，都有迹可循。' : '好局，从入座开始。'}</h1></div>
      {access && <button type="button" class="button outline" onClick={chooseIdentity}>
        {session ? `${session.name} · ${judge ? '裁判' : '选手'}` : '选择参赛身份'}</button>}</header>
    {error && <div role="alert">{error} <button type="button" onClick={() => tryAgain(n => n + 1)}>重试</button></div>}
    <div class={historical ? 'history-hall-screen' : 'hall-grid'}>
      <RoomDirectory api={api} historical={historical} judge={judge}>
        {access && <Tutorials access={access} showHistory={!historical} />}</RoomDirectory>
      {!historical && (judge ? create : <div><aside class="hall-guide">
        <p class="eyebrow">YOUR NEXT MOVE</p><h2>找到房间，<br />选择一个座位。</h2>
        <p class="hall-motto"><span>八人到齐先开席，动物身份凭手气；</span><span>选禁技能轮番上，最后积分见高低。</span></p>
        <a class="button outline" href="/manual.html">翻看规则图鉴</a></aside>
        {create && access?.creation === 'automatic' && <details class="automatic-create">
          <summary>创建自动裁判赛事</summary>{create}</details>}</div>)}
    </div>
  </div>;
}
