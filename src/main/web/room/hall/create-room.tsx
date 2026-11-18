import { useState } from 'preact/hooks';
import type { ArenaIdentity } from '../identity';
import type { HallAccess, HallApi } from './api';
import { hallUrl } from './routes';

const base = [9, 7, 6, 5, 4, 3, 2, 1];
function defaultTitle() {
  const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric' }).format(new Date());
  return `动物园大乱斗 · ${date}`;
}

export function CreateRoom({ session, creation, api }: { session: ArenaIdentity; creation: HallAccess['creation']; api: HallApi }) {
  const [title, setTitle] = useState(defaultTitle);
  const [rounds, setRounds] = useState('3');
  const [scores, setScores] = useState(base.map(String));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit() {
    if (busy) return;
    setError('');
    const n = Number(rounds);
    if (!title.trim() || !Number.isSafeInteger(n) || n < 1 || n > 99) {
      setError('请输入赛事名和 1 至 99 的计划局数。');
      return;
    }
    const values = scores.map(Number);
    if (scores.some(v => !v.trim()) || values.some(v => !Number.isFinite(v) || v < -100 || v > 100)) {
      setError('第 1 至 8 名各需一个 −100 至 100 的基础分。');
      return;
    }
    setBusy(true);
    try {
      const room = await api.create(session.token, title.trim(), n, values, creation === 'companion-test');
      location.assign(hallUrl(room));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '建房请求失败');
    } finally {
      setBusy(false);
    }
  }
  return <section class="hall-panel" aria-label="创建赛事"><h2>创建赛事</h2>
    <p>{creation === 'companion-test' ? '八位真人选手均需连接伴侣。' : creation === 'automatic' ? '自动裁判房间，八名选手入座后开始。'
      : '创建后即可邀请八位选手入座。'}</p>
    <form onSubmit={e => {
      e.preventDefault();
      void submit();
    }}>
      <fieldset disabled={busy}>
        <legend>赛事设置</legend>
        <label>赛事名称<input name="title" required maxLength={80} value={title} onInput={e => setTitle(e.currentTarget.value)} /></label>
        <div class="hall-presets">{[2, 3, 5].map(n => <button type="button" key={n} aria-pressed={String(n) === rounds}
          onClick={() => setRounds(String(n))}>BO{n}</button>)}</div>
        <label>计划局数<input type="number" min={1} max={99} step={1} required value={rounds} name="rounds"
          onInput={e => setRounds(e.currentTarget.value)} /></label>
        <details><summary>第 1–8 名基础积分：{scores.join(' / ')}</summary><div class="hall-scores">
          {scores.map((v, i) => <label key={i}>第 {i + 1} 名<input type="number" required min={-100} max={100} step="any" value={v}
            name={`score${i + 1}`} onInput={e => setScores(scores.map((prev, j) => j === i ? e.currentTarget.value : prev))} /></label>)}
        </div></details>
        <button type="submit">{busy ? '正在创建…' : '创建并进入房间'}</button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  </section>;
}
