import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

export interface StatRow {
  version?: string;
  rounds?: number;
  selections?: number;
  selectedRounds?: number;
  bans?: number;
  selectionRate?: number;
  banRate?: number;
  placementSamples?: number;
  placementDistribution?: number[];
  averagePlacement?: number;
  topFour?: number;
  topFourRate?: number;
  wins?: number;
  winRate?: number;
  averageFinalScore?: number;
  totalScoreSamples?: number;
  scoreSamples?: number;
  unknownScoreSamples?: number;
  opponentSamples?: number;
  averageSelfDelta?: number;
  averageScore?: number;
  averageSelfPositive?: number;
  averageSelfNegative?: number;
  averageOpponentDelta?: number;
  averageOpponentPositive?: number;
  averageOpponentNegative?: number;
  averageOpponentCount?: number;
}
type Format = 'number' | 'integer' | 'positive' | 'negative' | 'signed';
interface Motion {
  row: StatRow;
  scale: number;
  exact: boolean;
}

const count = (value: unknown) => Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : 0;
const numeric = (value: unknown): value is number => value !== null && value !== undefined && Number.isFinite(Number(value));
const plain = (value: number, digits = 2) => value.toLocaleString('zh-CN', { maximumFractionDigits: digits });

/** The final text of a statistic. */
export function statText(value: number, format: Format) {
  if (format === 'positive') return `+${plain(Math.abs(value))}`;
  if (format === 'negative') return `−${plain(Math.abs(value))}`;
  if (format === 'signed') return `${value > 0 ? '+' : value < 0 ? '−' : ''}${plain(Math.abs(value))}`;
  return plain(value);
}

/** The text while counting towards a statistic. */
function movingText(value: number, format: Format) {
  const text = plain(Math.abs(value), format === 'integer' ? 0 : 2);
  if (format === 'positive') return '+' + text;
  if (format === 'negative') return '−' + text;
  if (Number(text.replaceAll(',', '')) === 0) return '0';
  return (value < 0 ? format === 'signed' ? '−' : '-' : value > 0 && format === 'signed' ? '+' : '') + text;
}

