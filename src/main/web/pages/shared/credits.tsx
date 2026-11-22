import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { History, Person } from './catalog';
import { versionLabel, versionText } from './catalog';
import { useSite } from './site';

export type CreditField = 'author' | 'optimizer' | 'revision';
const labels: Record<CreditField, string> = { author: '原创作者', optimizer: '最终优化者', revision: '本次修订作者' };
export interface RevisionContext {
  revisionId: string;
  revisionVersion: string;
  revisionSummary: string;
}
interface FormRequest {
  kind: 'form';
  animal: number;
  field: CreditField;
  currentCredit: string;
  revision?: RevisionContext;
}
type Request = FormRequest | { kind: 'report'; id: string };

/** The one credit feedback dialog of the page: a credit's ? button or a notification link (?feedback=) opens it. */
export const feedbackRequest = signal<Request | null>(null);
const busy = signal(false);
let opener: HTMLElement | null = null;

export function people(person: Person | undefined) {
  const source = Array.isArray(person?.names) ? person.names : String(person?.name || '待确认').split('、');
  const names = [...new Set(source.map(name => String(name).trim()).filter(Boolean))];
  return names.length ? names : ['待确认'];
}

const confirmedName = (person: Person | undefined) => person?.status === 'confirmed' && !!person.name && person.name !== '待确认';
export const profileHref = (name: string) => `/p/${encodeURIComponent(name)}`;

/** A distinct, confirmed final optimizer is shown next to the original author. */
export function showsOptimizer(record: History | undefined) {
  const person = record?.optimizer;
  const same = (value: unknown) => String(value || '').trim().normalize('NFC');
  return !person?.sameAsAuthor && confirmedName(person) && same(person?.name) !== same(record?.author?.name);
}

export function CreditNames({ person, animal, field, revision }: {
  person: Person | undefined;
  animal: number;
  field: CreditField;
  revision?: RevisionContext;
}) {
  const { catalog } = useSite();
  const names = people(person);
  const confirmed = confirmedName(person) && !(field === 'revision' && person?.kind === 'record');
  const box = useRef<HTMLSpanElement>(null);
  const [inline, setInline] = useState(false);
  const multiple = names.length > 1;
  // Keep complete player IDs together; use a column when the whole row cannot fit.
  useLayoutEffect(() => {
    const list = box.current?.querySelector<HTMLElement>('.animal-credit-names');
    if (!multiple || !list || typeof ResizeObserver === 'undefined') return;
    const layout = () => {
      if (!list.clientWidth) return;
      const gap = parseFloat(window.getComputedStyle(list).columnGap) || 0;
      const items = [...list.children] as HTMLElement[];
      const width = items.reduce((sum, item) => sum + item.offsetWidth, 0) + gap * (items.length - 1);
      setInline(width <= list.clientWidth);
    };
    const observer = new ResizeObserver(layout);
    observer.observe(box.current as HTMLSpanElement);
    void document.fonts?.ready.then(layout);
    return () => observer.disconnect();
  }, [multiple, names.join('、')]);
  const links = names.flatMap((name, index) => [index ? ' ' : '', confirmed
    ? <a class="role-author" data-credit={field} href={profileHref(name)} title={labels[field]}>{name}</a>
    : <span class="role-author" data-credit={field}>{name}</span>]);
  const role = catalog.roles.find(item => item.id === animal);
  const open = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!role || busy.value) return;
    opener = event.currentTarget as HTMLElement;
    feedbackRequest.value = { kind: 'form', animal, field, currentCredit: names.join('、'), revision };
  };
  return <span ref={box} class={'animal-credit' + (multiple ? ' is-multiple' : '') + (inline ? ' is-inline' : '')}>
    {multiple ? <span class="animal-credit-names">{links}</span> : links}
    <button type="button" class="credit-feedback-button" data-credit-feedback={field} onClick={open}
      aria-label={`反馈${role?.name || '动物'}的${labels[field]}署名`} title="对细节有疑问？点击反馈"><span aria-hidden="true">?</span></button>
  </span>;
}

