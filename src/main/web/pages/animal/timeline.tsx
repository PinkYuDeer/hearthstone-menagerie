import type { Revision } from '../shared/catalog';
import { versionLabel, versionText } from '../shared/catalog';
import { CreditNames } from '../shared/credits';
import { wordDiff } from './diff';
import { discussionSources, Link } from './links';

const pending = new Set(['inferred', 'pending', 'uncertain']);
const versionNumber = (value: unknown) => /^\d+$/.test(String(value)) ? Number(value) : -1;
const timestamp = (value: unknown) => Number.isFinite(Date.parse(String(value))) ? Date.parse(String(value)) : -1;

export function dateLabel(value: string | undefined) {
  if (!value) return '日期待确认';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Shanghai' }).format(date);
}

function DiffText({ before, after }: { before: unknown; after: unknown }) {
  return <>{wordDiff(before, after).map(part => part.kind === 'delete' ? <del aria-label={`删除：${part.text}`}>{part.text}</del>
    : part.kind === 'insert' ? <ins aria-label={`新增：${part.text}`}>{part.text}</ins> : part.text)}</>;
}

/** Newest first; within a version by date, then by archive order. The September snapshot is hidden when it changed nothing. */
export function orderedRevisions(events: readonly Revision[]) {
  const initial = events.find(event => event.pdfArchive === 'initial');
  const value = (record: Revision, field: string) => record.diffs?.find(diff => diff.field === field)?.after || '';
  const visible = events.filter(event => event.pdfArchive !== '0930' || !initial
    || ['skill', 'rules'].some(field => value(event, field) !== value(initial, field)));
  return visible.map((event, index) => ({ event, index })).sort((a, b) => versionNumber(b.event.version) - versionNumber(a.event.version)
    || timestamp(b.event.date) - timestamp(a.event.date) || b.index - a.index).map(item => item.event);
}

function Event({ event, origin, animal }: { event: Revision; origin: boolean; animal: number }) {
  const before = String(event.before ?? '');
  const after = String(event.after ?? '');
  const extra = (event.diffs ?? []).filter(item => String(item.before ?? '') !== String(item.after ?? '')
    && (String(item.before ?? '') !== before || String(item.after ?? '') !== after));
  const sources = discussionSources(event.sources ?? []);
  const person = event.revisionAuthor ?? { name: '待确认', status: 'pending', label: '修订作者' };
  const summary = versionText(event.summary || '规则记录');
  const version = versionLabel(event.version);
  const introduction = origin && summary.startsWith(version)
    ? summary.slice(version.length).replace(/^\s*(?:版本|版)?\s*[：:·-]?\s*/, '') : summary;
  const title = origin && !introduction.includes('新增') ? introduction + '新增' : introduction;
  const field = (label?: string, name?: string) => name === 'effect' || label === '一句话口号' ? '核心介绍' : versionText(label || '规则');
  const date = event.date && !Number.isNaN(new Date(event.date).valueOf()) ? new Date(event.date) : null;
  return <li class={'detail-event' + (origin ? ' detail-event-origin' : '')}>
    <div class="detail-event-meta"><span>{origin ? '新增 · 动物起点' : event.kind === 'editorial' ? '资料修订' : '规则修订'}</span>
      {date && <time dateTime={date.toISOString()}>{dateLabel(event.date)}</time>}
      {pending.has(event.certainty ?? '') && <span class="detail-badge">待核实</span>}</div>
    <h3>{title}</h3>
    <p class="detail-event-credit"><span>{person.label || '修订作者'}</span><CreditNames person={person} animal={animal} field="revision"
      revision={{ revisionId: event.revisionId ?? '', revisionVersion: String(event.version || '早期记录'),
        revisionSummary: event.summary || '规则记录' }} /></p>
    {(after || before) && <div class="detail-diff">{before ? <DiffText before={before} after={after} /> : after}</div>}
    {(extra.length > 0 || sources.length > 0) && <details class="detail-revision-details">
      <summary>改动明细与记录<span aria-hidden="true">＋</span></summary>
      {extra.map(item => <div class="detail-revision-field"><h4>{field(item.label, item.field)}</h4>
        <div class="detail-diff">{item.before ? <DiffText before={item.before} after={item.after} /> : item.after}</div></div>)}
      {sources.length > 0 && <div class="detail-sources"><span>相关记录</span>
        {sources.map(source => <Link label={source.label || '规则记录'} url={source.url} />)}</div>}
      {event.dateKind && <p class="detail-note">以上日期为{event.dateKind}。</p>}
    </details>}
  </li>;
}

export function Timeline({ events, animal, statsReady, onVersion }: {
  events: readonly Revision[];
  animal: number;
  statsReady: boolean;
  onVersion: (version: string) => void;
}) {
  if (!events.length) return <p class="detail-status">暂无历史修订记录。</p>;
  const ordered = orderedRevisions(events);
  const origin = ordered.at(-1);
  const groups = new Map<string, Revision[]>();
  for (const event of ordered) {
    if (event === origin) continue;
    const version = String(event.version || '早期记录');
    groups.set(version, [...groups.get(version) ?? [], event]);
  }
  // The introduction has its own version marker, even on a revision's day.
  const eras = [...groups];
  if (origin) eras.push([String(origin.version || '早期记录'), [origin]]);
  return <>
    <div class="detail-history-intro"><p>每一次调整，都留有来处。</p><p class="detail-diff-key"><del>移除</del><ins>新增</ins><span>由新到旧</span></p></div>
    <ol class="detail-timeline">{eras.map(([version, revisions], index) => {
      const first = origin !== undefined && revisions.includes(origin);
      const playable = revisions.some(event => event.certainty === 'confirmed') && /^\d+$/.test(version);
      return <li class={'detail-era' + (index === 0 ? ' is-latest' : '') + (first ? ' is-origin' : '')}>
        <div class="detail-era-meta"><span class="detail-era-label">{first ? '首次加入' : index === 0 ? '最近记录' : '历史版本'}</span>
          <strong>{versionLabel(version)}</strong>
          {playable && <button type="button" class="detail-version-link" data-history-version={version} disabled={!statsReady}
            aria-label={`查看 ${versionLabel(version)} 版本对局`} onClick={() => onVersion(version)}>
            查看对局 <span aria-hidden="true">↗</span></button>}
        </div>
        <ol class="detail-era-events">{revisions.map(event => <Event event={event} origin={event === origin} animal={animal} />)}</ol>
      </li>;
    })}</ol>
  </>;
}
