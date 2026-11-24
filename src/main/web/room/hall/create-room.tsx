import { useState } from 'preact/hooks';
import { navigateArena } from '../shell/arena-navigation';
import type { ArenaIdentity } from '../identity';
import type { HallAccess, HallApi } from './api';
import { hallUrl } from './routes';

const base = [9, 7, 6, 5, 4, 3, 2, 1];
function defaultTitle() {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric',
    hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date());
  const read = (part: Intl.DateTimeFormatPartTypes) => Number(parts.find(entry => entry.type === part)?.value);
  const hour = read('hour');
  const period = hour < 6 ? '凌晨' : hour < 9 ? '早间' : hour < 12 ? '上午' : hour < 14 ? '午间' : hour < 18 ? '下午' : hour < 22 ? '晚间' : '深夜';
  return `动物园大乱斗 ${read('month')}月${read('day')}日 ${period}场`;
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
      navigateArena(hallUrl(room));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '建房请求失败');
    } finally {
      setBusy(false);
    }
  }
  return <section class="panel create-panel" aria-label="创建赛事"><div class="panel-heading"><h2>创建本次赛事</h2>
    <span class="tag gold-tag">{session.role === 'judge' ? '裁判席' : '自动裁判'}</span></div>
    {creation !== 'judge' && <p class="field-help">{creation === 'companion-test' ? '八位真人选手均需连接伴侣。' : '自动裁判房间，八名选手入座后开始。'}</p>}
    <form onSubmit={e => {
      e.preventDefault();
      void submit();
    }}>
      <fieldset disabled={busy}>
        <label class="field-label" for="hall-title">赛事名字</label>
        <input id="hall-title" name="title" required maxLength={80} value={title}
          onInput={e => setTitle(e.currentTarget.value)} />
        <label class="field-label" for="hall-rounds">计划打几局？</label>
        <div class="round-presets">{[2, 3, 5].map(n => <button
          class={String(n) === rounds ? 'preset active' : 'preset'} type="button" key={n}
          aria-pressed={String(n) === rounds}
          onClick={() => setRounds(String(n))}>BO{n}</button>)}
        <label>自定<input id="hall-rounds" aria-label="计划局数" type="number" min={1} max={99} step={1} required value={rounds} name="rounds"
          onInput={e => setRounds(e.currentTarget.value)} /></label></div>
        <details class="score-config-disclosure"><summary><span>第 1–8 名基础积分</span><small>{scores.join(' / ')}</small></summary>
        <div class="score-config">
          {scores.map((v, i) => <label key={i}>第 {i + 1} 名<input type="number" required min={-100} max={100} step="any" value={v}
            name={`score${i + 1}`} onInput={e => setScores(scores.map((prev, j) => j === i ? e.currentTarget.value : prev))} /></label>)}
        </div></details>
        <button class="button gold full" type="submit">{busy ? '正在创建…' : '创建八人房间'}</button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  </section>;
}
