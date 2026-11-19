import type { AnimalRecord, Diff, HistoryEvent } from '../data/credits';
import { versionLabel, versionText } from '../data/versions';
import { CreditNames } from '../cards/credits';
import { diffWords } from './diff';
import { SourceLink, discussionSources } from './links';

const dateLabel = (value: string | undefined) => {
  if (!value) return '日期待确认';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? String(value)
    : new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Shanghai' }).format(date);
};

function Changes({ before, after }: { before: unknown; after: unknown }) {
  if (!before) return <>{String(after ?? '')}</>;
  return <>{diffWords(before, after).map(part => part.kind === 'delete' ? <del aria-label={`删除：${part.text}`}>{part.text}</del>
    : part.kind === 'insert' ? <ins aria-label={`新增：${part.text}`}>{part.text}</ins> : part.text)}</>;
}

/** Keep source archives intact, but omit September snapshots that changed nothing visible; newest first. */
function eras(events: HistoryEvent[]) {
  const initial = events.find(event => event.pdfArchive === 'initial');
  const value = (record: HistoryEvent, field: string) => record.diffs?.find(diff => diff.field === field)?.after || '';
  const visible = events.filter(event => event.pdfArchive !== '0930' || !initial
    || ['skill', 'rules'].some(field => value(event, field) !== value(initial, field)));
  const version = (text: unknown) => /^\d+$/.test(String(text)) ? Number(text) : -1;
  const timestamp = (text: string | undefined) => Number.isFinite(Date.parse(text ?? '')) ? Date.parse(text!) : -1;
  const ordered = visible.map((event, index) => ({ event, index })).sort((a, b) => version(b.event.version) - version(a.event.version)
    || timestamp(b.event.date) - timestamp(a.event.date) || b.index - a.index).map(item => item.event);
  const origin = ordered.at(-1);
  const groups = new Map<string, HistoryEvent[]>();
  for (const event of ordered) {
    if (event === origin) continue;
    const name = String(event.version || '早期记录');
    groups.set(name, [...groups.get(name) ?? [], event]);
  }
  // The introduction has its own version marker, even on a revision's day.
  const list = [...groups];
  if (origin) list.push([String(origin.version || '早期记录'), [origin]]);
  return { list, origin };
}

const fieldLabel = (item: Diff) => item.field === 'effect' || item.label === '一句话口号' ? '核心介绍' : versionText(item.label || '规则');

function Revision({ event, origin, animalId }: { event: HistoryEvent; origin: boolean; animalId: number }) {
  const primaryBefore = String(event.before ?? '');
  const primaryAfter = String(event.after ?? '');
  const extra = (event.diffs || []).filter(item => String(item.before ?? '') !== String(item.after ?? '')
    && (String(item.before ?? '') !== primaryBefore || String(item.after ?? '') !== primaryAfter));
  const sources = discussionSources(event.sources || []);
  const person = event.revisionAuthor || { name: '待确认', status: 'pending', label: '修订作者' };
  const summary = versionText(event.summary || '规则记录');
  const marker = versionLabel(event.version);
  const introduction = origin && summary.startsWith(marker)
    ? summary.slice(marker.length).replace(/^\s*(?:版本|版)?\s*[：:·-]?\s*/, '') : summary;
  const title = origin && !introduction.includes('新增') ? introduction + '新增' : introduction;
  const date = event.date && !Number.isNaN(new Date(event.date).valueOf()) ? event.date : '';
  return <li class={`detail-event${origin ? ' detail-event-origin' : ''}`}>
    <div class="detail-event-meta">
      <span>{origin ? '新增 · 动物起点' : event.kind === 'editorial' ? '资料修订' : '规则修订'}</span>
      {date && <time dateTime={new Date(date).toISOString()}>{dateLabel(date)}</time>}
      {['inferred', 'pending', 'uncertain'].includes(event.certainty ?? '') && <span class="detail-badge">待核实</span>}
    </div>
    <h3>{title}</h3>
    <p class="detail-event-credit"><span>{person.label || '修订作者'}</span>
      <CreditNames person={person} animalId={animalId} field="revision" revision={{ revisionId: event.revisionId,
        revisionVersion: String(event.version || '早期记录'), revisionSummary: event.summary || '规则记录' }} /></p>
    {(primaryAfter || primaryBefore) && <div class="detail-diff"><Changes before={primaryBefore} after={primaryAfter} /></div>}
    {(extra.length > 0 || sources.length > 0) && <details class="detail-revision-details">
      <summary>改动明细与记录<span aria-hidden="true">＋</span></summary>
      {extra.map(item => <div class="detail-revision-field">
        <h4>{fieldLabel(item)}</h4>
        <div class="detail-diff"><Changes before={item.before} after={item.after} /></div>
      </div>)}
      {sources.length > 0 && <div class="detail-sources"><span>相关记录</span>
        {sources.map(source => <SourceLink label={source.label || '规则记录'} url={source.url} />)}</div>}
      {event.dateKind && <p class="detail-note">以上日期为{event.dateKind}。</p>}
    </details>}
  </li>;
}

interface TimelineProps {
  events: HistoryEvent[];
  animalId: number;
  statsReady: boolean;
  showVersion: (version: string) => void;
}

export function Timeline({ events, animalId, statsReady, showVersion }: TimelineProps) {
  if (!events.length) return <p class="detail-status">暂无历史修订记录。</p>;
  const { list, origin } = eras(events);
  return <>
    <div class="detail-history-intro"><p>每一次调整，都留有来处。</p>
      <p class="detail-diff-key"><del>移除</del><ins>新增</ins><span>由新到旧</span></p></div>
    <ol class="detail-timeline">{list.map(([version, revisions], index) => {
      const isOrigin = !!origin && revisions.includes(origin);
      const playable = revisions.some(event => event.certainty === 'confirmed') && /^\d+$/.test(version);
      return <li class={`detail-era${index === 0 ? ' is-latest' : ''}${isOrigin ? ' is-origin' : ''}`}>
        <div class="detail-era-meta">
          <span class="detail-era-label">{isOrigin ? '首次加入' : index === 0 ? '最近记录' : '历史版本'}</span>
          <strong>{versionLabel(version)}</strong>
          {playable && <button type="button" class="detail-version-link" data-history-version={version} disabled={!statsReady}
            aria-label={`查看 ${versionLabel(version)} 版本对局`} onClick={() => showVersion(version)}>
            查看对局 <span aria-hidden="true">↗</span></button>}
        </div>
        <ol class="detail-era-events">
          {revisions.map(event => <Revision event={event} origin={event === origin} animalId={animalId} />)}</ol>
      </li>;
    })}</ol>
  </>;
}

export function Provenance({ record }: { record: AnimalRecord | undefined }) {
  const records = discussionSources([{ url: record?.author?.sourceUrl }, { url: record?.optimizer?.sourceUrl },
    ...(record?.history || []).flatMap(event => event.sources || [])]);
  return <div id="animal-provenance" hidden={!records.length}>
    {records.length > 0 && <div class="detail-sources"><span>议事厅记录</span>
      {records.map(item => <SourceLink label={item.label} url={item.url} />)}</div>}
  </div>;
}
