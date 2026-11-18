import { useEffect, useState } from 'preact/hooks';
import type { PageDisplay } from '../types';
import '../styles/room-header.css';

type Stage = PageDisplay['stage'];
export const roomStageLabels: Record<Stage, string> = {
  lobby: '等候入座', draw: '抽签', ban: '依次选禁', pick: '选角', pregame: '赛前准备',
  playing: '对局中', postgame: '局后核对', settlement: '结算', finished: '已完赛',
};
const commonSteps: Stage[] = ['pregame', 'playing', 'postgame', 'settlement', 'finished'];
const firstGame: Stage[] = ['lobby', 'draw', ...commonSteps];
const laterGame: Stage[] = ['ban', 'pick', ...commonSteps];

function roomIdentity({ viewingAs, participants }: PageDisplay) {
  if (viewingAs.role === 'judge') return '裁判';
  if (viewingAs.role === 'observer') return '观战者';
  const person = participants.find(candidate => candidate.id === viewingAs.playerId);
  const seat = person?.seat == null ? '选手' : `${person.seat} 号选手`;
  return person?.name ? `${seat} · ${person.name}` : seat;
}

const isDark = () => document.documentElement.dataset.theme === 'dark';

function ThemeButton() {
  // The shared head script owns system preference, storage and cross-tab changes, even when this component mounts late.
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const sync = () => setDark(isDark());
    window.addEventListener('zoo:theme-change', sync);
    sync();
    return () => window.removeEventListener('zoo:theme-change', sync);
  }, []);
  const label = dark ? '切换为亮色模式' : '切换为暗色模式';
  function toggle() {
    const value = isDark() ? 'light' : 'dark';
    try {
      localStorage.setItem('zoo_theme', value);
    } catch {
      // A browser can deny persistence; the preference still works in this document.
    }
    // Native storage events notify *other* tabs only. Reuse the existing theme applicator in this one too.
    window.dispatchEvent(new StorageEvent('storage', { key: 'zoo_theme', newValue: value }));
  }
  return <button class="room-header-theme" type="button" onClick={toggle} aria-label={label} title={label}>
    <span aria-hidden="true">◐</span> {dark ? '亮色模式' : '暗色模式'}
  </button>;
}

export function RoomHeader({ display, connectionLabel }: { display: PageDisplay; connectionLabel: string }) {
  const identityQuery = new URLSearchParams({ identity: 'choose', r: display.roomId });
  const returnQuery = new URLSearchParams({ room: display.roomId });
  const loginQuery = new URLSearchParams({ returnTo: `/arena-next?${returnQuery}` });
  const observer = display.viewingAs.role === 'observer';
  const later = (display.gameNumber ?? 1) > 1 || display.stage === 'ban' || display.stage === 'pick';
  const steps = later ? laterGame : firstGame;
  return <header class="room-heading room-header">
    <nav class="room-header-links" aria-label="房间导航">
      <a class="room-header-hall" href="/arena">← 对战大厅</a>
      <a href={`/arena?${identityQuery}`}>选择参赛身份</a>
      <a href={observer ? `/auth?${loginQuery}` : '/profile'}>{observer ? '账户登录' : '个人主页'}</a>
      <ThemeButton />
    </nav>
    <div class="room-header-context">
      <div>
        <h1>{display.title || '赛事房间'}</h1>
        <p>{display.gameNumber == null ? '' : `第 ${display.gameNumber} 局 · `}{roomStageLabels[display.stage]}</p>
      </div>
      <div class="room-header-identity">
        <strong>本房身份：{roomIdentity(display)}</strong>
        <span role="status" aria-label="连接状态">{connectionLabel}</span>
      </div>
    </div>
    <ol class="room-header-steps" aria-label="赛事阶段">
      {steps.map(stage => <li key={stage} aria-current={stage === display.stage ? 'step' : undefined}>{roomStageLabels[stage]}</li>)}
    </ol>
  </header>;
}
