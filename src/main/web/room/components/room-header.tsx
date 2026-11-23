import { useEffect } from 'preact/hooks';
import { hallUrl, loginUrl } from '../hall/routes';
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

interface HeaderProps { display: PageDisplay; connectionLabel: string; isolated?: boolean }

export function RoomHeader({ display, connectionLabel, isolated }: HeaderProps) {
  useEffect(() => {
    const status = document.getElementById('connection-status');
    if (status) status.textContent = isolated ? '演示房间 · 模拟选手' : connectionLabel;
  }, [connectionLabel, isolated]);
  const observer = display.viewingAs.role === 'observer';
  const later = (display.gameNumber ?? 1) > 1 || display.stage === 'ban' || display.stage === 'pick';
  const steps = later ? laterGame : firstGame;
  return <header class="room-heading room-header">
    <nav class="room-header-links" aria-label="房间导航">
      <a class="room-header-hall" href={hallUrl()}>← 对战大厅</a>
      {!isolated && <><a href={hallUrl(display.roomId, true)}>选择参赛身份</a>
        <a href={observer ? loginUrl(display.roomId) : '/profile'}>{observer ? '账户登录' : '个人主页'}</a></>}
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
