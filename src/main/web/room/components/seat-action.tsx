import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PageRegistration } from '../types';
import type { PhaseProps } from '../phase-props';
import { SchemaForm } from './schema-form';

type ActionProps = Pick<PhaseProps, 'busy' | 'display' | 'submit' | 'upload'> & {
  row: PageRegistration; buttonLabel?: string; confirmInDialog?: boolean;
  /** The confirmation's go-ahead button (确认提交 unless a panel names it), and a form's submit button. */
  confirmLabel?: string; submitLabel?: string;
};

function FixedAction({ row, busy, submit, buttonLabel, confirmInDialog, confirmLabel = '确认提交' }: ActionProps) {
  const command = row.command;
  const [checking, setChecking] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (checking && confirmInDialog) dialog.current?.showModal();
  }, [checking, confirmInDialog]);
  if (!command) return null;
  function cancel() {
    if (dialog.current?.open) dialog.current.close();
    else setChecking(false);
  }
  function send() {
    if (!command || busy) return;
    cancel();
    void submit(command).catch(() => undefined);
  }
  const prompt = checking && row.confirmation && <div class="lobby-confirm" role="group" aria-label={`确认：${row.title}`}>
    <strong>{row.title}</strong><p>{row.confirmation}</p>
    <button type="button" disabled={busy} onClick={send}>{confirmLabel}</button>
    <button type="button" autoFocus={confirmInDialog} onClick={cancel}>取消</button>
  </div>;
  if (prompt && !confirmInDialog) return prompt;
  return <>
    <button type="button" class="button outline small" disabled={busy} data-seat-leave={command.type === 'leave' || undefined}
      data-command={command.type}
      aria-label={buttonLabel && `${buttonLabel}（${row.title}）`} aria-haspopup={confirmInDialog && row.confirmation ? 'dialog' : undefined}
      onClick={() => row.confirmation ? setChecking(true) : send()}>{buttonLabel ?? row.title}</button>
    {prompt && <dialog ref={dialog} class="lobby-seat-dialog" aria-label={`确认：${row.title}`}
      onClick={event => event.stopPropagation()} onClose={() => setChecking(false)}>{prompt}</dialog>}
  </>;
}

export function SeatAction(props: ActionProps) {
  const { row, busy, display, submit, upload, submitLabel } = props;
  if (!row.command) return <p class="phase-help">{row.title}{row.blocking && `：${row.blocking}`}</p>;
  const fixed = row.command.payload;
  const needsInput = Object.keys(row.form.properties ?? {}).some(field => !Object.hasOwn(fixed, field));
  // Invalidate a stale confirmation/form if its seat owner, inherited score basis, or permitted action changes.
  const basis = JSON.stringify([row.command, row.subject, row.confirmation, row.values]);
  if (!needsInput) return <FixedAction key={basis} {...props} />;
  return <details class="lobby-edit" key={basis}>
    <summary>{row.title}</summary>
    <fieldset disabled={busy}>
      <legend class="lobby-sr">{row.title}</legend>
      <SchemaForm registration={row} participants={display.participants} upload={upload} submitLabel={submitLabel}
        submit={command => submit({ ...row.command, ...command })} />
    </fieldset>
  </details>;
}
