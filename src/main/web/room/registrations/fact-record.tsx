import { Entry } from './entry';
import { measurements, summaryOf } from './labels';
import type { RegistrationProps } from './types';

export function FactRecord(props: RegistrationProps) {
  const row = props.registration;
  const current = summaryOf(measurements(row, props.display, 2));
  const teaser = current ? `当前填写：${current}` : undefined;
  const category = !row.command ? '事实记录' : row.subject.participant ? '记名登记' : '事实登记';
  return <Entry {...props} category={category} teaser={teaser} />;
}