const resetMs = 120;
const pauseMs = 50;
const revealMs = 730;
const ease = (progress: number) => 1 - (1 - progress) ** 3;
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** Changing the version counts the old figures down and the new ones up; reduced motion shows them at once. */
export function useStatMotion(row: StatRow, key: string, animate: boolean) {
  const [motion, setMotion] = useState<Motion>({ row, scale: 1, exact: true });
  const shown = useRef<Motion>(motion);
  shown.current = motion;
  useEffect(() => {
    const previous = shown.current.row;
    if (!animate || previous === row || typeof window.requestAnimationFrame !== 'function' || reducedMotion()) {
      setMotion({ row, scale: 1, exact: true });
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      if (reducedMotion()) return setMotion({ row, scale: 1, exact: true });
      const elapsed = now - start;
      if (elapsed < resetMs) setMotion({ row: previous, scale: 1 - ease(Math.max(0, elapsed / resetMs)), exact: false });
      else {
        const progress = Math.max(0, Math.min(1, (elapsed - resetMs - pauseMs) / revealMs));
        setMotion({ row, scale: ease(progress), exact: progress === 1 });
        if (progress === 1) return;
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [key, row]);
  return motion;
}

export function StatsView({ motion }: { motion: Motion }) {
  const { row, scale, exact } = motion;
  const value = (target: number, format: Format) => <span data-stat-value={target} data-stat-format={format}>
    {exact ? statText(target, format === 'integer' ? 'number' : format) : movingText(target * scale, format)}</span>;
  const integer = (target: unknown) => value(count(target), 'integer');
  const signed = (target: unknown) => numeric(target) ? value(Number(target), 'signed') : '—';
  const percent = (target: unknown) => numeric(target) ? <>{value(Number(target), 'number')}<span class="detail-unit">%</span></> : '—';
  const average = (target: unknown, samples: unknown) => count(samples) && numeric(target) ? value(Number(target), 'number') : '—';
  const width = (target: unknown) => (numeric(target) ? Math.max(0, Math.min(100, Number(target))) : 0) * scale;
  const placementSamples = count(row.placementSamples);
  const scoreSamples = count(row.scoreSamples);
  const opponentSamples = count(row.opponentSamples);
  const distribution = Array.from({ length: 8 }, (_, index) => count(row.placementDistribution?.[index]));
  const maximum = Math.max(1, ...distribution);
  const metric = (label: string, content: ComponentChildren, caption: ComponentChildren) => <div class="detail-stat"><dt>{label}</dt>
    <dd>{content}</dd><dd class="detail-stat-caption">{caption}</dd></div>;
  const delta = (target: unknown, samples: number) => samples ? signed(target) : '—';
  const breakdown = (positive: unknown, negative: unknown, samples: number, reach = false) => <dl class="detail-impact-breakdown">
    <div><dt>平均加分</dt><dd>{samples && numeric(positive) ? value(Math.abs(Number(positive)), 'positive') : '—'}</dd></div>
    <div><dt>平均扣分</dt><dd>{samples && numeric(negative) ? value(-Math.abs(Number(negative)), 'negative') : '—'}</dd></div>
    {reach && <div><dt>场均影响</dt><dd>{average(row.averageOpponentCount, scoreSamples)} <span class="detail-unit">人</span></dd></div>}
  </dl>;
  const tone = (target: unknown) => !numeric(target) ? '' : Number(target) > 0 ? ' is-positive' : Number(target) < 0 ? ' is-negative' : '';
  const selfDelta = Object.hasOwn(row, 'averageSelfDelta') ? row.averageSelfDelta : row.averageScore;
  const heat = (label: string, rate: unknown, occurrences: unknown, caption: string) => <div class="detail-heat-row"><dt>{label}</dt>
    <dd class="detail-heat-value">{percent(rate)}</dd><dd class="detail-heat-count"><strong>{integer(occurrences)}</strong> {caption}</dd>
    <dd class="detail-heat-track" aria-hidden="true"><span data-stat-width={width(rate)} style={{ width: `${width(rate)}%` }} /></dd></div>;
  return <>
    <p class="detail-stat-sampleline">{count(row.rounds) ? <>本版 <strong>{integer(row.rounds)}</strong> 局已确认对局
      <span aria-hidden="true"> / </span>
      <strong>{integer(row.selections)}</strong> 次出场</> : '本版尚无已确认对局，结算后将更新表现。'}</p>
    <dl class="detail-stats">
      {metric('平均名次', average(row.averagePlacement, placementSamples),
        placementSamples ? <>{integer(placementSamples)} 场有效名次</> : '等待名次记录')}
      {metric('前四率', placementSamples ? percent(row.topFourRate) : '—', <>{integer(row.topFour)} 次进入前四</>)}
      {metric('夺冠率', placementSamples ? percent(row.winRate) : '—', <>{integer(row.wins)} 次夺冠</>)}
      {metric('场均总分', average(row.averageFinalScore, row.totalScoreSamples),
        count(row.totalScoreSamples) ? <>{integer(row.totalScoreSamples)} 场有效结算</> : '等待积分结算')}
    </dl>
    <div class="detail-performance-grid">
      <figure class="detail-placement"><figcaption><h3>名次分布</h3><span>{placementSamples ? '最终名次 · 第 1–8 名' : '尚无名次样本'}</span></figcaption>
        <ol class="detail-placement-bars">{distribution.map((target, index) => {
          const height = target / maximum * 100 * scale;
          return <li aria-label={`第 ${index + 1} 名：${placementSamples ? `${target} 次` : '暂无数据'}`}>
            <span class="detail-bar-count">{placementSamples ? integer(target) : '—'}</span>
            <div class="detail-bar-track" aria-hidden="true"><span class={'detail-bar' + (index < 4 ? ' is-top-four' : '')}
              data-stat-height={height}
              style={{ height: `${height}%` }} /></div>
            <span class="detail-bar-rank">{index + 1}<small>名</small></span></li>;
        })}</ol></figure>
      <div class="detail-heat"><h3>选禁热度</h3><dl>{heat('出场率', row.selectionRate, row.selectedRounds ?? row.selections, '局出场')}
        {heat('禁用率', row.banRate, row.bans, '局被禁用')}</dl></div>
    </div>
    <div class="detail-impact"><div class="detail-impact-heading"><h3>技能影响</h3>
      <p>{scoreSamples ? <>基于 {integer(scoreSamples)} 场完整技能记录</> : '等待完整技能记录'}
        {count(row.unknownScoreSamples) ? <> · {integer(row.unknownScoreSamples)} 场待补全</> : ''}</p></div>
      <div class="detail-impact-grid">
        <article><div class="detail-impact-label"><h4>对自己</h4><span>场均净收益</span></div>
          <p class={'detail-impact-value' + (scoreSamples ? tone(selfDelta) : '')}>
            {delta(selfDelta, scoreSamples)}<span class="detail-unit">分</span></p>
          {breakdown(row.averageSelfPositive, row.averageSelfNegative, scoreSamples)}</article>
        <article><div class="detail-impact-label"><h4>对其他玩家</h4><span>受影响者人均变化</span></div>
          <p class={'detail-impact-value' + (opponentSamples ? tone(row.averageOpponentDelta) : '')}>
            {delta(row.averageOpponentDelta, opponentSamples)}<span class="detail-unit">分</span></p>
          {breakdown(row.averageOpponentPositive, row.averageOpponentNegative, opponentSamples, true)}</article>
      </div>
    </div>
  </>;
}
