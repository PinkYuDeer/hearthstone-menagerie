import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { ArenaIdentity } from '../identity';
import { hallApi, type HallAccess } from './api';
import { judgeMark, playerMark, tutorialLabel, versionChange } from './identity-picker';
import { hallPath, loginUrl } from './routes';
import '../styles/tutorial-chooser.css';

type Role = ArenaIdentity['role'];
const tutorials: Record<Role, { kicker: string; description: string; mark: JSX.Element }> = {
  player: { kicker: 'PLAYER', description: '选择动物、发动技能，亲手体验一场比赛的选手流程。', mark: playerMark },
  judge: { kicker: 'REFEREE', description: '确认技能、推进赛程，体验从开局到积分结算的裁判流程。', mark: judgeMark },
};
const arrow = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" /></svg>;

function TutorialCard({ role, access }: { role: Role; access: HallAccess }) {
  const { account } = access;
  const { kicker, description, mark } = tutorials[role];
  const open = role === 'player' || !access.enabled || account?.tutorial === true;
  const change = versionChange(role, account);
  const body = <>
    <span class="demo-mode-topline"><span>{kicker}</span><span class="demo-mode-icon" aria-hidden="true">{mark}</span></span>
    <strong>{tutorialLabel(role, account)}</strong>
    <p>{description}</p>
    {change && <small class="demo-mode-version">{change}，新版教程有调整。</small>}
    <span class="demo-mode-enter">{open ? <>开始体验 {arrow}</>
      : `完成 ${account?.required ?? 3} 局选手对局后开放（${account?.played ?? 0} / ${account?.required ?? 3}）`}</span>
  </>;
  return open ? <a class="demo-mode-card" data-mode={role} href={`${hallPath}?demo=${role}`}>{body}</a>
    : <div class="demo-mode-card" data-mode={role} aria-disabled="true">{body}</div>;
}

/** The tutorial chooser, as on the main site: the player and referee tutorials, the automatic demo, and the extras. */
export function TutorialChooser() {
  const [access, setAccess] = useState<HallAccess | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    hallApi(controller.signal).access('identity').then(setAccess, cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '暂时无法读取教程');
    });
    return () => controller.abort();
  }, []);
  const demo = access && (!access.enabled || access.account?.demo === true);
  return <section class="tutorial-chooser demo-start" aria-labelledby="tutorial-chooser-title">
    <p class="eyebrow muted">WELCOME / 演示房间</p>
    <h1 id="tutorial-chooser-title">想从哪个视角开始？</h1>
    <p class="demo-start-description">选一种玩法，轻松认识这场比赛。</p>
    {error ? <p role="alert">{error}</p> : !access ? <p aria-live="polite">正在读取教程…</p>
      : access.enabled && !access.account ? <p class="demo-start-login">请先登录网站账户。
        <a class="button outline" href={loginUrl('')}>登录或注册</a></p> : <>
        <div class="demo-mode-grid">
          <TutorialCard role="player" access={access} />
          <TutorialCard role="judge" access={access} />
        </div>
        {demo && <a class="demo-mode-auto" href={`${hallPath}?demo=auto`}>
          <span class="demo-mode-symbol" aria-hidden="true">▷</span>
          <span class="demo-auto-copy"><strong>自动演示</strong>
            <span>以辅助裁判视角观察完整比赛，每局动物随机产生，随时暂停查看。</span></span>
          <span class="demo-mode-enter">观看演示 <span aria-hidden="true">↗</span></span></a>}
      </>}
    <div class="demo-mode-extra"><span>额外</span>
      {demo && <a href={`${hallPath}?demo=test`} title="随时切换裁判或选手视角，按步骤或页面前后查看，并手动调整随机动物。">
        测试视角 <span aria-hidden="true">↗</span></a>}
      <a href={`${hallPath}?demo=preview`}>对战演示页 <span aria-hidden="true">↗</span></a>
      <a href={hallPath}>返回大厅</a>
    </div>
  </section>;
}
