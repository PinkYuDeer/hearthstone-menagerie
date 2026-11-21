import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Fetch, Histories, History, Person, Role } from '../shared/catalog';
import { interactionTexts, loadCatalog, loadHistories, versionLabel } from '../shared/catalog';
import { CreditFeedbackDialog, CreditNames, feedbackRequest, showsOptimizer } from '../shared/credits';
import { Mechanisms, PolicyTags, revealMechanism } from '../shared/interactions';
import { useLoaded, type Load } from '../shared/load';
import { ReferencePreview, ReferenceText } from '../shared/references';
import { SiteProvider, useSite } from '../shared/site';
import { discussionSources, Link, safeUrl } from './links';
import { StatsView, useStatMotion, type StatRow } from './stats';
import { Timeline } from './timeline';

const request: Fetch = (input, init) => window.fetch(input, init);
const json = { credentials: 'same-origin', headers: { Accept: 'application/json' } } satisfies RequestInit;

function Problem({ title, message }: { title: string; message: string }) {
  return <section class="detail-error"><h1>{title}</h1><p>{message}</p>
    <p class="detail-supplement"><a href="/catalog#animals">返回动物图鉴</a></p></section>;
}

function Heading({ number, english, title, id }: { number: string; english: string; title: string; id: string }) {
  return <header class="detail-section-heading"><p class="detail-section-index"><span>{number}</span>{english}</p>
    <h2 id={id}>{title}</h2></header>;
}

function AuthorCredit({ person, label, animal }: { person: Person | undefined; label: '原创作者' | '最终优化者'; animal: number }) {
  const field = label === '原创作者' ? 'author' : 'optimizer';
  return <div class="detail-author"><strong>{label}：<CreditNames person={person} animal={animal} field={field} /></strong>
    {(!person?.name || person.status === 'pending') && <span class="detail-badge">待补充</span>}</div>;
}

function Provenance({ record }: { record: History | undefined }) {
  const records = discussionSources([{ url: record?.author?.sourceUrl ?? undefined }, { url: record?.optimizer?.sourceUrl ?? undefined },
    ...(record?.history ?? []).flatMap(event => event.sources ?? [])]);
  return <div id="animal-provenance" hidden={!records.length}>{records.length > 0 && <div class="detail-sources"><span>议事厅记录</span>
    {records.map(item => <Link label={item.label} url={item.url} />)}</div>}</div>;
}

function Skill({ role }: { role: Role }) {
  return <>
    <div class="detail-skill-heading"><h3 class="detail-skill-name">{role.skill}</h3>
      <div class="detail-timing"><span>发动时机</span><strong>{role.when}</strong></div></div>
    <div class="detail-description"><p class="detail-description-label">核心介绍</p>
      <p class="detail-core"><ReferenceText text={role.brief || role.effect} owner={role.id} preserveLabel /></p>
      <div id="animal-skill-full" class="detail-skill-full">
        <p class="detail-rules"><ReferenceText text={role.rules} owner={role.id} preserveLabel /></p>
        {role.note && <aside class="detail-execution"><span>执行提示</span>
          <p><ReferenceText text={role.note} owner={role.id} preserveLabel /></p></aside>}
      </div></div>
  </>;
}

function Interactions({ role }: { role: Role }) {
  const texts = interactionTexts(role);
  return <>
    <PolicyTags entry={role} />
    {texts.length ? <ol class="detail-interactions">{texts.map((text, index) => <li>
      <span class="detail-interaction-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
      <p><ReferenceText text={text} owner={role.id} /></p></li>)}</ol>
      : <p class="detail-empty-copy">这只动物没有额外的专属交互说明，可点标签查看通用机制。</p>}
    <Mechanisms />
  </>;
}

/** The latest saved rule text replaces the published copy; when it cannot be read the published copy stays. */
function useLatest(role: Role, fetcher: Fetch) {
  const latest = useLoaded(async () => {
    const response = await fetcher(`/api/animals/${role.id}`, json);
    if (!response.ok) throw new Error('资料暂不可用');
    const { animal } = await response.json() as { animal?: Role };
    const texts = animal ? [animal.skill, animal.rules, animal.when] : [];
    const complete = animal && Number(animal.id) === role.id && texts.every(item => typeof item === 'string')
      && Array.isArray(animal.interactions) && animal.interactions.every(text => typeof text === 'string');
    if (!complete) throw new Error('资料不完整');
    return animal;
  });
  return { role: latest.state === 'ready' ? latest.value : role, busy: latest.state === 'loading', failed: latest.state === 'failed',
    retry: latest.retry };
}

