import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PageCommand, PageDisplay, PageForm, PageRegistration } from '../types';
import { clearDraft, draftKey, forgetRegistration, loadDraft, saveDraft } from '../state/form-drafts';
import { Field, ReadValue } from './form-fields';
import { answers, copyValue, FilesToUpload, record } from './form-values';
import type { Draft, Upload } from './form-values';

interface SchemaFormProps {
  registration: Pick<PageRegistration, 'id' | 'title' | 'command' | 'form' | 'values' | 'subject' | 'confirmation'>;
  submitLabel?: string;
  participants: PageDisplay['participants'];
  submit: (command: PageCommand) => Promise<void>;
  upload?: Upload;
}

type EditableProps = SchemaFormProps & { command: PageCommand; basis: string };

function editableSchema(schema: PageForm, fixed: PageCommand['payload']): PageForm {
  const properties = Object.entries(schema.properties ?? {}).filter(([key]) => !Object.hasOwn(fixed, key));
  return { ...schema, properties: Object.fromEntries(properties), required: schema.required?.filter(key => !Object.hasOwn(fixed, key)) };
}

function Editable({ registration, command, participants, submit, upload, submitLabel, basis }: EditableProps) {
  const stored = draftKey(basis);
  const [draft, setDraft] = useState<Draft>(() => loadDraft(stored) ?? copyValue(registration.values) ?? {});
  const edited = useRef(false);
  useEffect(() => {
    if (edited.current) saveDraft(stored, draft);
  }, [draft, stored]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const submitting = useRef(false);
  const active = useRef(true);
  const uploaded = useRef(new WeakMap<FilesToUpload, string[]>());
  const [generation, reset] = useState(0);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const schema = editableSchema(registration.form, command.payload);

  async function send(confirmed: boolean) {
    if (submitting.current) return;
    setError('');
    try {
      const uploads = new Map<FilesToUpload, string[]>();
      let payload = answers(schema, draft, participants, uploads);
      if (registration.confirmation && !confirmed) {
        setConfirming(true);
        return;
      }
      submitting.current = true;
      setBusy(true);
      for (const [selection] of uploads) {
        const useId = registration.subject.useId;
        if (!upload || !useId) throw new Error('此登记暂时无法上传附件');
        const ids = uploaded.current.get(selection) ?? await upload(useId, selection.files);
        if (!active.current) return;
        if (ids.length !== selection.files.length || ids.some(id => !id)) throw new Error('附件上传未完成，请重试');
        uploads.set(selection, ids);
        uploaded.current.set(selection, ids);
      }
      if (uploads.size) payload = answers(schema, draft, participants, uploads);
      await submit({ ...command, payload: { ...payload, ...command.payload } });
      edited.current = false;
      clearDraft(stored);
      if (active.current) {
        setDraft(copyValue(registration.values) ?? {});
        reset(value => value + 1);
      }
    } catch (cause) {
      if (active.current) setError(cause instanceof Error ? cause.message : '提交失败，请重试');
    } finally {
      submitting.current = false;
      if (active.current) setBusy(false);
      if (active.current && confirmed) setConfirming(false);
    }
  }
  const change = (key: string, v: Draft) => {
    edited.current = true;
    setDraft(previous => ({ ...(record(previous) ? previous : {}), [key]: v }));
    setConfirming(false);
    setError('');
  };
  return <form aria-label={registration.title} noValidate onSubmit={e => {
    e.preventDefault();
    void send(false);
  }}>
    {schema.description && <p>{schema.description}</p>}
    <fieldset key={generation} disabled={busy || confirming}>
      {Object.entries(schema.properties ?? {}).map(([key, field]) => <Field key={key} schema={field} name={key}
        label={field.title || key} value={record(draft) && Object.hasOwn(draft, key) ? draft[key] : undefined}
        participants={participants} update={v => change(key, v)} />)}
      <button type="submit" disabled={busy || confirming}>{busy ? '正在提交…' : submitLabel ?? '提交'}</button>
    </fieldset>
    {confirming && <div role="group" aria-label="确认操作">
      <p>{registration.confirmation}</p>
      <button type="button" disabled={busy} onClick={() => { void send(true); }}>确认提交</button>
      <button type="button" disabled={busy} onClick={() => setConfirming(false)}>取消</button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </form>;
}

function ReadOnly({ registration: row, participants }: SchemaFormProps) {
  useEffect(() => forgetRegistration(row.id), [row.id]);
  return <>
    {row.form.description && <p>{row.form.description}</p>}
    <ReadValue schema={row.form} value={copyValue(row.values)} people={participants} />
  </>;
}

export function SchemaForm(props: SchemaFormProps) {
  const { registration: row } = props;
  if (!row.command) return <ReadOnly {...props} />;
  // Preserve an in-progress draft across unrelated room revisions; discard it when its actual authority/basis changes.
  const key = JSON.stringify([row.id, row.command, row.subject, row.form, row.values, row.confirmation]);
  return <Editable key={key} {...props} command={row.command} basis={key} />;
}
