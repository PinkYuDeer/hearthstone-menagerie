import { render, type ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { versionLabel } from '../data/versions';
import { createStatsMotion, type StatFormat } from './stats-motion';

/** One rule version's statistics as sent by /api/animals/<id>/stats. */
export interface StatRow {
  version?: string;
  rounds?: number;
  selections?: number;
  selectedRounds?: number;
  bans?: number;
  wins?: number;
  topFour?: number;
  selectionRate?: number;
  banRate?: number;
  topFourRate?: number;
  winRate?: number;
  averagePlacement?: number;
  averageFinalScore?: number;
  averageScore?: number;
  averageSelfDelta?: number;
  averageSelfPositive?: number;
  averageSelfNegative?: number;
  averageOpponentDelta?: number;
  averageOpponentPositive?: number;
  averageOpponentNegative?: number;
  averageOpponentCount?: number;
  placementSamples?: number;
  scoreSamples?: number;
  opponentSamples?: number;
  totalScoreSamples?: number;
  unknownScoreSamples?: number;
  placementDistribution?: number[];
}

const count = (value: unknown) => Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : 0;
const numeric = (value: unknown): value is number => value !== null && value !== undefined && Number.isFinite(Number(value));
const number = (value: number) => value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });

function Stat({ value, format = 'number' }: { value: number; format?: StatFormat }) {
  const text = format === 'positive' ? `+${number(Math.abs(value))}` : format === 'negative' ? `−${number(Math.abs(value))}`
    : format === 'signed' ? `${value > 0 ? '+' : value < 0 ? '−' : ''}${number(Math.abs(value))}` : number(value);
  return <span data-stat-value={Number(value)} data-stat-format={format}>{text}</span>;
}
const Count = ({ value }: { value: unknown }) => <Stat value={count(value)} format="integer" />;
const Signed = ({ value }: { value: unknown }) => numeric(value) ? <Stat value={Number(value)} format="signed" /> : <>—</>;
const Percent = ({ value }: { value: unknown }) => numeric(value)
  ? <><Stat value={Number(value)} /><span class="detail-unit">%</span></> : <>—</>;
const Average = ({ value, samples }: { value: unknown; samples: unknown }) => count(samples) && numeric(value)
  ? <Stat value={Number(value)} /> : <>—</>;
const width = (value: unknown) => numeric(value) ? Math.max(0, Math.min(100, Number(value))) : 0;
const tone = (value: unknown) => numeric(value) && Number(value) > 0 ? ' is-positive'
  : numeric(value) && Number(value) < 0 ? ' is-negative' : '';

function Metric({ label, children, caption }: { label: string; children: ComponentChildren; caption: ComponentChildren }) {
  return <div class="detail-stat"><dt>{label}</dt><dd>{children}</dd><dd class="detail-stat-caption">{caption}</dd></div>;
}

interface BreakdownProps {
  positive: unknown;
  negative: unknown;
  samples: unknown;
  reach?: ComponentChildren;
}

function Breakdown({ positive, negative, samples, reach }: BreakdownProps) {
  return <dl class="detail-impact-breakdown">
    <div><dt>平均加分</dt>
      <dd>{count(samples) && numeric(positive) ? <Stat value={Math.abs(Number(positive))} format="positive" /> : '—'}</dd></div>
    <div><dt>平均扣分</dt>
      <dd>{count(samples) && numeric(negative) ? <Stat value={-Math.abs(Number(negative))} format="negative" /> : '—'}</dd></div>
    {reach && <div><dt>场均影响</dt><dd>{reach} <span class="detail-unit">人</span></dd></div>}
  </dl>;
}

function Heat({ label, rate, occurrences, caption }: { label: string; rate: unknown; occurrences: unknown; caption: string }) {
  return <div class="detail-heat-row">
    <dt>{label}</dt>
    <dd class="detail-heat-value"><Percent value={rate} /></dd>
    <dd class="detail-heat-count"><strong><Count value={occurrences} /></strong> {caption}</dd>
    <dd class="detail-heat-track" aria-hidden="true"><span data-stat-width={width(rate)} style={{ width: `${width(rate)}%` }} /></dd>
  </div>;
}

