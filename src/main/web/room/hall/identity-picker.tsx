import { useState } from 'preact/hooks';
import { saveTabIdentity, type ArenaIdentity } from '../identity';
import { hallPath, hallUrl, loginUrl } from './routes';
import type { HallAccess, HallApi } from './api';

export function IdentityPicker({ access, api, reference, onSaved }: {
  access: HallAccess; api: HallApi; reference: string; onSaved: (identity: ArenaIdentity) => void;
}) {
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
      onSaved(identity);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '身份登记未成功');
    } finally {
      setBusy(false);
    }
  }
  return <div class="picker-body" aria-label="选择参赛身份">
    {account && <div class="picker-account">
      <div><span class="picker-caption">当前账户</span><strong>{account.name}</strong></div>
      <a href={loginUrl(reference, true)}>切换账户</a>
    </div>}
    {access.enabled && !account ? <div class="picker-login"><p>请先登录网站账户，再选择参赛身份。</p>
      <a class="picker-primary" href={loginUrl(reference)}>登录或注册</a></div> :
      <form class="picker-form" onSubmit={e => {
        e.preventDefault();
        void save();
      }}>
        {!account && <label class="picker-field">{repair ? '补全战网 ID' : '战网 ID'}
          <input name="name" required maxLength={24} placeholder="名称#数字" autoComplete="nickname"
          value={name} onInput={e => setName(e.currentTarget.value)} /></label>}
        <fieldset disabled={busy || repair} class="picker-roles">
          <legend>本次身份</legend>
          <label class="picker-role"><input type="radio" name="role" checked={role === 'player'} onChange={() => select('player')} />
            <span><strong>选手</strong><small>入座、选角、发起技能</small></span></label>
          <label class="picker-role"><input type="radio" name="role" disabled={!judge} checked={role === 'judge'}
            onChange={() => select('judge')} aria-describedby={account && !judge ? 'picker-qualification' : undefined} />
            <span><strong>裁判</strong><small>创建赛事、确认技能与结算</small></span></label>
        </fieldset>
        {account && <p class="picker-note" id="picker-qualification">{account.judge ? '裁判证有效。'
          : account.expired ? '裁判证已过期，请重新完成裁判教程认证。'
          : account.tutorial ? '完成裁判教程后即可登记裁判身份。'
          : `已确认选手成绩 ${account.played} / ${account.required} 局。满 ${account.required} 局可参加裁判教程。`}</p>}
        {error && <p role="alert">{error}</p>}
        <button class="picker-primary" type="submit" disabled={busy}>{busy ? '正在登记…' : repair ? '保存战网 ID' : '登记身份'}</button>
      </form>}
    {(!access.enabled || account) && <Tutorials access={access} identity />}
    {reference && <a href={hallUrl(reference)}>返回房间</a>}
  </div>;
}

export function Tutorials({ access, identity = false, showHistory = false }: {
  access: HallAccess; identity?: boolean; showHistory?: boolean;
}) {
  const account = access.account;
  const version = (n?: number) => n ? ` V${n}` : '';
  const demo = !access.enabled || account?.demo;
  const judge = !access.enabled || account?.tutorial;
  const playerLabel = `选手教程${version(account?.versions.player)}`;
  const judgeLabel = `裁判教程${version(account?.versions.judge)}`;
  if (identity) return <div class="picker-links" aria-label="教程与演示">
    <a href={`${hallPath}?demo=player`}>{playerLabel}</a>
    {judge && <a href={`${hallPath}?demo=judge`}>{judgeLabel}</a>}
    {demo && <a href={`${hallPath}?demo`}>演示房间</a>}
  </div>;
  return <div class="demo-entry" aria-label="教程与演示">
    {showHistory && <a class="hall-history-link" href={hallUrl('', false, true)}>历史对局</a>}
    {demo && <a class="button outline" href={`${hallPath}?demo`}>体验演示房间</a>}
    {demo ? <p><a href={`${hallPath}?demo=player`}>{playerLabel}</a>
      {judge && <> · <a href={`${hallPath}?demo=judge`}>{judgeLabel}</a></>}<br />带模拟选手走一遍完整赛事。</p>
      : <><a class="button outline" href={`${hallPath}?demo=player`}>进入{playerLabel}</a>
        {judge && <a class="button outline" href={`${hallPath}?demo=judge`}>进入{judgeLabel}</a>}</>}
  </div>;
}
