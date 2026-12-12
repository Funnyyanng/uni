// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DelaApi } from '../../../shared/api';
import type { ExecutionJob } from '../../../shared/jobs';
import { shanghaiDate, addDays } from '../../../shared/life';
import { TodayView } from './TodayView';
const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  openTodo: vi.fn(),
  refreshJobs: vi.fn(),
  getTodos: vi.fn(),
  getLife: vi.fn(),
  getSchedule: vi.fn(),
  save: vi.fn(),
  occurrence: vi.fn(),
  jobs: [] as ExecutionJob[],
}));
vi.mock('../../navigation/view', () => ({ useNavigationStore: { getState: () => mocks } }));
vi.mock('../jobs/store', () => ({
  useJobs: () => ({ jobs: mocks.jobs, error: null, refresh: mocks.refreshJobs }),
}));
vi.mock('../jobs/JobCard', () => ({
  JobCard: ({ job }: { job: ExecutionJob }) => <article data-job={job.id}>{job.title}</article>,
}));
let host: HTMLDivElement, root: Root;
let todoListener: () => void;
const todo = {
  id: 'personal:one',
  source: 'personal',
  title: '买书',
  status: 'pending',
  dueAt: null,
  createdAt: '2026-10-01T00:00:00Z',
  readAt: null,
  notes: '',
  area: 'life',
};
beforeEach(async () => {
  vi.clearAllMocks();
  mocks.jobs = [];
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.getTodos.mockResolvedValue({
    items: [
      todo,
      {
        ...todo,
        id: 'canvas:1',
        source: 'canvas',
        title: '课程作业',
        status: 'resubmit',
        courseName: '密码学',
      },
    ],
    error: null,
  });
  mocks.getLife.mockResolvedValue({ occurrences: [] });
  mocks.getSchedule.mockResolvedValue({
    items: [
      {
        id: 'ddl',
        todoId: 'canvas:1',
        source: 'deadline',
        title: '课程作业截止',
        startAt: `${shanghaiDate()}T23:59:00+08:00`,
        endAt: `${shanghaiDate()}T23:59:00+08:00`,
      },
    ],
    coverage: { warnings: [] },
  });
  mocks.save.mockResolvedValue({});
  Object.defineProperty(window, 'dela', {
    configurable: true,
    value: {
      todo: {
        getState: mocks.getTodos,
        save: mocks.save,
        onUpdate: (fn: () => void) => {
          todoListener = fn;
          return () => {};
        },
      },
      life: { getState: mocks.getLife, saveOccurrence: mocks.occurrence, onUpdate: () => () => {} },
      timetable: { querySchedule: mocks.getSchedule, onUpdate: () => () => {} },
    } as unknown as DelaApi,
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<TodayView />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
it('uses shared pending items, gives actions without a chat redirect, and displays DDL as a point', async () => {
  expect(host.textContent).toContain('课程作业');
  expect(host.textContent).toContain('优先事项');
  expect(host.textContent).toContain('23:59');
  expect(host.textContent).not.toContain('23:29');
  const complete = host.querySelector<HTMLButtonElement>('[aria-label="完成 买书"]')!;
  expect(host.querySelector('[aria-label="完成 课程作业"]')).toBeNull();
  await act(async () => complete.click());
  expect(mocks.save).toHaveBeenCalledWith({ id: 'personal:one', title: '买书', completed: true });
  mocks.getTodos.mockResolvedValue({ items: [{ ...todo, status: 'completed' }], error: null });
  await act(async () => todoListener());
  expect(host.querySelector('[aria-label="完成 买书"]')).toBeNull();
  expect(mocks.navigate).not.toHaveBeenCalled();
});
it('retains usable tasks when another data source fails and offers retry', async () => {
  mocks.getSchedule.mockRejectedValue(new Error('日历离线'));
  await act(async () => todoListener());
  expect(host.textContent).toContain('部分信息暂未核对');
  expect(host.textContent).toContain('日历离线');
  expect(host.querySelector('[aria-label="完成 买书"]')).not.toBeNull();
  expect(host.textContent).toContain('重新读取');
});

it("keeps yesterday's incomplete recurring item visible and completes only that instance", async () => {
  mocks.getLife.mockResolvedValue({
    occurrences: [
      {
        id: 'series:2026-10-29',
        todoId: 'series',
        date: '2026-10-29',
        title: '重复阅读',
        dueAt: '2026-10-29T12:00:00Z',
        completed: false,
      },
    ],
  });
  mocks.occurrence.mockResolvedValue(undefined);
  await act(async () => todoListener());
  const button = host.querySelector<HTMLButtonElement>('[aria-label="完成 重复阅读"]')!;
  expect(button).not.toBeNull();
  await act(async () => button.click());
  expect(mocks.occurrence).toHaveBeenCalledWith({
    todoId: 'series',
    date: '2026-10-29',
    completed: true,
  });
  expect(mocks.save).not.toHaveBeenCalled();
});

it('shows a completed practice group in recent results without requiring an extra exported file', async () => {
  mocks.jobs = [
    {
      id: 'practice',
      domain: 'learning',
      action: 'practice',
      projectId: 'semester',
      courseId: 7,
      title: '密码学仿射密码练习',
      status: 'completed',
      stage: '已保存',
      sessionId: null,
      result: '',
      error: null,
      question: null,
      files: [],
      resultRefs: [
        { kind: 'practice-group', courseId: 7, groupId: 'group', title: '打开练习（1 题）' },
      ],
      usage: null,
      sourceVersions: [],
      createdAt: 1,
      startedAt: 1,
      finishedAt: 2,
      updatedAt: 2,
      order: 1,
      awaitingResume: false,
    },
  ];
  await act(async () => root.render(<TodayView />));
  expect(host.querySelectorAll('[data-job="practice"]')).toHaveLength(1);
  expect(host.textContent).toContain('密码学仿射密码练习');
  const knowledge: ExecutionJob = {
    ...mocks.jobs[0]!,
    id: 'old',
    action: 'knowledge',
    title: '知识库',
    resultRefs: [{ kind: 'course-knowledge', courseId: 7, title: '打开课程知识库' }],
  };
  mocks.jobs.push(knowledge, { ...knowledge, id: 'new', updatedAt: 5 });
  await act(async () => root.render(<TodayView />));
  expect(
    [...host.querySelectorAll('article[data-job]')].map((item) => item.getAttribute('data-job')),
  ).toEqual(['new', 'practice']);
});

it('opens the specific Canvas assignment from the priority list and its schedule deadline', async () => {
  const priority = [...host.querySelectorAll('button')].find(
    (item) => item.textContent?.startsWith('课程作业') && item.textContent !== '课程作业截止',
  )!;
  const event = [...host.querySelectorAll('button')].find(
    (item) => item.textContent === '课程作业截止',
  )!;
  await act(async () => {
    priority.click();
    event.click();
  });
  expect(mocks.openTodo.mock.calls).toEqual([['canvas:1'], ['canvas:1']]);
});

it('switches days from the same weekly snapshot and keeps the priority list independent', async () => {
  const tomorrow = addDays(shanghaiDate(), 1);
  mocks.getSchedule.mockResolvedValue({
    items: [
      {
        id: 1,
        source: 'course',
        title: '明日课程',
        startAt: `${tomorrow}T09:00:00+08:00`,
        endAt: `${tomorrow}T10:00:00+08:00`,
      },
      {
        id: 2,
        source: 'event',
        title: '午夜结束',
        startAt: `${shanghaiDate()}T23:00:00+08:00`,
        endAt: `${tomorrow}T00:00:00+08:00`,
      },
    ],
    coverage: { warnings: [] },
  });
  await act(async () => todoListener());
  const before = mocks.getSchedule.mock.calls.length;
  expect(host.textContent).toContain('午夜结束');
  await act(async () =>
    host.querySelector<HTMLButtonElement>(`[aria-label^="${tomorrow}"]`)!.click(),
  );
  expect(host.textContent).not.toContain('午夜结束');
  expect(host.textContent).toContain('明日课程');
  expect(mocks.getSchedule.mock.calls.length).toBe(before);
  expect(host.textContent).toContain('买书');
  await act(async () =>
    [...host.querySelectorAll('button')].find((button) => button.textContent === '已逾期')!.click(),
  );
  expect(host.textContent).not.toContain('买书');
  expect(host.textContent).toContain('明日课程');
});
