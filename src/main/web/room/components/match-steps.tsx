import '../styles/match-steps.css';

const steps = { pregame: '赛前技能', playing: '游戏进行', postgame: '局后技能', settlement: '积分结算' };

export function MatchSteps({ current }: { current: keyof typeof steps }) {
  const active = Object.keys(steps).indexOf(current);
  return <ol class="match-substeps" aria-label="本局比赛流程">{Object.entries(steps).map(([id, title], i) =>
    <li key={id} class={i === active ? 'current' : i < active ? 'done' : undefined} aria-current={i === active ? 'step' : undefined}>
      <span>0{i + 1}</span>{title}</li>)}</ol>;
}