function Performance({ record, version, setVersion, stats, animate, selector }: {
  record: History | undefined;
  version: string;
  setVersion: (version: string) => void;
  stats: Load<StatRow[]>;
  animate: boolean;
  selector: { current: HTMLSelectElement | null };
}) {
  const current = String(useSite().catalog.globals.ZOO_VERSION || '1013');
  const rows = useMemo(() => {
    const versions = new Map<string, StatRow>();
    if (stats.state !== 'ready') return versions;
    for (const item of stats.value) if (/^\d+$/.test(String(item.version))) versions.set(String(item.version), item);
    const historical = (record?.history ?? []).filter(event => event.certainty === 'confirmed' && /^\d+$/.test(String(event.version || '')))
      .map(event => String(event.version));
    for (const name of [current, ...historical]) if (!versions.has(name)) versions.set(name, { version: name });
    return new Map([...versions].sort(([a], [b]) => Number(b) - Number(a)));
  }, [stats, record, current]);
  const empty = useMemo(() => ({}), []);
  const motion = useStatMotion(rows.get(version) ?? empty, version, animate);
  const ready = stats.state === 'ready';
  return <div class="detail-section-content">
    <div class="detail-stat-heading"><p>用真实对局，认识一种打法。</p>
      <label for="animal-stat-version">规则版本<select id="animal-stat-version" disabled={!ready} value={version} ref={selector}
        onChange={event => setVersion(event.currentTarget.value)}>
        {ready ? [...rows.keys()].map(name => <option value={name}>{versionLabel(name)}</option>)
          : <option value={current}>{versionLabel(current)}</option>}
      </select></label></div>
    <div id="animal-stats" aria-live="polite" aria-busy={!ready || !motion.exact}>
      {stats.state === 'loading' && <p class="detail-status">正在读取真实对局统计……</p>}
      {stats.state === 'failed' && <p class="detail-status">对局统计暂时无法读取。<button id="animal-stat-retry" type="button"
        onClick={stats.retry}>重试</button></p>}
      {ready && <StatsView motion={motion} />}
    </div>
    <details class="detail-methodology"><summary>统计口径<span aria-hidden="true">＋</span></summary><ul>
      <li>仅统计本版本已确认的真实对局，教程不计入。选用统计原生动物，复制与借用不另计出场。</li>
      <li>出场率按出场局数 ÷ 本版总局数计算；禁用率按禁用局数 ÷ 有禁用记录的局数计算。同局分别去重。</li>
      <li>名次和总分按有效结算记录分别统计。技能影响只计算该动物产生的积分变化，排除名次基础分与裁判调整；非积分效果不折算。</li>
      <li>自己按技能记录完整的出场样本取均值；对手按实际受影响人次取均值，同场同人去重。记录不足时显示「—」。</li>
    </ul></details>
  </div>;
}

