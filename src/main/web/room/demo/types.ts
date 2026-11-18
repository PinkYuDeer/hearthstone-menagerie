import type { PageCommand, PageForm } from '../types';

export type DemoMode = 'player' | 'judge' | 'test' | 'auto';
export type DemoCommand = Pick<PageCommand, 'type' | 'payload'>;

/** Public lesson data, not the operator's session, raw automation plan, or engine room. */
export interface DemoControl {
  id: string;
  label: string;
  command: DemoCommand;
  form?: PageForm;
  confirmation?: string;
}

export interface DemoLessonView {
  mode: DemoMode | null;
  title: string;
  message: string;
  paused: boolean;
  controls: DemoControl[];
  nextInMs: number | null;
  focusId: string | null;
  graduated: boolean;
}
