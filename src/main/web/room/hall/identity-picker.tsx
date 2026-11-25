import { useState } from 'preact/hooks';
import { saveTabIdentity, type ArenaIdentity } from '../identity';
import { hallPath, hallUrl, loginUrl } from './routes';
import type { HallAccess, HallApi } from './api';

/** The participation certificates' marks (achievement-renderer tutorialIcons): a person for players, scales for judges. */
const playerMark = <svg viewBox="0 0 24 24"><circle cx="12" cy="7" r="3" /><path d="M5 21v-2a7 7 0 0 1 14 0v2" /></svg>;
const judgeMark = <svg viewBox="0 0 24 24"><path d="M12 3v17M7 21h10M4 7h16M4 7l-3 7h6L4 7Zm16 0-3 7h6l-3-7Z" /></svg>;

function tutorialLabel(role: ArenaIdentity['role'], account: HallAccess['account']) {
  const version = account?.versions[role];
  return `${role === 'judge' ? '裁判' : '选手'}教程${version ? ` V${version}` : ''}`;
}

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
  return <div class="picker-body" aria-label="切换身份">
    {account && <div class="picker-account">
      <div><span class="picker-caption">账户</span><strong>{account.name}</strong>
        <p class="picker-note" id="picker-qualification">{account.judge ? '裁判证有效。'
          : account.expired ? '裁判证已过期，请重新完成裁判教程认证。'
          : account.tutorial ? '尚未取得裁判证。完成裁判教程后即可登记裁判身份。'
          : `尚未取得裁判证。已确认选手成绩 ${account.played} / ${account.required} 局，满 ${account.required} 局可参加裁判教程。`}</p></div>
      <a href={loginUrl(reference, true)}>切换账户</a>
    </div>}
    {access.enabled && !account ? <div class="picker-login"><p>请先登录网站账户。</p>
      <a class="picker-primary" href={loginUrl(reference)}>登录或注册</a></div> :
      <form class="picker-form" onSubmit={e => {
        e.preventDefault();
        void save();
      }}>
        {!account && <label class="picker-field">{repair ? '补全战网 ID' : '战网 ID'}
          <input name="name" required maxLength={24} placeholder="名称#数字" autoComplete="nickname"
          value={name} onInput={e => setName(e.currentTarget.value)} /></label>}
        <fieldset disabled={busy || repair} class="picker-roles">
          <legend>身份</legend>
          <div class="picker-role"><label><input type="radio" name="role" checked={role === 'player'} onChange={() => select('player')} />
            <span class="picker-role-mark" aria-hidden="true">{playerMark}</span>
            <span><strong>选手</strong><small>入座、选角、发起技能</small></span></label>
            <a href={`${hallPath}?demo=player`}>{tutorialLabel('player', account)}</a></div>
          <div class="picker-role"><label><input type="radio" name="role" disabled={!judge} checked={role === 'judge'}
            onChange={() => select('judge')} aria-describedby={account && !judge ? 'picker-qualification' : undefined} />
            <span class="picker-role-mark" aria-hidden="true">{judgeMark}</span>
            <span><strong>裁判</strong><small>创建赛事、确认技能与结算</small></span></label>
            {(!access.enabled || account?.tutorial) && <a href={`${hallPath}?demo=judge`}>{tutorialLabel('judge', account)}</a>}</div>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <button class="picker-primary" type="submit" disabled={busy}>{busy ? '正在登记…' : repair ? '保存战网 ID' : '登记身份'}</button>
      </form>}
    <nav class="picker-links" aria-label="演示入口"><a class="picker-demo" href={`${hallPath}?demo=preview`}>查看对战演示页</a>
      {(!access.enabled || account?.demo) && <a class="picker-demo" href={`${hallPath}?demo`}>演示房间</a>}</nav>
  </div>;
}

export function Tutorials({ access, showHistory = false }: {
  access: HallAccess; showHistory?: boolean;
}) {
  const account = access.account;
  const demo = !access.enabled || account?.demo;
  const judge = !access.enabled || account?.tutorial;
  const playerLabel = tutorialLabel('player', account);
  const judgeLabel = tutorialLabel('judge', account);
  return <div class="demo-entry" aria-label="教程与演示">
    <a class="button outline" href={`${hallPath}?demo=preview`}>查看对战演示页</a>
    {showHistory && <a class="hall-history-link" href={hallUrl('', false, true)}>历史对局</a>}
    {demo && <a class="button outline" href={`${hallPath}?demo`}>体验演示房间</a>}
    {demo ? <p><a href={`${hallPath}?demo=player`}>{playerLabel}</a>
      {judge && <> · <a href={`${hallPath}?demo=judge`}>{judgeLabel}</a></>}<br />带模拟选手走一遍完整赛事。</p>
      : <><a class="button outline" href={`${hallPath}?demo=player`}>进入{playerLabel}</a>
        {judge && <a class="button outline" href={`${hallPath}?demo=judge`}>进入{judgeLabel}</a>}</>}
  </div>;
}
