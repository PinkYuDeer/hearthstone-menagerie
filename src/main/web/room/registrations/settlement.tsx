import { Entry } from './entry';
import { measurements, summaryOf } from './labels';
import type { RegistrationProps } from './types';

export function Settlement(props: RegistrationProps) {
  const row = props.registration;
  const current = summaryOf(measurements(row, props.display, 2));
  const teaser = current ? `已登记：${current}` : row.confirmation;
  return <Entry {...props} category={row.confirmation ? '结算选择' : '积分结算'} teaser={teaser} />;
}
