import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useCatalog } from '../data/catalog';
import { versionLabel, versionText } from '../data/versions';

export type CreditField = 'author' | 'optimizer' | 'revision';
export interface RevisionContext {
  revisionId?: string;
  revisionVersion?: string;
  revisionSummary?: string;
}
interface FormRequest {
  kind: 'form';
  animalId: number;
  field: CreditField;
  currentCredit: string;
  revision: RevisionContext | null;
  opener: HTMLElement | null;
}
interface ReportRequest {
  kind: 'report';
  id: string;
  opener: HTMLElement | null;
}
interface Report extends RevisionContext {
  animalId: number;
  field: CreditField;
  currentCredit?: string;
  reporterName: string;
  createdAt: string;
  message: string;
}

export const creditLabels: Record<CreditField, string> = { author: '原创作者', optimizer: '最终优化者', revision: '本次修订作者' };
const request = signal<FormRequest | ReportRequest | null>(null);

/** Opening is refused while a submission is in flight, so a second click never discards it. */
let busy = false;

export function openCreditFeedback(next: Omit<FormRequest, 'kind'>) {
  if (!busy) request.value = { kind: 'form', ...next };
}
export function openCreditReport(id: string) {
  if (!busy) request.value = { kind: 'report', id, opener: document.activeElement as HTMLElement | null };
}

function requestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const failure = (data: { error?: string; message?: string }, fallback: string) => data.error || data.message || fallback;

function Revision({ context }: { context: RevisionContext }) {
  return <div class="credit-feedback-revision">
    <p>{versionLabel(context.revisionVersion || '版本待确认')}</p>
    <strong>{versionText(context.revisionSummary || '规则修订')}</strong>
  </div>;
}

function Actions({ close, children }: { close: () => void; children?: ComponentChildren }) {
  return <div class="credit-feedback-actions">
    <button type="button" class="credit-feedback-cancel" onClick={close}>{children ? '取消' : '关闭'}</button>
    {children}
  </div>;
}

function FeedbackForm({ value, close }: { value: FormRequest; close: () => void }) {
  const { roles } = useCatalog();
  const role = roles.find(item => item.id === value.animalId);
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState('提交后将通知网站管理。');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const attempt = useRef<{ requestId: string; message: string } | null>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => text.current?.focus(), []);
  useEffect(() => () => {
    busy = false;
  }, []);
  async function submit(event: Event) {
    event.preventDefault();
    if (busy || !(event.currentTarget as HTMLFormElement).reportValidity()) return;
    const trimmed = message.trim();
    if (!trimmed) {
      setStatus('请填写需要核实的细节。');
      text.current?.focus();
      return;
    }
    // Keep the request ID for unchanged retries after a lost response.
    if (attempt.current?.message !== trimmed) attempt.current = { requestId: requestId(), message: trimmed };
    busy = true;
    setSending(true);
    setStatus('正在提交……');
    try {
      const response = await fetch(`/api/animals/${value.animalId}/credit-feedback`, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ...attempt.current, field: value.field, currentCredit: value.currentCredit, ...value.revision }),
      });
      const data = await response.json() as { error?: string; message?: string };
      if (request.value !== value) return;
      if (!response.ok) throw new Error(failure(data, '反馈未能提交，请稍后重试。'));
      setSent(true);
    } catch (error) {
      if (request.value === value) setStatus((error as Error).message || '网络暂时不可用，请重试。');
    } finally {
      busy = false;
      setSending(false);
    }
  }
  if (sent) {
    return <div class="credit-feedback-result">
      <p class="credit-feedback-eyebrow">署名反馈</p>
      <h2 id="credit-feedback-title">已通知管理</h2>
      <p role="status">感谢补充，管理会核实您提供的细节。</p>
      <Actions close={close} />
    </div>;
  }
  return <form class="credit-feedback-form" onSubmit={submit}>
    <p class="credit-feedback-eyebrow">动物图鉴 / 署名反馈</p>
    <h2 id="credit-feedback-title">{role?.name}</h2>
    {value.revision && <Revision context={value.revision} />}
    <p class="credit-feedback-context">{creditLabels[value.field]}：{value.currentCredit}</p>
    <label for="credit-feedback-message">需要核实的细节</label>
    <textarea id="credit-feedback-message" name="message" rows={5} maxLength={1000} required ref={text} readOnly={sending}
      placeholder="请说明署名需要调整的内容，可附相关提案或规则来源。" value={message}
      onInput={event => setMessage((event.currentTarget as HTMLTextAreaElement).value)} />
    <p class="credit-feedback-status" role="status" aria-live="polite">{status}</p>
    <Actions close={close}><button class="credit-feedback-submit" type="submit" disabled={sending}>提交反馈</button></Actions>
  </form>;
}

function FeedbackReport({ value, close }: { value: ReportRequest; close: () => void }) {
  const { roles } = useCatalog();
  const [report, setReport] = useState<Report | null>(null);
  const [status, setStatus] = useState('正在读取反馈……');
  useEffect(() => {
    const controller = new AbortController();
    busy = true;
    void (async () => {
      try {
        const response = await fetch(`/api/animal-credit-feedback/${encodeURIComponent(value.id)}`,
          { credentials: 'same-origin', signal: controller.signal, headers: { Accept: 'application/json' } });
        const data = await response.json() as { feedback: Report; error?: string; message?: string };
        if (!response.ok) throw new Error(failure(data, '无法读取这条反馈。'));
        setReport(data.feedback);
      } catch (error) {
        if (!controller.signal.aborted) setStatus((error as Error).message || '无法读取这条反馈。');
      } finally {
        busy = false;
      }
    })();
    return () => {
      controller.abort();
      busy = false;
    };
  }, [value]);
  if (!report) {
    return <div class="credit-feedback-result">
      <h2 id="credit-feedback-title">署名反馈</h2>
      <p class="credit-feedback-status" role="status">{status}</p>
      <Actions close={close} />
    </div>;
  }
  const role = roles.find(item => item.id === Number(report.animalId));
  const date = new Date(report.createdAt);
  return <div class="credit-feedback-result">
    <p class="credit-feedback-eyebrow">动物图鉴 / 署名反馈</p>
    <h2 id="credit-feedback-title">{role?.name || '动物'} · {creditLabels[report.field] || '署名'}</h2>
    {report.field === 'revision' && <Revision context={report} />}
    <p class="credit-feedback-context">提交时署名：{report.currentCredit || '待确认'}</p>
    <p class="credit-feedback-reporter">
      反馈人：<a href={`/p/${encodeURIComponent(report.reporterName)}`}>{report.reporterName}</a>
      {!Number.isNaN(date.valueOf())
        && <time dateTime={report.createdAt}>{date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</time>}
    </p>
    <p class="credit-feedback-message">{report.message}</p>
    <Actions close={close} />
  </div>;
}

/** One modal per page; a card's “?” button or a ?feedback= link opens it. */
export function CreditFeedbackDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const value = request.value;
  useEffect(() => {
    const box = dialog.current;
    if (value && box && !box.open) box.showModal?.();
  }, [value]);
  const close = () => dialog.current?.close();
  function closed() {
    const opener = request.value?.opener;
    request.value = null;
    busy = false;
    opener?.focus({ preventScroll: true });
  }
  return <dialog id="animal-credit-feedback" class="credit-feedback-dialog" aria-labelledby="credit-feedback-title" ref={dialog}
    onClose={closed}>
    {value?.kind === 'form' && <FeedbackForm key={value} value={value} close={close} />}
    {value?.kind === 'report' && <FeedbackReport key={value} value={value} close={close} />}
  </dialog>;
}
