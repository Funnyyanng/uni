// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ExecutionJob, JobState } from '../../../shared/jobs';
import { TaskCenterView } from './TaskCenterView';
import { JobCard } from './JobCard';
import { initializeJobsMirror, useJobs } from './store';
const mocks = vi.hoisted(() => ({
  resume: vi.fn(),
  reorder: vi.fn(),
  openChat: vi.fn(),
  openDocument: vi.fn(),
  openPracticeGroup: vi.fn(),
}));
vi.mock('../../navigation/view', () => ({
  useNavigationStore: {
    getState: () => ({
      openProject: () => true,
      openDocument: mocks.openDocument,
      openChat: mocks.openChat,
      openPracticeGroup: mocks.openPracticeGroup,
    }),
  },
}));
vi.mock('../../content/chat/markdown', () => ({
  ChatMarkdown: ({ children }: { children: string }) => children,
}));
const base: ExecutionJob = {
  id: 'one',
  domain: 'learning',
  projectId: 'semester',
  courseId: 7,
  title: '密码学 EX4',
  action: 'assignment',
  status: 'queued',
  stage: '等待检查已有进度',
  sessionId: 'session',
  result: '',
  error: null,
  question: null,
  files: [],
  usage: null,
  sourceVersions: [],
  createdAt: 1,
  updatedAt: 1,
  startedAt: null,
  finishedAt: null,
  order: 1,
  awaitingResume: true,
};
let root: Root;
let host: HTMLDivElement;
let push: (state: JobState) => void;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useJobs.setState({ jobs: [], loading: true, error: null });
  window.dela = {
    jobs: {
      getState: async () => ({ jobs: [base] }),
      onUpdate: (fn: (state: JobState) => void) => {
        push = fn;
        return () => {};
      },
      resume: mocks.resume.mockResolvedValue({ jobs: [] }),
      reorder: mocks.reorder.mockResolvedValue({ jobs: [] }),
    },
  } as unknown as typeof window.dela;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
