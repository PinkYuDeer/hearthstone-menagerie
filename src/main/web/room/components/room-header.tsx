import { useEffect } from 'preact/hooks';
import { hallUrl, loginUrl } from '../hall/routes';
import type { PageDisplay } from '../types';
import { SeatInvitation } from './seat-invitation';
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

interface HeaderProps { display: PageDisplay; reference: string; connectionLabel: string; isolated?: boolean }

export function RoomHeader({ display, reference, connectionLabel, isolated }: HeaderProps) {
  useEffect(() => {
    const status = document.getElementById('connection-status');
    if (status) status.textContent = isolated ? '演示房间 · 模拟选手' : connectionLabel;
  }, [connectionLabel, isolated]);
  const observer = display.viewingAs.role === 'observer';
  const later = (display.gameNumber ?? 1) > 1 || display.stage === 'ban' || display.stage === 'pick';
  const steps = later ? laterGame : firstGame;
  const active = steps.indexOf(display.stage);
  const shortCode = display.lobby?.joinCode ?? (/^[A-Z0-9]{6}$/i.test(reference) ? reference.toUpperCase() : null);
  const officials = display.referees.filter(person => person.name && person.name !== display.symbiosis?.name);
  return <header class="room-heading room-header">
    <div class="room-header-context">
      <div>
        <p class="room-header-kicker">ROOM {shortCode ?? display.roomId.slice(0, 8).toUpperCase()}
          {display.gameNumber != null && <span>第 {display.gameNumber} 局
            {display.plannedGames != null && ` / ${display.plannedGames} 局`}</span>}
        </p>
        <h1>{display.title || '赛事房间'}</h1>
        <p class="room-header-identity">{display.symbiosis && <>上帝 {display.symbiosis.name} · </>}
          {officials.length > 0 && <>裁判 {officials.map(person => person.name).join('、')} · </>}
          {roomIdentity(display)}视角</p>
      </div>
      <div class="room-header-sharing">
        {isolated ? <p>临时演示 · 不计入真实赛事</p> : <>
          <nav class="room-header-links" aria-label="房间身份">
            <a href={hallUrl(shortCode || display.roomId, true)}>选择参赛身份</a>
            {observer && <a href={loginUrl(shortCode || display.roomId)}>账户登录</a>}
          </nav>
          <SeatInvitation roomId={display.roomId} joinCode={shortCode} compact />
        </>}
      </div>
    </div>
    <ol class="room-header-steps" style={{ '--room-step-count': steps.length }} aria-label="赛事阶段">
      {steps.map((stage, index) => <li key={stage} aria-current={index === active ? 'step' : undefined}
        class={index < active ? 'done' : undefined}><span>{String(index + 1).padStart(2, '0')}</span>{roomStageLabels[stage]}</li>)}
    </ol>
  </header>;
}