const randomId = () => {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
interface Report {
  animalId: number;
  field: CreditField;
  currentCredit?: string;
  reporterName: string;
  createdAt: string;
  message: string;
  revisionVersion?: string;
  revisionSummary?: string;
}
type Answer = { error?: string; message?: string } | null;
const failure = (data: Answer, fallback: string) => new Error(data?.error || data?.message || fallback);

function RevisionLine({ version, summary }: { version?: string; summary?: string }) {
  return <div class="credit-feedback-revision"><p>{versionLabel(version || '版本待确认')}</p>
    <strong>{versionText(summary || '规则修订')}</strong></div>;
}
const Close = ({ label = '关闭' }: { label?: string }) => <button type="button" class="credit-feedback-cancel" data-credit-close>
  {label}</button>;

function Form({ request, signal: abort }: { request: FormRequest; signal: AbortSignal }) {
  const { catalog } = useSite();
  const role = catalog.roles.find(item => item.id === request.animal);
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState('提交后将通知网站管理。');
  const [done, setDone] = useState(false);
  const attempt = useRef<{ requestId: string; message: string } | null>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => text.current?.focus(), []);
  if (done) return <div class="credit-feedback-result"><p class="credit-feedback-eyebrow">署名反馈</p><h2 id="credit-feedback-title">已通知管理</h2>
    <p role="status">感谢补充，管理会核实您提供的细节。</p><div class="credit-feedback-actions"><Close /></div></div>;
  const submit = async (event: Event) => {
    event.preventDefault();
    if (busy.value) return;
    const trimmed = message.trim();
    if (!trimmed) {
      setStatus('请填写需要核实的细节。');
      text.current?.focus();
      return;
    }
    // Keep the request ID for unchanged retries after a lost response.
    if (!attempt.current || attempt.current.message !== trimmed) attempt.current = { requestId: randomId(), message: trimmed };
    busy.value = true;
    setStatus('正在提交……');
    try {
      const response = await window.fetch(`/api/animals/${request.animal}/credit-feedback`, {
        method: 'POST', credentials: 'same-origin', signal: abort,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ...attempt.current, field: request.field, currentCredit: request.currentCredit, ...request.revision }),
      });
      const data = await response.json() as { error?: string; message?: string } | null;
      if (abort.aborted) return;
      if (!response.ok) throw failure(data, '反馈未能提交，请稍后重试。');
      setDone(true);
    } catch (error) {
      if (abort.aborted) return;
      setStatus(error instanceof Error && error.message ? error.message : '网络暂时不可用，请重试。');
    } finally {
      if (!abort.aborted) busy.value = false;
    }
  };
  return <form class="credit-feedback-form" onSubmit={submit}>
    <p class="credit-feedback-eyebrow">动物图鉴 / 署名反馈</p><h2 id="credit-feedback-title">{role?.name}</h2>
    {request.revision && <RevisionLine version={request.revision.revisionVersion} summary={request.revision.revisionSummary} />}
    <p class="credit-feedback-context">{labels[request.field]}：{request.currentCredit}</p>
    <label for="credit-feedback-message">需要核实的细节</label>
    <textarea id="credit-feedback-message" name="message" rows={5} maxLength={1000} required ref={text} value={message}
      readOnly={busy.value} onInput={event => setMessage(event.currentTarget.value)}
      placeholder="请说明署名需要调整的内容，可附相关提案或规则来源。" />
    <p class="credit-feedback-status" role="status" aria-live="polite">{status}</p>
    <div class="credit-feedback-actions"><Close label="取消" />
      <button class="credit-feedback-submit" type="submit" disabled={busy.value}>提交反馈</button></div>
  </form>;
}

function ReportView({ id, signal: abort }: { id: string; signal: AbortSignal }) {
  const { catalog } = useSite();
  const [report, setReport] = useState<Report | null>(null);
  const [status, setStatus] = useState('正在读取反馈……');
  useEffect(() => {
    busy.value = true;
    void (async () => {
      try {
        const response = await window.fetch(`/api/animal-credit-feedback/${encodeURIComponent(id)}`,
          { credentials: 'same-origin', signal: abort, headers: { Accept: 'application/json' } });
        const data = await response.json() as { feedback?: Report; error?: string; message?: string } | null;
        if (abort.aborted) return;
        if (!response.ok || !data?.feedback) throw failure(data, '无法读取这条反馈。');
        setReport(data.feedback);
      } catch (error) {
        if (!abort.aborted) setStatus(error instanceof Error && error.message ? error.message : '无法读取这条反馈。');
      } finally {
        if (!abort.aborted) busy.value = false;
      }
    })();
  }, [id]);
  if (!report) return <div class="credit-feedback-result"><h2 id="credit-feedback-title">署名反馈</h2>
    <p class="credit-feedback-status" role="status">{status}</p><div class="credit-feedback-actions"><Close /></div></div>;
  const role = catalog.roles.find(item => item.id === Number(report.animalId));
  const date = new Date(report.createdAt);
  return <div class="credit-feedback-result"><p class="credit-feedback-eyebrow">动物图鉴 / 署名反馈</p>
    <h2 id="credit-feedback-title">{role?.name || '动物'} · {labels[report.field] || '署名'}</h2>
    {report.field === 'revision' && <RevisionLine version={report.revisionVersion} summary={report.revisionSummary} />}
    <p class="credit-feedback-context">提交时署名：{report.currentCredit || '待确认'}</p>
    <p class="credit-feedback-reporter">反馈人：<a href={profileHref(report.reporterName)}>{report.reporterName}</a>
      {!Number.isNaN(date.valueOf()) && <time dateTime={report.createdAt}>
        {date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</time>}</p>
    <p class="credit-feedback-message">{report.message}</p><div class="credit-feedback-actions"><Close /></div></div>;
}

export function CreditFeedbackDialog() {
  const request = feedbackRequest.value;
  const box = useRef<HTMLDialogElement>(null);
  const [abort, setAbort] = useState(() => new AbortController());
  useEffect(() => {
    const dialog = box.current;
    if (!dialog || !request) return;
    if (!dialog.open) dialog.showModal?.();
  }, [request]);
  const closed = () => {
    abort.abort();
    setAbort(new AbortController());
    busy.value = false;
    feedbackRequest.value = null;
    opener?.focus({ preventScroll: true });
    opener = null;
  };
  const click = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest('[data-credit-close]')) box.current?.close();
  };
  return <dialog id="animal-credit-feedback" class="credit-feedback-dialog" aria-labelledby="credit-feedback-title" ref={box}
    onClose={closed} onClick={click}>
    {request?.kind === 'form' && <Form key={JSON.stringify(request)} request={request} signal={abort.signal} />}
    {request?.kind === 'report' && <ReportView key={request.id} id={request.id} signal={abort.signal} />}
  </dialog>;
}
