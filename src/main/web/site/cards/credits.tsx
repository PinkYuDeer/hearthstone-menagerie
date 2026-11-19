import { Fragment } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { useCatalog } from '../data/catalog';
import { confirmedName, people, type Person } from '../data/credits';
import { creditLabels, openCreditFeedback, type CreditField, type RevisionContext } from './credit-feedback';

interface CreditProps {
  person: Person | undefined;
  animalId: number;
  field: CreditField;
  revision?: RevisionContext;
}

export function FeedbackButton({ animalId, field, revision, currentCredit }: Omit<CreditProps, 'person'> & { currentCredit: string }) {
  const { roles } = useCatalog();
  const name = roles.find(role => role.id === animalId)?.name || '动物';
  function open(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    openCreditFeedback({ animalId, field, currentCredit, revision: field === 'revision' ? revision ?? {} : null,
      opener: event.currentTarget as HTMLElement });
  }
  return <button type="button" class="credit-feedback-button" data-credit-feedback={field} data-animal-id={animalId}
    aria-label={`反馈${name}的${creditLabels[field]}署名`} title="对细节有疑问？点击反馈" onClick={open}>
    <span aria-hidden="true">?</span>
  </button>;
}

/** Keep complete player IDs together; use a column only if the whole row cannot fit. */
function useInlineNames(multiple: boolean) {
  const credit = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = credit.current;
    const names = element?.querySelector<HTMLElement>('.animal-credit-names');
    if (!multiple || !element || !names || typeof ResizeObserver === 'undefined') return;
    const layout = () => {
      if (!names.clientWidth) return;
      const gap = parseFloat(getComputedStyle(names).columnGap) || 0;
      const items = [...names.children] as HTMLElement[];
      const width = items.reduce((sum, name) => sum + name.offsetWidth, 0) + gap * (items.length - 1);
      element.classList.toggle('is-inline', width <= names.clientWidth);
    };
    const resize = new ResizeObserver(layout);
    resize.observe(element);
    void document.fonts?.ready.then(layout);
    document.fonts?.addEventListener('loadingdone', layout);
    return () => {
      resize.disconnect();
      document.fonts?.removeEventListener('loadingdone', layout);
    };
  }, [multiple]);
  return credit;
}

/** Names link to profiles once confirmed; a recorded revision author stays plain text. */
export function CreditNames({ person, animalId, field, revision }: CreditProps) {
  const names = people(person);
  const confirmed = confirmedName(person) && !(field === 'revision' && person?.kind === 'record');
  const multiple = names.length > 1;
  const credit = useInlineNames(multiple);
  const links = names.map((name, index) => <Fragment key={name}>
    {index > 0 && ' '}
    {confirmed
      ? <a class="role-author" data-credit={field} href={`/p/${encodeURIComponent(name)}`} title={creditLabels[field]}>{name}</a>
      : <span class="role-author" data-credit={field}>{name}</span>}
  </Fragment>);
  return <span class={`animal-credit${multiple ? ' is-multiple' : ''}`} ref={credit}>
    {multiple ? <span class="animal-credit-names">{links}</span> : links}
    <FeedbackButton animalId={animalId} field={field} revision={revision} currentCredit={names.join('、')} />
  </span>;
}
