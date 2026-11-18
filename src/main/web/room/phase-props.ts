import type { PageCommand, PageDisplay, PageRegistration, PhaseControl } from './types';

export interface PhaseProps {
  display: PageDisplay;
  control: PhaseControl;
  registrations: PageRegistration[];
  busy: boolean;
  submit: (command: PageCommand) => Promise<void>;
  upload: (useId: string, files: File[]) => Promise<string[]>;
}
