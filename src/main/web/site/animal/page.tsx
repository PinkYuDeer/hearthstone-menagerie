import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { useCatalog, type Role } from '../data/catalog';
import { loadHistory, showOptimizer, useCredits, type Person, type Records } from '../data/credits';
import { versionLabel } from '../data/versions';
import { CreditNames } from '../cards/credits';
import { Mechanisms, PolicyTags, interactionTexts, revealMechanism, useMechanismHash } from '../cards/interactions';
import { ReferenceText } from '../cards/references';
import { Provenance, Timeline } from './history';
import { SourceLink, safeUrl } from './links';
import { Performance, type StatRow, type StatsState } from './performance';

const json = { credentials: 'same-origin', headers: { Accept: 'application/json' } } as const;

export function DetailError({ title, message }: { title: string; message: string }) {
  return <section class="detail-error"><h1>{title}</h1><p>{message}</p>
    <p class="detail-supplement"><a href="/catalog#animals">返回动物图鉴</a></p></section>;
}

function SectionHeading({ number, english, title, id }: { number: string; english: string; title: string; id: string }) {
  return <header class="detail-section-heading">
    <p class="detail-section-index"><span>{number}</span>{english}</p><h2 id={id}>{title}</h2>
  </header>;
}

function Author({ person, label, animalId }: { person: Person | undefined; label: string; animalId: number }) {
  const field = label === '原创作者' ? 'author' : 'optimizer';
  return <div class="detail-author">
    <strong>{label}：<CreditNames person={person} animalId={animalId} field={field} /></strong>
    {(!person?.name || person.status === 'pending') && <span class="detail-badge">待补充</span>}
  </div>;
}

function Hero({ role, records }: { role: Role; records: Records | null }) {
  const { photos, globals } = useCatalog();
  const summary = useCredits()[String(role.id)];
  const record = records?.[String(role.id)] ?? summary;
  const photo = photos.find(item => Number(item.id) === role.id);
  const focus = photo?.detailPosition || photo?.position || '';
  return <section class="detail-hero" aria-labelledby="animal-name">
    {photo ? <figure class="detail-photo">
      <img src={safeUrl(photo.src)} alt={`${role.name}的真实摄影`} width={600} height={450}
        style={{ objectPosition: /^[\d.%\s]+$/.test(focus) ? focus : '50% 50%' }} />
      <figcaption>摄影：{photo.author} · <SourceLink label={photo.license || '授权信息'} url={photo.licenseUrl || photo.source} /> · <SourceLink
        label="原图来源" url={photo.source} /></figcaption>
    </figure> : <p class="detail-status">动物摄影资料暂不可用。</p>}
    <div class="detail-identity">
      <p class="detail-kicker">THE ZOO / {versionLabel(globals.ZOO_VERSION || '1013')}</p>
      <h1 id="animal-name">{role.name}<small>{role.title}</small></h1>
      <p class="detail-effect">{role.effect}</p>
      <Author person={record?.author ?? {}} label="原创作者" animalId={role.id} />
      {showOptimizer(record) && <Author person={record?.optimizer} label="最终优化者" animalId={role.id} />}
      <Provenance record={records?.[String(role.id)]} />
    </div>
  </section>;
}

function Skill({ role }: { role: Role }) {
  return <>
    <div class="detail-skill-heading"><h3 class="detail-skill-name">{role.skill}</h3>
      <div class="detail-timing"><span>发动时机</span><strong>{role.when}</strong></div></div>
    <div class="detail-description">
      <p class="detail-description-label">核心介绍</p>
      <p class="detail-core"><ReferenceText text={role.brief || role.effect} owner={role.id} preserveLabel /></p>
      <div id="animal-skill-full" class="detail-skill-full">
        <p class="detail-rules"><ReferenceText text={role.rules} owner={role.id} preserveLabel /></p>
        {role.note && <aside class="detail-execution"><span>执行提示</span>
          <p><ReferenceText text={role.note} owner={role.id} preserveLabel /></p></aside>}
      </div>
    </div>
  </>;
}

function Interactions({ role }: { role: Role }) {
  const texts = interactionTexts(role);
  return <>
    <PolicyTags role={role} />
    {texts.length ? <ol class="detail-interactions">{texts.map((text, index) => <li>
      <span class="detail-interaction-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
      <p><ReferenceText text={text} owner={role.id} /></p>
    </li>)}</ol> : <p class="detail-empty-copy">这只动物没有额外的专属交互说明，可点标签查看通用机制。</p>}
    <Mechanisms />
  </>;
}

const validAnimal = (animal: Role | undefined, id: number): animal is Role => !!animal && Number(animal.id) === id
  && ['skill', 'rules', 'when'].every(key => typeof animal[key as 'skill'] === 'string')
  && Array.isArray(animal.interactions) && animal.interactions.every(text => typeof text === 'string');

/** The catalog paints at once; the database copy of the rules then replaces it, keeping the catalog on failure. */
function useFreshRole(saved: Role) {
  const [role, setRole] = useState(saved);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const request = useRef(0);
  const load = useCallback(async () => {
    const current = ++request.current;
    setState('loading');
    try {
      const response = await fetch(`/api/animals/${saved.id}`, json);
      if (!response.ok) throw new Error('资料暂不可用');
      const { animal } = await response.json() as { animal?: Role };
      if (!validAnimal(animal, saved.id)) throw new Error('资料不完整');
      if (current !== request.current) return;
      setRole(animal);
      setState('ready');
    } catch {
      if (current === request.current) setState('error');
    }
  }, [saved]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (state === 'ready') revealMechanism(location.hash);
  }, [state]);
  return { role, state, retry: load };
}

