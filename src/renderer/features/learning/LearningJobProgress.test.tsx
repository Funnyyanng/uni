// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ExecutionJob } from '../../../shared/jobs';
import { LearningJobProgress } from './LearningJobProgress';
const { jobs } = vi.hoisted(() => ({ jobs: [] as ExecutionJob[] }));
vi.mock('../jobs/store', () => ({
  useInitializeJobs: () => {},
  useJobs: (select: (state: { jobs: ExecutionJob[] }) => unknown) => select({ jobs }),
}));
vi.mock('../jobs/JobCard', () => ({
  jobLabels: { needs_input: '需要你补充', completed: '本轮处理结束' },
  JobCard: ({ job, compact }: { job: ExecutionJob; compact?: boolean }) => (
    <article data-compact={String(compact)}>
      <p>{job.question}</p>
      <textarea aria-label="补充信息" />
      <p>{job.result}</p>
    </article>
  ),
}));
let root: Root;
let host: HTMLDivElement;
function job(
  id: string,
  courseId: number,
  status: ExecutionJob['status'] = 'needs_input',
): ExecutionJob {
  return {
    id,
    courseId,
    status,
    domain: 'learning',
    action: 'notes',
    projectId: 'semester',
    title: `课程${courseId}笔记任务`,
    courseName: `课程${courseId}`,
    stage: '待确认',
    question: '请补充选定范围',
    result: '较长的处理详情',
    files: [],
    resultRefs: [],
    sourceVersions: [],
    usage: null,
    createdAt: 1,
    updatedAt: 1,
    order: 1,
    awaitingResume: false,
    sessionId: null,
    error: null,
    startedAt: 1,
    finishedAt: status === 'completed' ? 2 : null,
  };
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  jobs.splice(0, jobs.length, job('one', 1), job('two', 2), job('ended', 1, 'completed'));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
it('filters compact progress by current course and defers task details until explicitly expanded', async () => {
  await act(async () => root.render(<LearningJobProgress compact collapseDetails courseId={1} />));
  expect(host.textContent).toContain('课程1笔记任务');
  expect(host.textContent).not.toContain('课程2笔记任务');
  expect(host.textContent).toContain('需要你补充');
  expect(host.querySelector('textarea')).toBeNull();
  expect(host.querySelector('article')).toBeNull();
  const details = host.querySelector('details')!;
  expect(details.open).toBe(false);
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
  expect(host.querySelector('textarea')).not.toBeNull();
  expect(host.querySelector('article')!.getAttribute('data-compact')).toBe('true');
  await act(async () => {
    details.open = false;
    details.dispatchEvent(new Event('toggle'));
  });
  expect(host.querySelector('textarea')).not.toBeNull();
});
it('keeps assignment progress across courses and preserves the full noncompact presentation', async () => {
  await act(async () => root.render(<LearningJobProgress />));
  expect(host.querySelectorAll('article')).toHaveLength(3);
  expect(host.querySelector('article')!.getAttribute('data-compact')).toBe('false');
  expect(host.querySelector('details')).toBeNull();
});

it('counts the official practice group without counting redundant exports as additional results', async () => {
  const practice = {
    ...job('practice', 1, 'completed'),
    action: 'practice',
    files: [
      { path: '/work/practice.json', title: '过程记录' },
      { path: '/course/旧版解析.md', title: '旧版解析' },
    ],
    resultRefs: [
      { kind: 'practice-group' as const, courseId: 1, groupId: 'group', title: '打开练习（1 题）' },
    ],
  };
  jobs.splice(0, jobs.length, practice);
  await act(async () => root.render(<LearningJobProgress compact collapseDetails courseId={1} />));
  expect(host.querySelector('summary')!.textContent).toContain('1 项成果');
  expect(host.querySelector('summary')!.textContent).not.toContain('3 项成果');
  practice.action = 'notes';
  await act(async () => root.render(<LearningJobProgress compact collapseDetails courseId={1} />));
  expect(host.querySelector('summary')!.textContent).toContain('3 项成果');
});