export function Stats({ row }: { row: StatRow }) {
  const placementSamples = count(row.placementSamples);
  const scoreSamples = count(row.scoreSamples);
  const opponentSamples = count(row.opponentSamples);
  const distribution = Array.from({ length: 8 }, (_, index) => count(row.placementDistribution?.[index]));
  const maximum = Math.max(1, ...distribution);
  const delta = (value: unknown, samples: number) => samples ? <Signed value={value} /> : '—';
  const selfDelta = Object.hasOwn(row, 'averageSelfDelta') ? row.averageSelfDelta : row.averageScore;
  return <>
    <p class="detail-stat-sampleline">{count(row.rounds)
      ? <>本版 <strong><Count value={row.rounds} /></strong> 局已确认对局<span aria-hidden="true"> / </span>
        <strong><Count value={row.selections} /></strong> 次出场</>
      : '本版尚无已确认对局，结算后将更新表现。'}</p>
    <dl class="detail-stats">
      <Metric label="平均名次" caption={placementSamples ? <><Count value={placementSamples} /> 场有效名次</> : '等待名次记录'}>
        <Average value={row.averagePlacement} samples={placementSamples} /></Metric>
      <Metric label="前四率" caption={<><Count value={row.topFour} /> 次进入前四</>}>
        {placementSamples ? <Percent value={row.topFourRate} /> : '—'}</Metric>
      <Metric label="夺冠率" caption={<><Count value={row.wins} /> 次夺冠</>}>{placementSamples ? <Percent value={row.winRate} /> : '—'}</Metric>
      <Metric label="场均总分" caption={count(row.totalScoreSamples)
        ? <><Count value={row.totalScoreSamples} /> 场有效结算</> : '等待积分结算'}>
        <Average value={row.averageFinalScore} samples={row.totalScoreSamples} /></Metric>
    </dl>
    <div class="detail-performance-grid">
      <figure class="detail-placement">
        <figcaption><h3>名次分布</h3><span>{placementSamples ? '最终名次 · 第 1–8 名' : '尚无名次样本'}</span></figcaption>
        <ol class="detail-placement-bars">{distribution.map((value, index) => <li
          aria-label={`第 ${index + 1} 名：${placementSamples ? `${value} 次` : '暂无数据'}`}>
          <span class="detail-bar-count">{placementSamples ? <Count value={value} /> : '—'}</span>
          <div class="detail-bar-track" aria-hidden="true"><span class={`detail-bar${index < 4 ? ' is-top-four' : ''}`}
            data-stat-height={value / maximum * 100} style={{ height: `${value / maximum * 100}%` }} /></div>
          <span class="detail-bar-rank">{index + 1}<small>名</small></span>
        </li>)}</ol>
      </figure>
      <div class="detail-heat"><h3>选禁热度</h3><dl>
        <Heat label="出场率" rate={row.selectionRate} occurrences={row.selectedRounds ?? row.selections} caption="局出场" />
        <Heat label="禁用率" rate={row.banRate} occurrences={row.bans} caption="局被禁用" />
      </dl></div>
    </div>
    <div class="detail-impact">
      <div class="detail-impact-heading"><h3>技能影响</h3><p>{scoreSamples ? <>基于 <Count value={scoreSamples} /> 场完整技能记录</> : '等待完整技能记录'}
        {count(row.unknownScoreSamples) ? <> · <Count value={row.unknownScoreSamples} /> 场待补全</> : ''}</p></div>
      <div class="detail-impact-grid">
        <article><div class="detail-impact-label"><h4>对自己</h4><span>场均净收益</span></div>
          <p class={`detail-impact-value${scoreSamples ? tone(selfDelta) : ''}`}>
            {delta(selfDelta, scoreSamples)}<span class="detail-unit">分</span></p>
          <Breakdown positive={row.averageSelfPositive} negative={row.averageSelfNegative} samples={scoreSamples} /></article>
        <article><div class="detail-impact-label"><h4>对其他玩家</h4><span>受影响者人均变化</span></div>
          <p class={`detail-impact-value${opponentSamples ? tone(row.averageOpponentDelta) : ''}`}>
            {delta(row.averageOpponentDelta, opponentSamples)}<span class="detail-unit">分</span></p>
          <Breakdown positive={row.averageOpponentPositive} negative={row.averageOpponentNegative} samples={opponentSamples}
            reach={<Average value={row.averageOpponentCount} samples={scoreSamples} />} /></article>
      </div>
    </div>
  </>;
}

export type StatsState = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; versions: Map<string, StatRow> };

interface PerformanceProps {
  state: StatsState;
  version: string;
  setVersion: (version: string) => void;
  retry: () => void;
  select: { current: HTMLSelectElement | null };
}

/** Version changes animate the figures; loading, failure and the first figures appear at once. */
export function Performance({ state, version, setVersion, retry, select }: PerformanceProps) {
  const container = useRef<HTMLDivElement>(null);
  const motion = useRef<ReturnType<typeof createStatsMotion> | null>(null);
  const shown = useRef<string | null>(null);
  const revision = useRef(0);
  useEffect(() => {
    const box = container.current;
    if (!box) return;
    motion.current ??= createStatsMotion(box);
    const body = state.kind === 'loading' ? <p class="detail-status">正在读取真实对局统计……</p>
      : state.kind === 'error' ? <p class="detail-status">对局统计暂时无法读取。
        <button id="animal-stat-retry" type="button" onClick={retry}>重试</button></p>
        : <Stats key={++revision.current} row={state.versions.get(version) ?? {}} />;
    const animate = state.kind === 'ready' && shown.current !== null && shown.current !== version;
    if (state.kind !== 'ready') shown.current = null;
    else shown.current = version;
    if (state.kind === 'loading') box.setAttribute('aria-busy', 'true');
    motion.current.show(() => render(body, box), animate);
  }, [state, version]);
  useEffect(() => () => {
    motion.current?.cancel();
    if (container.current) render(null, container.current);
  }, []);
  const names = state.kind === 'ready' ? [...state.versions.keys()].sort((a, b) => Number(b) - Number(a)) : [version];
  return <div class="detail-section-content">
    <div class="detail-stat-heading"><p>用真实对局，认识一种打法。</p>
      <label for="animal-stat-version">规则版本<select id="animal-stat-version" disabled={state.kind !== 'ready'} value={version} ref={select}
        onChange={event => setVersion((event.currentTarget as HTMLSelectElement).value)}>
        {names.map(name => <option value={name}>{versionLabel(name)}</option>)}</select></label></div>
    <div id="animal-stats" aria-live="polite" aria-busy="true" ref={container} />
    <details class="detail-methodology"><summary>统计口径<span aria-hidden="true">＋</span></summary><ul>
      <li>仅统计本版本已确认的真实对局，教程不计入。选用统计原生动物，复制与借用不另计出场。</li>
      <li>出场率按出场局数 ÷ 本版总局数计算；禁用率按禁用局数 ÷ 有禁用记录的局数计算。同局分别去重。</li>
      <li>名次和总分按有效结算记录分别统计。技能影响只计算该动物产生的积分变化，排除名次基础分与裁判调整；非积分效果不折算。</li>
      <li>自己按技能记录完整的出场样本取均值；对手按实际受影响人次取均值，同场同人去重。记录不足时显示「—」。</li>
    </ul></details>
  </div>;
}
