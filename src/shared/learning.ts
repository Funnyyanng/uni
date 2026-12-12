import type { CourseAnswer, CourseCitation, CourseConcept } from './course-knowledge';
import type { LearningScope, LearningScopeOutline } from './learning-scope';

export interface LearningSource {
  sourceId: string;
  title: string;
  kind: string;
  localPath: string | null;
  version: string;
  revision: string;
  origin?: 'canvas' | 'wechat' | 'local';
  provenance?: string;
  notice?: string;
  warning?: string;
}

export interface LearningCourse {
  id: number;
  name: string;
  projectId: string;
  directory: string;
  workingDirectory: string;
  sources: LearningSource[];
}

export interface LearningArtifact {
  id: string;
  path: string;
  revision: string | null;
  description: string;
}

export interface LearningTask {
  id: string;
  courseId: number;
  title: string;
  assignmentSourceId?: string;
  assignmentSourceVersion?: string | null;
  dueAt: string | null;
  status: 'draft' | 'checked';
  requirements: {
    id: string;
    text: string;
    status: 'open' | 'met';
    deliverableIds: string[];
    evidenceIds: string[];
  }[];
  deliverables: LearningArtifact[];
  evidence: LearningArtifact[];
  findings: { id: string; text: string; status: 'open' | 'closed' }[];
  checks: {
    kind: 'requirements' | 'sources' | 'calculations';
    status: 'passed' | 'not_applicable';
    description: string;
  }[];
  updatedAt: string;
  checkedAt: string | null;
  warnings: string[];
}

export interface LearningNote {
  id: string;
  courseId: number;
  title: string;
  path: string;
  revision: string;
  coveredSources: { sourceId: string; version: string }[];
  coveredScopes?: LearningScope[];
  coverageStatus?: 'recorded' | 'unknown';
  updatedAt: string;
  warnings: string[];
}

export interface LearningPracticeAttempt {
  id: string;
  response: string;
  outcome?: 'again' | 'hard' | 'good';
  errorCause: string;
  createdAt: string;
  revision?: string | null;
  kind?: 'response';
}

export interface LearningPracticeVersion {
  revision: string;
  prompt: string;
  answer: string;
  knowledge: string;
  strategy: string;
  pitfalls: string;
  sourceIds: string[];
  scope?: LearningScope;
  origin: 'teacher' | 'generated' | 'legacy';
  verification: 'supported' | 'needs_check';
  verificationEvidence: string;
  createdAt: string;
}

export type LearningSelfRating = 'understood' | 'question' | 'retry';

export interface LearningSelfReview {
  id: string;
  kind: 'self_review';
  revision: string | null;
  rating?: LearningSelfRating;
  errorCause: string;
  createdAt: string;
}

export interface LearningPracticeCard {
  id: string;
  courseId: number;
  prompt: string;
  answer: string;
  sourceIds: string[];
  knowledge?: string;
  strategy?: string;
  pitfalls?: string;
  groupId?: string;
  itemKey?: string;
  origin?: 'teacher' | 'generated' | 'legacy';
  verification?: 'supported' | 'needs_check';
  verificationEvidence?: string;
  scope?: LearningScope;
  revision?: string;
  versions?: LearningPracticeVersion[];
  selfReviews?: LearningSelfReview[];
  favorite?: boolean;
  difficult?: boolean;
  warnings?: string[];
  dueAt: string;
  intervalDays: number;
  successfulAttempts: number;
  attempts: LearningPracticeAttempt[];
  updatedAt: string;
}

export type LearningPracticeSummary = Pick<
  LearningPracticeCard,
  | 'id'
  | 'courseId'
  | 'prompt'
  | 'sourceIds'
  | 'scope'
  | 'groupId'
  | 'itemKey'
  | 'origin'
  | 'verification'
  | 'revision'
  | 'favorite'
  | 'difficult'
  | 'dueAt'
  | 'updatedAt'
  | 'warnings'
> & { attemptCount: number; selfReviewCount: number; versionCount: number };

export interface PracticeAttemptInput {
  cardId: string;
  expectedUpdatedAt?: string;
  response: string;
  outcome: NonNullable<LearningPracticeAttempt['outcome']>;
  errorCause?: string;
  scheduleNext?: boolean;
}

export interface LearningPage<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
}

export interface LearningQuery {
  courseId: number;
  offset?: number;
  limit?: number;
  query?: string;
}

export interface LearningPracticeQuery extends LearningQuery {
  groupId?: string;
  sourceId?: string;
  scope?: LearningScope;
  favorite?: boolean;
  difficult?: boolean;
  hasHistory?: boolean;
  dueBefore?: string;
}

export interface LearningSelfReviewInput {
  cardId: string;
  expectedRevision?: string;
  rating?: LearningSelfRating;
  response?: string;
  errorCause?: string;
  favorite?: boolean;
  difficult?: boolean;
}

export interface LearningPracticeFlagsInput {
  cardId: string;
  favorite?: boolean;
  difficult?: boolean;
}

export interface LearningUpdate {
  kind: 'note' | 'practice' | 'task' | 'sources';
  id?: string;
}

export interface LearningState {
  root: string | null;
  syncedAt: string | null;
  courses: LearningCourse[];
  tasks: LearningTask[];
  notes: LearningNote[];
  practice: LearningPracticeCard[];
  warnings: string[];
  syncHistory?: {
    syncedAt: string;
    unavailable: string[];
    conflicts: string[];
    failed: string[];
  };
}

export interface LearningApi {
  explainPassage(input: { title: string; pages: number[]; text: string }): Promise<string>;
  askCourse(input: {
    courseId: number;
    question: string;
    searchOnly?: boolean;
    includeVisual?: boolean;
  }): Promise<CourseAnswer>;
  resolveCitation(
    input: Pick<CourseCitation, 'sourceId' | 'revision'> & { courseId: number },
  ): Promise<{ path: string; projectId: string }>;
  listConcepts(courseId: number): Promise<CourseConcept[]>;
  openCloudDrive(): Promise<void>;
  getState(options?: { includePractice?: boolean }): Promise<LearningState>;
  queryNotes(input: LearningQuery): Promise<LearningPage<LearningNote>>;
  queryPractice(input: LearningPracticeQuery): Promise<LearningPage<LearningPracticeSummary>>;
  getPractice(id: string): Promise<LearningPracticeCard>;
  inspectScopeItem(input: {
    courseId: number;
    kind: 'source' | 'note';
    id: string;
  }): Promise<LearningScopeOutline>;
  inspectNote(input: { courseId: number; path: string }): Promise<{
    path: string;
    exists: boolean;
    revision: string | null;
    bytes: number;
    versions: { revision: string; savedAt: string; summary: string }[];
  }>;
  readNoteVersion(input: { courseId: number; path: string; revision?: string }): Promise<{
    path: string;
    revision: string;
    text: string;
    current: boolean;
    savedAt?: string;
    summary?: string;
  }>;
  restoreNote(input: {
    courseId: number;
    path: string;
    revision: string;
    expectedRevision: string;
  }): Promise<{ path: string; revision: string; restored: boolean }>;
  saveSelfReview(input: LearningSelfReviewInput): Promise<LearningPracticeCard>;
  setPracticeFlags(input: LearningPracticeFlagsInput): Promise<LearningPracticeCard>;
  onUpdate(listener: (event: LearningUpdate) => void): () => void;
  submitPracticeAttempt(input: PracticeAttemptInput): Promise<LearningState>;
}
