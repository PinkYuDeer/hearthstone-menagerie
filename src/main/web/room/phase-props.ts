import type { PageCommand, PageDisplay, PageRegistration, PhaseControl } from './types';

export interface PhaseProps {
  isolated?: boolean;
  inRoomLayout?: boolean;
  display: PageDisplay;
  control: PhaseControl;
  registrations: PageRegistration[];
  busy: boolean;
  submit: (command: PageCommand) => Promise<void>;
  upload: (useId: string, files: File[]) => Promise<string[]>;
}
