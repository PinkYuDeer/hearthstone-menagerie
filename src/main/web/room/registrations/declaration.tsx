import { Entry } from './entry';
import { measurements, requiredLabels, summaryOf } from './labels';
import type { RegistrationProps } from './types';

export function Declaration(props: RegistrationProps) {
  const row = props.registration;
  const current = summaryOf(measurements(row, props.display, 2));
  const fields = row.command && !current ? requiredLabels(row.form).slice(0, 3).join('、') : '';
  const teaser = current ? `声明内容：${current}` : fields ? `需填写：${fields}` : undefined;
  return <Entry {...props} category="技能声明" teaser={teaser} />;
}