function Detail({ role: published, histories, fetcher }: {
  role: Role;
  histories: Load<Histories>;
  fetcher: Fetch;
}) {
  const { catalog, photos } = useSite();
  const current = String(catalog.globals.ZOO_VERSION || '1013');
  const latest = useLatest(published, fetcher);
  const role = latest.role;
  const record = histories.state === 'ready' ? histories.value[String(role.id)] : undefined;
  const photo = photos.get(role.id);
  const [version, choose] = useState(current);
  const [animate, setAnimate] = useState(false);
  const selector = useRef<HTMLSelectElement>(null);
  const stats = useLoaded(async () => {
    const response = await fetcher(`/api/animals/${role.id}/stats`, json);
    if (!response.ok) throw new Error('无法读取统计');
    const data = await response.json() as { versions?: StatRow[] };
    if (!Array.isArray(data.versions)) throw new Error('统计数据不完整');
    return data.versions;
  });
  const setVersion = (next: string) => {
    setAnimate(true);
    choose(next);
  };
  useEffect(() => {
    document.title = `${role.name} · 动物详情 · 萌友小酒馆`;
  }, [role.name]);
  useEffect(() => {
    revealMechanism(location.hash);
  }, [role]);
  useEffect(() => {
    const reveal = () => revealMechanism(location.hash);
    window.addEventListener('hashchange', reveal);
    return () => window.removeEventListener('hashchange', reveal);
  }, []);
  const position = /^[\d.%\s]+$/.test(photo?.position || '') ? photo?.position : '50% 50%';
  return <>
    <div class="detail-breadcrumb"><a href="/catalog#animals">动物图鉴</a><span aria-hidden="true">/</span><span>{role.name}</span></div>
    <section class="detail-hero" aria-labelledby="animal-name">
      {photo ? <figure class="detail-photo"><img src={safeUrl(photo.src)} alt={`${role.name}的真实摄影`} style={{ objectPosition: position }}
        width={600} height={450} /><figcaption>摄影：{photo.author} · <Link label={photo.license || '授权信息'}
          url={photo.licenseUrl || photo.source} />
        {' · '}<Link label="原图来源" url={photo.source} /></figcaption></figure> : <p class="detail-status">动物摄影资料暂不可用。</p>}
      <div class="detail-identity"><p class="detail-kicker">THE ZOO / {versionLabel(current)}</p>
        <h1 id="animal-name">{role.name}<small>{role.title}</small></h1><p class="detail-effect">{role.effect}</p>
        <AuthorCredit person={record?.author} label="原创作者" animal={role.id} />
        {showsOptimizer(record) && <AuthorCredit person={record?.optimizer} label="最终优化者" animal={role.id} />}
        <Provenance record={record} /></div>
    </section>
    <nav class="detail-index" aria-label="图鉴详情目录"><a href="#mechanics"><span>01</span>技能机制<span aria-hidden="true">↘</span></a>
      <a href="#interactions"><span>02</span>动物交互<span aria-hidden="true">↘</span></a>
      <a href="#performance"><span>03</span>对局表现<span aria-hidden="true">↘</span></a>
      <a href="#history"><span>04</span>版本沿革<span aria-hidden="true">↘</span></a></nav>
    <section id="mechanics" class="detail-section" aria-labelledby="skill-title">
      <Heading number="01" english="ABILITY" title="技能机制" id="skill-title" />
      <div class="detail-section-content"><div id="animal-mechanics" aria-busy={latest.busy}><Skill role={role} /></div>
        <div id="animal-role-status" role="status">{latest.failed && <p class="detail-status">最新资料暂时无法读取，当前显示已保存的内容。
          <button id="animal-role-retry" type="button" onClick={latest.retry}>重新读取</button></p>}</div></div></section>
    <section id="interactions" class="detail-section" aria-labelledby="interactions-title">
      <Heading number="02" english="INTERACTIONS" title="动物交互" id="interactions-title" />
      <div id="animal-interactions-current" class="detail-section-content" aria-busy={latest.busy}>
        <Interactions role={role} /></div></section>
    <section id="performance" class="detail-section" aria-labelledby="stats-title">
      <Heading number="03" english="PERFORMANCE" title="对局表现" id="stats-title" />
      <Performance record={record} version={version} setVersion={setVersion} stats={stats} animate={animate} selector={selector} />
    </section>
    <section id="history" class="detail-section" aria-labelledby="history-title">
      <Heading number="04" english="EVOLUTION" title="版本沿革" id="history-title" />
      <div id="animal-history-content" class="detail-section-content" aria-busy={histories.state === 'loading'}>
        {histories.state === 'loading' && <p class="detail-status">正在读取历史资料……</p>}
        {(histories.state === 'failed' || histories.state === 'ready' && !Array.isArray(record?.history))
          && <p class="detail-status">历史资料加载失败。
          <button type="button" id="history-retry" onClick={histories.retry}>重新载入</button></p>}
        {record?.history && <Timeline events={record.history} animal={role.id} statsReady={stats.state === 'ready'} onVersion={next => {
          setVersion(next);
          document.getElementById('performance')?.scrollIntoView({ block: 'start' });
          selector.current?.focus({ preventScroll: true });
        }} />}
      </div></section>
  </>;
}

/** The whole detail page: the published catalog draws it at once; history, the latest rule text and statistics follow. */
export function AnimalPage({ search, host, fetcher = request }: { search: string; host?: HTMLElement; fetcher?: Fetch }) {
  const params = new URLSearchParams(search);
  const catalog = useLoaded(() => loadCatalog(fetcher));
  const histories = useLoaded(() => loadHistories(fetcher));
  const raw = params.get('id') ?? '';
  const role = catalog.state === 'ready' && /^\d+$/.test(raw) ? catalog.value.roles.find(item => item.id === Number(raw)) : undefined;
  useEffect(() => {
    host?.setAttribute('aria-busy', String(catalog.state === 'loading'));
  }, [catalog.state]);
  useEffect(() => {
    const report = params.get('feedback');
    if (report && role) feedbackRequest.value = { kind: 'report', id: report };
  }, [!!role]);
  if (catalog.state === 'loading') return <p class="detail-loading" role="status">正在整理动物资料……</p>;
  if (catalog.state === 'failed' || !catalog.value.roles.length) return <Problem title="动物资料加载失败" message="请重新载入页面，或返回主页查看当前图鉴。" />;
  if (!role) return <Problem title="未找到这只动物" message="动物编号无效，请从首页图鉴选择动物。" />;
  return <SiteProvider catalog={catalog.value} histories={histories.state === 'ready' ? histories.value : null}>
    <Detail role={role} histories={histories} fetcher={fetcher} />
    <ReferencePreview />
    <CreditFeedbackDialog />
  </SiteProvider>;
}
