import { Entry } from './entry';
import { measurements, requiredLabels, summaryOf } from './labels';
import type { RegistrationProps } from './types';

export function Review(props: RegistrationProps) {
  const row = props.registration;
  const details = row.form?.description || summaryOf(measurements(row, props.display, 2));
  const checks = row.command && !details ? requiredLabels(row.form).slice(0, 2).join('、') : '';
  const teaser = details || (checks ? `请核实：${checks}` : undefined);
  const advice = row.command && row.confirmation ? '核实后再确认。取消确认不会更改登记。' : undefined;
  return <Entry {...props} category="核对与裁定" teaser={teaser} advice={advice} />;
}