/** History is the full provenance file; statistics wait for it because confirmed historical versions join the version list. */
function useHistory() {
  const [records, setRecords] = useState<Records | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<Promise<Records | null>>(Promise.resolve(null));
  useEffect(() => {
    setFailed(false);
    pending.current = loadHistory().then(value => {
      setRecords(value);
      return value;
    }, () => {
      setFailed(true);
      return null;
    });
  }, [attempt]);
  return { records, failed, pending, retry: () => setAttempt(value => value + 1), attempt };
}

function useStats(id: number, current: string, history: ReturnType<typeof useHistory>) {
  const [state, setState] = useState<StatsState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ kind: 'loading' });
    void (async () => {
      try {
        const response = await fetch(`/api/animals/${id}/stats`, json);
        if (!response.ok) throw new Error('无法读取统计');
        const data = await response.json() as { versions?: StatRow[] };
        if (!Array.isArray(data.versions)) throw new Error('统计数据不完整');
        const records = await history.pending.current;
        if (!active) return;
        const versions = new Map(data.versions.filter(item => /^\d+$/.test(String(item.version)))
          .map(item => [String(item.version), item]));
        const historical = (records?.[String(id)]?.history || [])
          .filter(event => event.certainty === 'confirmed' && /^\d+$/.test(String(event.version || '')))
          .map(event => String(event.version));
        for (const version of [current, ...historical]) if (!versions.has(version)) versions.set(version, { version });
        setState({ kind: 'ready', versions });
      } catch {
        if (active) setState({ kind: 'error' });
      }
    })();
    return () => {
      active = false;
    };
  }, [id, attempt, history.attempt]);
  return { state, retry: () => setAttempt(value => value + 1) };
}

export function AnimalPage({ role: saved }: { role: Role }) {
  const { globals } = useCatalog();
  const current = String(globals.ZOO_VERSION || '1013');
  const fresh = useFreshRole(saved);
  const history = useHistory();
  const stats = useStats(saved.id, current, history);
  const [version, setVersion] = useState(current);
  const select = useRef<HTMLSelectElement | null>(null);
  useMechanismHash();
  useEffect(() => {
    document.title = `${saved.name} · 动物详情 · 萌友小酒馆`;
  }, [saved]);
  function showVersion(next: string) {
    if (stats.state.kind !== 'ready') return;
    setVersion(next);
    document.getElementById('performance')?.scrollIntoView({ block: 'start' });
    select.current?.focus({ preventScroll: true });
  }
  const loading = fresh.state === 'loading';
  const events = history.records?.[String(saved.id)]?.history;
  return <>
    <div class="detail-breadcrumb"><a href="/catalog#animals">动物图鉴</a><span aria-hidden="true">/</span><span>{saved.name}</span></div>
    <Hero role={saved} records={history.records} />
    <nav class="detail-index" aria-label="图鉴详情目录">
      <a href="#mechanics"><span>01</span>技能机制<span aria-hidden="true">↘</span></a>
      <a href="#interactions"><span>02</span>动物交互<span aria-hidden="true">↘</span></a>
      <a href="#performance"><span>03</span>对局表现<span aria-hidden="true">↘</span></a>
      <a href="#history"><span>04</span>版本沿革<span aria-hidden="true">↘</span></a>
    </nav>
    <section id="mechanics" class="detail-section" aria-labelledby="skill-title">
      <SectionHeading number="01" english="ABILITY" title="技能机制" id="skill-title" />
      <div class="detail-section-content">
        <div id="animal-mechanics" aria-busy={loading ? 'true' : 'false'}><Skill role={fresh.role} /></div>
        <div id="animal-role-status" role="status">{fresh.state === 'error' && <p class="detail-status">最新资料暂时无法读取，当前显示已保存的内容。
          <button id="animal-role-retry" type="button" onClick={() => void fresh.retry()}>重新读取</button></p>}</div>
      </div>
    </section>
    <section id="interactions" class="detail-section" aria-labelledby="interactions-title">
      <SectionHeading number="02" english="INTERACTIONS" title="动物交互" id="interactions-title" />
      <div id="animal-interactions-current" class="detail-section-content" aria-busy={loading ? 'true' : 'false'}>
        <Interactions role={fresh.role} /></div>
    </section>
    <section id="performance" class="detail-section" aria-labelledby="stats-title">
      <SectionHeading number="03" english="PERFORMANCE" title="对局表现" id="stats-title" />
      <Performance state={stats.state} version={version} setVersion={setVersion} retry={stats.retry} select={select} />
    </section>
    <section id="history" class="detail-section" aria-labelledby="history-title">
      <SectionHeading number="04" english="EVOLUTION" title="版本沿革" id="history-title" />
      <div id="animal-history-content" class="detail-section-content" aria-busy={!events && !history.failed ? 'true' : 'false'}>
        {history.failed ? <p class="detail-status">历史资料加载失败。
          <button type="button" id="history-retry" onClick={history.retry}>重新载入</button></p>
          : !history.records ? <p class="detail-status">正在读取历史资料……</p>
            : Array.isArray(events) ? <Timeline events={events} animalId={saved.id} statsReady={stats.state.kind === 'ready'}
              showVersion={showVersion} /> : <p class="detail-status">历史资料加载失败。
              <button type="button" id="history-retry" onClick={history.retry}>重新载入</button></p>}
      </div>
    </section>
  </>;
}
