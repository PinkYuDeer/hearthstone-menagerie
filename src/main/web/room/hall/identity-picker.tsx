import { useState } from 'preact/hooks';
import { saveTabIdentity, type ArenaIdentity } from '../identity';
import { hallPath, hallUrl, loginUrl } from './routes';
import type { HallAccess, HallApi } from './api';

export function IdentityPicker({ access, api, reference }: { access: HallAccess; api: HallApi; reference: string }) {
  const { account, session } = access;
  const [role, select] = useState<ArenaIdentity['role']>(session?.role ?? 'player');
  const [name, setName] = useState(session?.requiresBattleTag ? '' : session?.name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const repair = session?.requiresBattleTag === true;
  const judge = !access.enabled || account?.judge === true;
  async function save() {
    if (busy || (access.enabled && !account)) return;
    setError('');
    setBusy(true);
    try {
      const identity = repair && session ? await api.repair(account?.name ?? name.trim(), session.token)
        : await api.select(role, account ? undefined : name.trim());
      saveTabIdentity(identity);
      location.assign(hallUrl(reference));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '身份登记未成功');
    } finally {
      setBusy(false);
    }
  }
  return <section class="entry-screen" aria-label="选择参赛身份">
    <div class="entry-copy"><p class="eyebrow">ZOO BATTLEGROUNDS / LIVE ARENA</p>
      <h1>每一局，<br />都是新的<span>身份。</span></h1><p class="entry-description">八人同场，自由博弈。<br />从选角到结算，在这里一起完成。</p>
      <img class="entry-art" src="/assets/illustrations/zoo-illustration.webp" alt="动物园竞技台上的动物群像" width="1536" height="1024" />
    </div><div class="entry-card"><p class="eyebrow">WELCOME TO THE ZOO</p>
    <h2>{repair ? '补全战网 ID。' : account ? '登记本次身份。' : '先认识一下。'}</h2>
    <p class="form-intro">{account ? '选择选手或裁判，返回当前赛事。' : '战网 ID 与身份都会记住，下次直接进入。'}</p>
    {account && <><p class="field-label">当前账户</p><p class="identity-account-name"><strong>{account.name}</strong></p>
      <p class="field-help">这里只切换参赛身份。<a href={loginUrl(reference, true)}>切换账户</a></p></>}
    {access.enabled && !account ? <p>请先验证网站账户，再选择选手或裁判。<a href={loginUrl(reference)}>登录或注册</a></p> :
      <form onSubmit={e => {
        e.preventDefault();
        void save();
      }}>
        {!account && <label>战网 ID<input name="name" required maxLength={24} placeholder="名称#数字" autoComplete="nickname"
          value={name} onInput={e => setName(e.currentTarget.value)} /></label>}
        <fieldset disabled={busy || repair} class="identity-options">
          <legend>本次以什么身份进入？</legend>
          <label class="identity-option"><input type="radio" name="role" checked={role === 'player'} onChange={() => select('player')} />
            <span><strong>选手</strong><small>入座、选角、发起技能</small></span><i aria-hidden="true" /></label>
          <label class="identity-option"><input type="radio" name="role" disabled={!judge}
            checked={role === 'judge'} onChange={() => select('judge')} />
            <span><strong>裁判</strong><small>创建赛事、确认执行与结算</small></span><i aria-hidden="true" /></label>
        </fieldset>
        {account && <p>{account.judge ? '裁判证有效。' : account.expired ? '裁判证已过期，请重新完成裁判教程认证。'
          : account.tutorial ? '已满足参训条件，完成裁判教程后即可登记裁判身份。'
          : `完成裁判教程前须先积累 ${account.required} 局已确认的选手成绩（目前 ${account.played} 局）。`}</p>}
        {error && <p role="alert">{error}</p>}
        <button class="button gold full" type="submit" disabled={busy}>{busy ? '正在登记…' : repair ? '保存战网 ID' : '登记身份'}</button>
      </form>}
    {(!access.enabled || account) && <Tutorials access={access} identity />}
    {reference && <a href={hallUrl(reference)}>返回房间</a>}
  </div></section>;
}

export function Tutorials({ access, identity = false, showHistory = false }: {
  access: HallAccess; identity?: boolean; showHistory?: boolean;
}) {
  const account = access.account;
  const version = (n?: number) => n ? ` V${n}` : '';
  const demo = !access.enabled || account?.demo;
  const judge = !access.enabled || account?.tutorial;
  const style = `button outline${identity ? ' full' : ''}`;
  const playerLabel = `选手教程${version(account?.versions.player)}`;
  const judgeLabel = `裁判教程${version(account?.versions.judge)}`;
  return <div class="demo-entry" aria-label="教程与演示">
    {showHistory && <a class="hall-history-link" href={hallUrl('', false, true)}>历史对局</a>}
    {demo && <a class={style} href={`${hallPath}?demo`}>体验演示房间</a>}
    {demo ? <p><a href={`${hallPath}?demo=player`}>{playerLabel}</a>
      {judge && <> · <a href={`${hallPath}?demo=judge`}>{judgeLabel}</a></>}<br />带模拟选手走一遍完整赛事。</p>
      : <><a class={style} href={`${hallPath}?demo=player`}>进入{playerLabel}</a>
        {judge && <a class="button outline" href={`${hallPath}?demo=judge`}>进入{judgeLabel}</a>}</>}
  </div>;
}