it('shows persisted waiting work on reopen and resumes only by explicit action', async () => {
  await act(async () => root.render(<TaskCenterView />));
  expect(host.textContent).toContain('等待你恢复');
  expect(mocks.resume).not.toHaveBeenCalled();
  await act(async () =>
    [...host.querySelectorAll('button')]
      .find((button) => button.textContent === '检查进度并继续')!
      .click(),
  );
  expect(mocks.resume).toHaveBeenCalledExactlyOnceWith('one');
  expect(mocks.openChat).not.toHaveBeenCalled();
  await act(async () =>
    push({
      jobs: [
        {
          ...base,
          status: 'completed',
          awaitingResume: false,
          files: [{ path: '/semester/密码学/答案.pdf', title: '答案' }],
        },
      ],
    }),
  );
  await act(async () =>
    [...host.querySelectorAll('button')]
      .find((button) => button.textContent === '打开：答案.pdf')!
      .click(),
  );
  expect(mocks.openDocument).toHaveBeenCalledWith('/semester/密码学/答案.pdf', { keep: true });
});
it('accepts missing information beside its task without navigating to chat', async () => {
  await act(async () => root.render(<TaskCenterView />));
  await act(async () =>
    push({
      jobs: [{ ...base, status: 'needs_input', awaitingResume: false, question: '请补充题目附件' }],
    }),
  );
  const button = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === '补充并继续',
  )!;
  expect(button.disabled).toBe(true);
  await act(async () => {
    const input = host.querySelector('textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      input,
      '附件在课程作业文件夹中',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(mocks.resume).toHaveBeenCalledExactlyOnceWith('one', '附件在课程作业文件夹中');
  expect(mocks.openChat).not.toHaveBeenCalled();
});
it('a delayed initial snapshot cannot hide a newer queue update', async () => {
  let initial!: (state: JobState) => void;
  window.dela!.jobs.getState = () =>
    new Promise((resolve) => {
      initial = resolve;
    });
  initializeJobsMirror();
  push({ jobs: [{ ...base, status: 'running', awaitingResume: false }] });
  initial({ jobs: [] });
  await Promise.resolve();
  expect(useJobs.getState().jobs[0]?.status).toBe('running');
});

it.each([false, true])(
  'uses the saved practice group instead of process files (compact=%s)',
  async (compact) => {
    const practice: ExecutionJob = {
      ...base,
      action: 'practice',
      status: 'completed',
      awaitingResume: false,
      files: [
        { path: '/private/work/practice-group.json', title: '过程记录' },
        { path: '/semester/密码学/旧版解析.md', title: '旧版解析' },
      ],
      resultRefs: [
        { kind: 'practice-group', courseId: 7, groupId: 'group-one', title: '打开练习（1 题）' },
      ],
    };
    await act(async () => root.render(<JobCard job={practice} compact={compact} />));
    expect(host.textContent).not.toContain('practice-group.json');
    expect(host.textContent).not.toContain('旧版解析.md');
    const groupButton = [...host.querySelectorAll('button')].find(
      (button) => button.textContent === '打开练习（1 题）',
    )!;
    await act(async () => groupButton.click());
    expect(mocks.openPracticeGroup).toHaveBeenCalledExactlyOnceWith(7, 'group-one');
    expect(mocks.openDocument).not.toHaveBeenCalled();

    await act(async () =>
      root.render(<JobCard job={{ ...practice, resultRefs: [] }} compact={compact} />),
    );
    expect(host.textContent).toContain('打开：旧版解析.md');
    await act(async () =>
      root.render(<JobCard job={{ ...practice, action: 'notes' }} compact={compact} />),
    );
    expect(host.textContent).toContain('打开：旧版解析.md');
  },
);

it('surfaces tasks awaiting recovery separately from active runs, and filters by file name', async () => {
  await act(async () => root.render(<TaskCenterView />));
  await act(async () =>
    push({
      jobs: [
        base,
        { ...base, id: 'two', title: '运行中作业', status: 'running', awaitingResume: false },
        {
          ...base,
          id: 'three',
          title: '财务作业',
          status: 'completed',
          awaitingResume: false,
          files: [{ path: '/work/资本结构.pdf', title: '答案' }],
        },
      ],
    }),
  );
  const filter = async (label: string) =>
    act(async () =>
      [...host.querySelectorAll('button')]
        .find((button) => button.textContent?.startsWith(label))!
        .click(),
    );
  await filter('需要处理');
  expect(host.textContent).toContain('密码学 EX4');
  expect(host.textContent).not.toContain('运行中作业');
  await filter('全部');
  const input = host.querySelector('input[type=search]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      '资本结构',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.textContent).toContain('财务作业');
  expect(host.textContent).not.toContain('密码学 EX4');
});

it('远端成果按源项目打开，项目切换连接后不会误开同名路径', async () => {
  const projectId = '11111111-1111-4111-8111-111111111111';
  const locate = vi.fn().mockResolvedValue('/srv/demo/results.md');
  window.dela!.jobs.locateRemoteFile = locate;
  await act(async () =>
    root.render(
      <JobCard
        job={{
          ...base,
          domain: 'project',
          status: 'completed',
          projectId,
          remoteId: 'gpu',
          remoteLabel: '实验机',
          outputDirectory: '/srv/demo',
          files: [{ path: '/srv/demo/results.md', title: '结果' }],
        }}
      />,
    ),
  );
  const open = host.querySelector('button[title="/srv/demo/results.md"]') as HTMLButtonElement;
  await act(async () => open.click());
  expect(mocks.openDocument).toHaveBeenCalledWith(`${projectId}:/srv/demo/results.md`, {
    keep: true,
  });
  expect(locate).toHaveBeenCalledWith(base.id, '/srv/demo/results.md');
  locate.mockRejectedValueOnce(new Error('连接已变化'));
  await act(async () => open.click());
  expect(mocks.openDocument).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain('连接已变化');
});
