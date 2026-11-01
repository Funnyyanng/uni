import type {
  LearningApi,
  PracticeAttemptInput,
  LearningQuery,
  LearningPracticeQuery,
  LearningSelfReviewInput,
  LearningPracticeFlagsInput,
  LearningUpdate,
} from '../shared/learning';
import { invoke, on } from './lib';

export const learning = {
  getState: (options?: { includePractice?: boolean }) => invoke('learning:get-state', options),
  queryNotes: (input: LearningQuery) => invoke('learning:query-notes', input),
  queryPractice: (input: LearningPracticeQuery) => invoke('learning:query-practice', input),
  getPractice: (id: string) => invoke('learning:get-practice', id),
  inspectScopeItem: (input: Parameters<LearningApi['inspectScopeItem']>[0]) =>
    invoke('learning:inspect-scope-item', input),
  inspectNote: (input: Parameters<LearningApi['inspectNote']>[0]) =>
    invoke('learning:inspect-note', input),
  readNoteVersion: (input: Parameters<LearningApi['readNoteVersion']>[0]) =>
    invoke('learning:read-note-version', input),
  restoreNote: (input: Parameters<LearningApi['restoreNote']>[0]) =>
    invoke('learning:restore-note', input),
  saveSelfReview: (input: LearningSelfReviewInput) => invoke('learning:save-self-review', input),
  setPracticeFlags: (input: LearningPracticeFlagsInput) =>
    invoke('learning:set-practice-flags', input),
  onUpdate: (listener: (event: LearningUpdate) => void) => on('learning:update', listener),
  submitPracticeAttempt: (input: PracticeAttemptInput) =>
    invoke('learning:submit-practice-attempt', input),
} satisfies LearningApi;
