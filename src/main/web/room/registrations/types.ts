import type { PageCommand, PageDisplay, PageRegistration } from '../types';

export interface RegistrationProps {
  registration: PageRegistration;
  display: PageDisplay;
  submit: (command: PageCommand) => Promise<void>;
  upload?: (useId: string, files: File[]) => Promise<string[]>;
  focusRow?: { id: string };
}

export interface RegistrationListProps extends Omit<RegistrationProps, 'registration'> {
  registrations: PageRegistration[];
}

export const statuses: Record<PageRegistration['status'], string> = {
  required: '必须做', available: '可以做', waiting: '等待处理', completed: '已完成',
};
