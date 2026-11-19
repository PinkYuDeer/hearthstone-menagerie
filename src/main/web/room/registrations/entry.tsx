import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { SchemaForm } from '../components/schema-form';
import { registrationAnchor } from './anchor';
import { measurements, subjectLabel } from './labels';
import { statuses } from './types';
import type { RegistrationProps } from './types';

interface EntryProps extends RegistrationProps {
  category: string;
  teaser?: string;
  advice?: string;
}

export function Entry({ registration: row, display, submit, upload, focusRow, category, teaser, advice }: EntryProps) {
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const [visited, setVisited] = useState(false);
  const subject = subjectLabel(display, row.subject);
  useLayoutEffect(() => {
    if (!focusRow || focusRow.id !== row.id || !details.current) return;
    details.current.open = true;
    setVisited(true);
    summary.current?.focus({ preventScroll: true });
    summary.current?.scrollIntoView?.({ block: 'nearest' });
  }, [focusRow, row.id]);
  const read = visited && !row.command ? measurements(row, display) : [];
  return <details ref={details} id={registrationAnchor(row.id)} class={`reg-card reg-${row.kind}`} data-status={row.status}
    onToggle={event => {
      if (event.currentTarget.open) setVisited(true);
    }}>
    <summary ref={summary}>
      <span class="reg-line">
        <span class="reg-category">{category}</span>
        <strong class="reg-title">{row.title}</strong>
        <span class="reg-status">{statuses[row.status]}</span>
      </span>
      {subject && <span class="reg-subject">{subject}</span>}
      {teaser && <span class="reg-teaser">{teaser}</span>}
      {row.blocking && <span class="reg-blocking">推进条件：{row.blocking}</span>}
    </summary>
    {visited && <div class="reg-body">
      {advice && <p class="reg-advice">{advice}</p>}
      {row.command ? <SchemaForm registration={row} participants={display.participants} submit={submit} upload={upload} /> : <>
        {row.form?.description && row.form.description !== teaser && <p>{row.form.description}</p>}
        {!!read.length && <dl class="reg-values">{read.map((item, i) =>
          <div key={i}><dt>{item.label}</dt><dd>{item.text}</dd></div>
        )}</dl>}
        <p class="reg-readonly">{row.status === 'waiting' ? '等待其他人处理，此视角无需提交。' : '此项仅供查看。'}</p>
      </>}
    </div>}
  </details>;
}
