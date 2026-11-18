import type { PageForm } from '../types';
import { Entry } from './entry';
import type { RegistrationProps } from './types';

function attachmentField(schema?: PageForm): PageForm | undefined {
  if (!schema || schema.widget === 'attachments') return schema;
  for (const child of Object.values(schema.properties ?? {})) {
    const found = attachmentField(child);
    if (found) return found;
  }
  return attachmentField(schema.items);
}

export function Execution(props: RegistrationProps) {
  const row = props.registration;
  const files = attachmentField(row.form);
  const advice = files && row.command ? `选择与本项执行相关的截图${files.maxItems ? `，最多 ${files.maxItems} 张` : ''}。` : undefined;
  return <Entry {...props} category={files ? '执行凭证' : '通知与回执'} teaser={row.form?.description} advice={advice} />;
}
