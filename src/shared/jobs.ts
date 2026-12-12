import type { ContextUsageView } from './session';
import type { LearningScope } from './learning-scope';

export interface JobInput {
  domain: 'learning' | 'project';
  projectId: string;
  title: string;
  action: string;
  objectKey?: string;
  prompt?: string;
  courseId?: number;
  targetId?: string;
  sourceIds?: string[];
  paths?: string[];
  assignmentId?: number;
  scope?: LearningScope;
  practiceCount?: number;
  knowledgeVisual?: boolean;
  mineruRevision?: string;
}
export type JobStatus =
  | 'queued'
  | 'running'
  | 'needs_input'
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'interrupted'
  | 'skipped';
export interface ExecutionJob {
  id: string;
  domain: JobInput['domain'];
  projectId: string;
  courseId?: number;
  courseName?: string;
  title: string;
  action: string;
  status: JobStatus;
  stage: string;
  sessionId: string | null;
  result: string;
  error: string | null;
  question: string | null;
  requiresScopeConfirmation?: boolean;
  files: { path: string; title: string }[];
  resultRefs?: (
    | { kind: 'practice-group'; courseId: number; groupId: string; title: string }
    | { kind: 'course-knowledge'; courseId: number; title: string }
  )[];
  usage: ContextUsageView | null;
  sourceVersions: { sourceId: string; version: string }[];
  outputDirectory?: string;
  remoteId?: string;
  remoteLabel?: string;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  updatedAt: number;
  order: number;
  awaitingResume: boolean;
}
export interface JobState {
  jobs: ExecutionJob[];
}
export interface JobsApi {
  getState(): Promise<JobState>;
  enqueue(input: JobInput): Promise<ExecutionJob>;
  cancel(id: string): Promise<JobState>;
  resume(id: string, response?: string): Promise<JobState>;
  reorder(ids: string[]): Promise<JobState>;
  locateRemoteFile(id: string, path: string): Promise<string>;
  onUpdate(listener: (state: JobState) => void): () => void;
}
