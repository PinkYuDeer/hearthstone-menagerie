import { Entry } from './entry';
import { measurements, requiredLabels, summaryOf } from './labels';
import type { RegistrationProps } from './types';

export function BattleRecord(props: RegistrationProps) {
  const row = props.registration;
  const result = summaryOf(measurements(row, props.display, 3));
  const expected = !result && row.command ? requiredLabels(row.form).slice(0, 3).join('、') : '';
  const teaser = result || (expected ? `战报内容：${expected}` : undefined);
  return <Entry {...props} category={row.command ? '战斗登记' : '战斗记录'} teaser={teaser} />;
}
