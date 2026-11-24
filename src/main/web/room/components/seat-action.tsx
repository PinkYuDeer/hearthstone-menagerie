import { useState } from 'preact/hooks';
import type { PageRegistration } from '../types';
import type { PhaseProps } from '../phase-props';
import { SchemaForm } from './schema-form';

type ActionProps = Pick<PhaseProps, 'busy' | 'display' | 'submit' | 'upload'> & { row: PageRegistration; buttonLabel?: string };

function FixedAction({ row, busy, submit, buttonLabel }: ActionProps) {
  const command = row.command;
  const [checking, setChecking] = useState(false);
  if (!command) return null;
  function send() {
    if (!command || busy) return;
    setChecking(false);
    void submit(command).catch(() => undefined);
  }
  if (checking && row.confirmation) return <div class="lobby-confirm" role="group" aria-label={`确认：${row.title}`}>
    <strong>{row.title}</strong><p>{row.confirmation}</p>
    <button type="button" disabled={busy} onClick={send}>确认提交</button>
    <button type="button" onClick={() => setChecking(false)}>取消</button>
  </div>;
  return <button type="button" class="button outline small" disabled={busy}
    aria-label={buttonLabel && `${buttonLabel}（${row.title}）`}
    onClick={() => row.confirmation ? setChecking(true) : send()}>{buttonLabel ?? row.title}</button>;
}

export function SeatAction(props: ActionProps) {
  const { row, busy, display, submit, upload } = props;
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
      <SchemaForm registration={row} participants={display.participants} upload={upload}
        submit={command => submit({ ...row.command, ...command })} />
    </fieldset>
  </details>;
}
