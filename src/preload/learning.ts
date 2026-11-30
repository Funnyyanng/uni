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
  askCourse: (input: Parameters<LearningApi['askCourse']>[0]) =>
    invoke('learning:ask-course', input),
  resolveCitation: (input: Parameters<LearningApi['resolveCitation']>[0]) =>
    invoke('learning:resolve-citation', input),
  listConcepts: (id: number) => invoke('learning:list-concepts', id),
  compileKnowledge: (input: Parameters<LearningApi['compileKnowledge']>[0]) =>
    invoke('learning:compile-knowledge', input),
  openCloudDrive: () => invoke('learning:open-cloud-drive'),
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
