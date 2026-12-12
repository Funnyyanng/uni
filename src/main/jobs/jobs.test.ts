import { DatabaseSync } from 'node:sqlite';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import type { RunEvent, WorkspaceChat } from '../../shared/session';
const mock = vi.hoisted(() => ({
  db: null as unknown,
  ask: vi.fn(),
  location: vi.fn(),
  remote: vi.fn(),
  stat: vi.fn(),
  exec: vi.fn(),
  locate: vi.fn((_id: string, path: string) => path),
  cancel: vi.fn(),
  fresh: vi.fn(),
  validateScope: vi.fn(),
  records: vi.fn(),
  compile: vi.fn(),
  mineru: vi.fn(),
  notes: [] as unknown[],
  listeners: new Set<(event: RunEvent) => void>(),
}));
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn() },
}));
vi.mock('../database', () => ({ getDatabase: () => mock.db }));
vi.mock('../workspace/api', () => ({
  projectDirectory: () => '/project',
  projectLocation: mock.location,
}));
vi.mock('../remotes/api', () => ({
  remoteById: mock.remote,
  targetOf: (remote: unknown) => remote,
}));
vi.mock('../remotes/helper', () => ({
  helperSession: () => ({ stat: mock.stat, exec: mock.exec }),
}));
vi.mock('../learning', () => ({
  refreshLearningSources: async () => {},
  queryLearningRecords: mock.records,
  getLearningState: () => ({
    courses: [
      {
        id: 7,
        name: '密码学',
        projectId: '11111111-1111-4111-8111-111111111111',
        directory: '/project/课程',
        workingDirectory: '/work',
        sources: [],
      },
    ],
    tasks: [],
    notes: mock.notes,
  }),
}));
vi.mock('../learning/knowledge', () => ({
  compileCourseKnowledge: mock.compile,
  indexMineruPdf: mock.mineru,
}));
vi.mock('../learning/scope', () => ({ validateLearningScope: mock.validateScope }));
vi.mock('../canvas/local-sync', () => ({
  syncLocalCanvas: vi.fn(async () => ({ failed: [], conflicts: [] })),
}));
vi.mock('../context', () => ({ contextFor: () => '' }));
vi.mock('../todo', () => ({ refreshTodos: mock.fresh }));
vi.mock('../agent/session', () => ({
  askSession: mock.ask,
  cancelRun: mock.cancel,
  locateSessionFile: mock.locate,
  markManagedSession: vi.fn(),
  newSession: () => ({ sessionId: '22222222-2222-4222-8222-222222222222', configured: true }),
  openSession: () => ({ sessionId: '22222222-2222-4222-8222-222222222222', configured: true }),
  subscribeRunEvents: (fn: (event: RunEvent) => void) => {
    mock.listeners.add(fn);
    return () => mock.listeners.delete(fn);
  },
}));
let db: DatabaseSync;
let jobs: typeof import('./index');
const projectId = '11111111-1111-4111-8111-111111111111';
const input = {
  domain: 'project' as const,
  projectId,
  title: '检查成果',
  action: 'review',
  objectKey: 'one',
  prompt: '检查已有成果',
};
const result = {
  messages: [{ role: 'assistant', content: '本轮已完成' }],
  contextUsage: {
    tokens: 100,
    contextWindow: 1000,
    percent: 10,
    inputTokens: 50,
    outputTokens: 30,
    cachedTokens: 20,
  },
} as WorkspaceChat;
async function idle() {
  await vi.waitFor(() =>
    expect(jobs.getJobState().jobs.some((job) => job.status === 'running')).toBe(false),
  );
}
beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  mock.listeners.clear();
  db = new DatabaseSync(':memory:');
  mock.db = db;
  mock.location.mockReturnValue({ kind: 'local', path: '/project' });
  mock.remote.mockReturnValue({ id: 'gpu', label: '实验机', host: 'example.invalid', port: 22 });
  mock.stat.mockImplementation(async (paths: string[]) =>
    paths.map((path) => ({ path, exists: true, readable: true, directory: false })),
  );
  mock.exec.mockResolvedValue({ code: 0 });
  mock.ask.mockResolvedValue(result);
  mock.validateScope.mockResolvedValue({ valid: true });
  mock.records.mockReturnValue([]);
  mock.notes = [];
  mock.fresh.mockResolvedValue({
    connected: true,
    syncedAt: 'now',
    error: null,
    items: [{ source: 'canvas', courseId: 7, assignmentId: 4, status: 'pending' }],
    canvasCourses: [{ id: 7, syncedAt: 'now', error: null }],
  });
  jobs = await import('./index');
  jobs.initializeJobs();
});
afterEach(() => {
  jobs.shutdownJobs();
  db.close();
});
it('deduplicates an active object, queues serially and preserves results and actual usage', async () => {
  let finish!: (r: WorkspaceChat) => void;
  mock.ask.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const one = jobs.enqueueJob(input),
    duplicate = jobs.enqueueJob(input),
    two = jobs.enqueueJob({ ...input, objectKey: 'two' });
  expect(duplicate.id).toBe(one.id);
  expect(jobs.getJobState().jobs.find((job) => job.id === two.id)?.status).toBe('queued');
  expect(mock.ask).toHaveBeenCalledTimes(1);
  finish(result);
  await idle();
  expect(mock.ask).toHaveBeenCalledTimes(2);
  expect(jobs.getJobState().jobs.every((job) => job.status === 'completed')).toBe(true);
  expect(jobs.getJobState().jobs[0]?.usage?.cachedTokens).toBe(20);
});
it('recovers running jobs as interrupted and keeps queued tasks awaiting manual resume', async () => {
  mock.ask.mockReturnValue(new Promise(() => {}));
  const one = jobs.enqueueJob(input);
  jobs.enqueueJob({ ...input, objectKey: 'two' });
  jobs.shutdownJobs();
  vi.resetModules();
  jobs = await import('./index');
  jobs.initializeJobs();
  expect(jobs.getJobState().jobs.map((job) => [job.status, job.awaitingResume])).toEqual([
    ['interrupted', true],
    ['queued', true],
  ]);
  expect(mock.ask).toHaveBeenCalledTimes(1);
  mock.ask.mockResolvedValue(result);
  jobs.resumeJob(one.id);
  await idle();
  expect(jobs.getJobState().jobs[0]?.status).toBe('completed');
  expect(mock.ask.mock.calls.at(-1)?.[1].text).toContain('先检查已经生成的文件');
});
it('shows needs-input, continues other queued work and resumes the same session with the response', async () => {
  mock.ask.mockImplementationOnce(async () => {
    const job = jobs.getJobState().jobs[0]!;
    jobs.reportJobProgress({ jobId: job.id, stage: '核对要求', question: '报告使用哪组数据？' });
    return result;
  });
  const one = jobs.enqueueJob(input);
  jobs.enqueueJob({ ...input, objectKey: 'two' });
  await idle();
  expect(jobs.getJobState().jobs[0]?.status).toBe('needs_input');
  expect(jobs.getJobState().jobs[1]?.status).toBe('completed');
  expect(() => jobs.resumeJob(one.id)).toThrow('补充');
  jobs.resumeJob(one.id, '使用数据 A');
  await idle();
  expect(mock.ask.mock.calls.at(-1)?.[1].text).toContain('使用数据 A');
  expect(jobs.getJobState().jobs[0]?.status).toBe('completed');
});
it('honors explicit model failure events even when ask resolves', async () => {
  mock.ask.mockImplementationOnce(async () => {
    for (const listener of mock.listeners)
      listener({
        sessionId: '22222222-2222-4222-8222-222222222222',
        runId: 'run',
        status: 'failed',
      });
    return result;
  });
  jobs.enqueueJob(input);
  await idle();
  expect(jobs.getJobState().jobs[0]?.status).toBe('failed');
});
it('skips newly submitted Canvas homework and permits a fresh course when another failed', async () => {
  mock.fresh.mockResolvedValueOnce({
    connected: true,
    canvasCourses: [{ id: 7, syncedAt: 'now', error: null }],
    items: [{ source: 'canvas', courseId: 7, assignmentId: 4, status: 'submitted' }],
  });
  jobs.enqueueJob({
    domain: 'learning',
    projectId,
    title: 'EX4',
    action: 'assignment',
    courseId: 7,
    assignmentId: 4,
  });
  await idle();
  expect(jobs.getJobState().jobs[0]?.status).toBe('skipped');
  expect(mock.ask).not.toHaveBeenCalled();
  mock.fresh.mockResolvedValueOnce({
    connected: true,
    error: 'other course failed',
    canvasCourses: [{ id: 7, syncedAt: 'now', error: null }],
    items: [{ source: 'canvas', courseId: 7, assignmentId: 5, status: 'pending' }],
  });
  jobs.enqueueJob({
    domain: 'learning',
    projectId,
    title: 'EX5',
    action: 'assignment',
    courseId: 7,
    assignmentId: 5,
  });
  await idle();
  expect(mock.ask).toHaveBeenCalledOnce();
});
it('refuses stale Canvas status without starting the model', async () => {
  mock.fresh.mockResolvedValueOnce({
    connected: true,
    error: 'network',
    canvasCourses: [{ id: 7, syncedAt: 'old', error: 'network' }],
    items: [],
  });
  jobs.enqueueJob({
    domain: 'learning',
    projectId,
    title: 'EX4',
    action: 'assignment',
    courseId: 7,
    assignmentId: 4,
  });
  await idle();
  expect(jobs.getJobState().jobs[0]?.status).toBe('failed');
  expect(mock.ask).not.toHaveBeenCalled();
});
it('reorders only waiting jobs and cancelled work never runs', async () => {
  let finish!: (r: WorkspaceChat) => void;
  mock.ask.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  jobs.enqueueJob(input);
  const two = jobs.enqueueJob({ ...input, objectKey: 'two', prompt: 'two' }),
    three = jobs.enqueueJob({ ...input, objectKey: 'three', prompt: 'three' });
  jobs.reorderJobs([three.id, two.id]);
  jobs.cancelJob(two.id);
  finish(result);
  await idle();
  expect(mock.ask).toHaveBeenCalledTimes(2);
  expect(mock.ask.mock.calls[1]?.[1].text).toContain('three');
  expect(jobs.getJobState().jobs.find((job) => job.id === two.id)?.status).toBe('stopped');
});

it('after cancelling exit only new tasks run; interrupted and previously queued work wait for recovery', async () => {
  let finish!: (r: WorkspaceChat) => void;
  mock.ask.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = jobs.enqueueJob(input);
  const waiting = jobs.enqueueJob({ ...input, objectKey: 'waiting' });
  jobs.shutdownJobs();
  expect(jobs.getJobState().jobs.find((job) => job.id === first.id)?.status).toBe('interrupted');
  expect(jobs.getJobState().jobs.find((job) => job.id === waiting.id)?.awaitingResume).toBe(true);
  jobs.cancelJobsShutdown();
  const fresh = jobs.enqueueJob({ ...input, objectKey: 'fresh' });
  finish(result);
  await vi.waitFor(() =>
    expect(jobs.getJobState().jobs.find((job) => job.id === fresh.id)?.status).toBe('completed'),
  );
  expect(mock.ask).toHaveBeenCalledTimes(2);
  expect(jobs.getJobState().jobs.find((job) => job.id === first.id)?.status).toBe('interrupted');
  expect(jobs.getJobState().jobs.find((job) => job.id === waiting.id)?.status).toBe('queued');
  expect(jobs.getJobState().jobs.find((job) => job.id === fresh.id)?.status).toBe('completed');
});

it('does not expand a removed selection into a whole-course notes task', async () => {
  jobs.enqueueJob({
    domain: 'learning',
    projectId,
    courseId: 7,
    title: '原选课件',
    action: 'notes',
    sourceIds: ['local:removed'],
  });
  await idle();
  expect(jobs.getJobState().jobs[0]?.error).toContain('重新选择');
  expect(mock.ask).not.toHaveBeenCalled();
});

it('replays persisted terminal notifications on startup without changing their identity or running models', async () => {
  const done = jobs.enqueueJob(input);
  await idle();
  jobs.shutdownJobs();
  const saved = JSON.parse(
    (db.prepare('SELECT data FROM execution_jobs WHERE id=?').get(done.id) as { data: string })
      .data,
  );
  for (const [index, status] of ['failed', 'needs_input'].entries()) {
    const id = `33333333-3333-4333-8333-33333333333${index}`;
    db.prepare('INSERT INTO execution_jobs VALUES (?,?)').run(
      id,
      JSON.stringify({
        ...saved,
        id,
        status,
        question: status === 'needs_input' ? '补充要求' : null,
      }),
    );
  }
  vi.resetModules();
  jobs = await import('./index');
  const notify = vi.fn();
  jobs.initializeJobs({ onTerminal: notify });
  expect(notify).toHaveBeenCalledTimes(3);
  expect(notify.mock.calls.map(([job]) => job.status).sort()).toEqual([
    'completed',
    'failed',
    'needs_input',
  ]);
  expect(notify.mock.calls.find(([job]) => job.id === done.id)?.[0].finishedAt).toBe(
    saved.finishedAt,
  );
  expect(mock.ask).toHaveBeenCalledOnce();
  jobs.initializeJobs({ onTerminal: notify });
  expect(notify).toHaveBeenCalledTimes(3);
});

const practiceInput = {
  domain: 'learning' as const,
  projectId,
  courseId: 7,
  title: '所选范围练习',
  action: 'practice',
  practiceCount: 2,
  scope: {
    courseId: 7,
    items: [
      {
        kind: 'note' as const,
        id: 'note-one',
        title: '第一章',
        path: '/project/课程/学习笔记/第一章.md',
        version: 'a'.repeat(64),
        selection: { kind: 'sections' as const, sectionIds: ['section-1'] },
      },
      {
        kind: 'note' as const,
        id: 'note-two',
        title: '第二章',
        path: '/project/课程/学习笔记/第二章.md',
        version: 'b'.repeat(64),
        selection: { kind: 'pages' as const, ranges: [{ start: 2, end: 4 }] },
      },
    ],
  },
};

it('deduplicates selected ranges, validates before a model call, and opens a persisted practice group', async () => {
  let finish!: (r: WorkspaceChat) => void;
  mock.ask.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = jobs.enqueueJob(practiceInput);
  const duplicate = jobs.enqueueJob({
    ...practiceInput,
    scope: { ...practiceInput.scope, items: [...practiceInput.scope.items].reverse() },
  });
  expect(duplicate.id).toBe(first.id);
  await vi.waitFor(() => expect(mock.ask).toHaveBeenCalledOnce());
  expect(mock.validateScope).toHaveBeenCalledWith(practiceInput.scope);
  expect(mock.ask.mock.calls[0]?.[1].text).toContain(`groupId=${first.id}`);
  expect(mock.ask.mock.calls[0]?.[1].text).toContain('"start":2,"end":4');
  mock.records.mockReturnValue(
    [1, 2].map((n) => ({
      id: String(n),
      courseId: 7,
      groupId: first.id,
      knowledge: '概念',
      strategy: '方法',
      answer: '步骤',
      pitfalls: '条件',
      scope: practiceInput.scope,
    })),
  );
  finish(result);
  await idle();
  expect(jobs.getJobState().jobs[0]?.status).toBe('completed');
  expect(
    jobs.getJobState().jobs[0]?.resultRefs?.find((result) => result.kind === 'practice-group')
      ?.groupId,
  ).toBe(first.id);
  jobs.shutdownJobs();
  vi.resetModules();
  jobs = await import('./index');
  jobs.initializeJobs();
  expect(
    jobs.getJobState().jobs[0]?.resultRefs?.find((result) => result.kind === 'practice-group')
      ?.groupId,
  ).toBe(first.id);
});

it('does not spend model calls on changed source versions and lets other work continue', async () => {
  mock.validateScope.mockRejectedValueOnce(new Error('章节版本已变化'));
  const practice = jobs.enqueueJob(practiceInput);
  jobs.enqueueJob(input);
  await idle();
  const saved = jobs.getJobState().jobs.find((job) => job.id === practice.id);
  expect(saved?.status).toBe('needs_input');
  expect(saved?.question).toContain('章节版本已变化');
  expect(mock.ask).toHaveBeenCalledOnce();
  expect(mock.ask.mock.calls[0]?.[1].text).toContain('检查已有成果');
});

it('keeps partial practice groups reachable and retries under the same group identity', async () => {
  let firstId = '';
  mock.ask.mockImplementationOnce(async () => {
    firstId = jobs.getJobState().jobs[0]!.id;
    mock.records.mockReturnValue([{ id: 'one', courseId: 7, groupId: firstId }]);
    return result;
  });
  jobs.enqueueJob(practiceInput);
  await idle();
  expect(jobs.getJobState().jobs[0]?.status).toBe('failed');
  expect(
    jobs.getJobState().jobs[0]?.resultRefs?.find((result) => result.kind === 'practice-group')
      ?.groupId,
  ).toBe(firstId);
  mock.records.mockReturnValue(
    [1, 2].map((n) => ({
      id: String(n),
      courseId: 7,
      groupId: firstId,
      knowledge: '概念',
      strategy: '方法',
      answer: '步骤',
      pitfalls: '条件',
      scope: practiceInput.scope,
    })),
  );
  jobs.resumeJob(firstId);
  await idle();
  expect(jobs.getJobState().jobs[0]?.status).toBe('completed');
  expect(mock.ask.mock.calls.at(-1)?.[1].text).toContain(`groupId=${firstId}`);
});

it('recovers practice results saved before a thrown model error and after restart', async () => {
  mock.ask.mockImplementationOnce(async () => {
    const id = jobs.getJobState().jobs[0]!.id;
    mock.records.mockReturnValue([{ id: 'one', courseId: 7, groupId: id }]);
    throw new Error('connection interrupted');
  });
  const first = jobs.enqueueJob(practiceInput);
  await idle();
  expect(jobs.getJobState().jobs[0]?.status).toBe('failed');
  expect(
    jobs.getJobState().jobs[0]?.resultRefs?.find((result) => result.kind === 'practice-group')
      ?.groupId,
  ).toBe(first.id);
  jobs.shutdownJobs();
  const row = JSON.parse(
    (db.prepare('SELECT data FROM execution_jobs WHERE id=?').get(first.id) as { data: string })
      .data,
  );
  delete row.resultRefs;
  row.status = 'running';
  db.prepare('UPDATE execution_jobs SET data=? WHERE id=?').run(JSON.stringify(row), first.id);
  vi.resetModules();
  jobs = await import('./index');
  jobs.initializeJobs();
  expect(jobs.getJobState().jobs[0]?.status).toBe('interrupted');
  expect(
    jobs.getJobState().jobs[0]?.resultRefs?.find((result) => result.kind === 'practice-group')
      ?.groupId,
  ).toBe(first.id);
});

it('does not call out-of-scope questions complete just because the count is correct', async () => {
  mock.ask.mockImplementationOnce(async () => {
    const id = jobs.getJobState().jobs[0]!.id;
    mock.records.mockReturnValue(
      [1, 2].map((n) => ({
        id: String(n),
        courseId: 7,
        groupId: id,
        knowledge: '概念',
        strategy: '方法',
        pitfalls: '条件',
        scope: { ...practiceInput.scope, courseId: 8 },
      })),
    );
    return result;
  });
  jobs.enqueueJob(practiceInput);
  await idle();
  expect(jobs.getJobState().jobs[0]?.status).toBe('failed');
  expect(jobs.getJobState().jobs[0]?.error).toContain('超出所选范围');
});

it('opens an updated note selected by scope even without a legacy targetId', async () => {
  const item = practiceInput.scope.items[0]!;
  mock.notes = [
    {
      id: item.id,
      courseId: 7,
      title: item.title,
      path: item.path,
      coveredSources: [],
      coveredScopes: [],
    },
  ];
  jobs.enqueueJob({ ...practiceInput, action: 'notes', scope: { courseId: 7, items: [item] } });
  await idle();
  expect(jobs.getJobState().jobs[0]?.status).toBe('completed');
  expect(jobs.getJobState().jobs[0]?.files[0]?.path).toBe(item.path);
});

it('runs course compilation in the persistent queue and preserves partial results on retry', async () => {
  mock.compile
    .mockImplementationOnce(async (_input, options) => {
      options.onStage('核对第 1 / 2 组', '讲义.pdf');
      options.onUsage({ contextWindow: 32_000, tokens: null, percent: null, inputTokens: 120 });
      return {
        added: 1,
        reused: 0,
        published: 1,
        failures: ['第二份讲义缺少正文'],
        revisions: [{ sourceId: 'a', version: 'hash' }],
      };
    })
    .mockResolvedValueOnce({ added: 1, reused: 1, published: 2, failures: [], revisions: [] });
  const task = jobs.enqueueJob({
    domain: 'learning',
    projectId,
    courseId: 7,
    action: 'knowledge',
    title: '整理课程知识库',
    sourceIds: ['b', 'a'],
  });
  const repeated = jobs.enqueueJob({
    domain: 'learning',
    projectId,
    courseId: 7,
    action: 'knowledge',
    title: '整理课程知识库',
    sourceIds: ['a', 'b', 'a'],
  });
  expect(repeated.id).toBe(task.id);
  await idle();
  expect(jobs.getJobState().jobs[0]).toMatchObject({
    status: 'failed',
    error: '第二份讲义缺少正文',
    usage: { inputTokens: 120 },
    resultRefs: [{ kind: 'course-knowledge', courseId: 7 }],
  });
  jobs.resumeJob(task.id);
  await idle();
  expect(jobs.getJobState().jobs[0]).toMatchObject({
    status: 'completed',
    result: expect.stringContaining('复用 1 组'),
  });
  expect(mock.compile).toHaveBeenCalledTimes(2);
  expect(mock.ask).not.toHaveBeenCalled();
});

it('cancels the running course compilation without marking it completed', async () => {
  let signal: AbortSignal | undefined;
  mock.compile.mockImplementationOnce((_input, options) => {
    signal = options.signal;
    return new Promise((_, reject) => {
      signal!.addEventListener('abort', () => reject(signal!.reason), { once: true });
    });
  });
  const task = jobs.enqueueJob({
    domain: 'learning',
    projectId,
    courseId: 7,
    action: 'knowledge',
    title: '整理课程知识库',
    sourceIds: ['a'],
  });
  await vi.waitFor(() => expect(signal).toBeDefined());
  jobs.cancelJob(task.id);
  await idle();
  expect(signal!.aborted).toBe(true);
  expect(jobs.getJobState().jobs[0]?.status).toBe('stopped');
});
it('MinerU 仅处理用户确认的一份文件及版本，重复操作复用任务，不创建模型会话', async () => {
  const single = {
    domain: 'learning',
    projectId,
    title: '识别 PDF',
    action: 'mineru',
    courseId: 7,
    sourceIds: ['pdf'],
    mineruRevision: 'rev1',
  };
  expect(() => jobs.enqueueJob({ ...single, mineruRevision: undefined })).toThrow('重新选择');
  expect(() => jobs.enqueueJob({ ...single, sourceIds: ['pdf', 'other'] })).toThrow('重新选择');
  mock.mineru.mockResolvedValueOnce(3);
  const first = jobs.enqueueJob(single);
  expect(jobs.enqueueJob(single).id).toBe(first.id);
  await idle();
  expect(mock.mineru).toHaveBeenCalledWith(
    expect.objectContaining({ id: 7 }),
    'pdf',
    'rev1',
    expect.any(AbortSignal),
  );
  expect(mock.mineru).toHaveBeenCalledTimes(1);
  expect(mock.ask).not.toHaveBeenCalled();
  expect(jobs.getJobState().jobs[0]).toMatchObject({
    status: 'completed',
    sourceVersions: [{ sourceId: 'pdf', version: 'rev1' }],
    resultRefs: [{ kind: 'course-knowledge', courseId: 7 }],
  });
});

const sshLocation = { kind: 'remote', remoteId: 'gpu', path: '/srv/same' };
const sessionId = '22222222-2222-4222-8222-222222222222';

it('远程任务绑定项目、会话和连接，登记经远端核验的成果，不查询本机同名路径', async () => {
  mock.location.mockReturnValue(sshLocation);
  let finish!: (reply: WorkspaceChat) => void;
  mock.ask.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const remoteInput = { ...input, action: 'remote', prompt: '验证修复并生成报告' };
  const job = jobs.enqueueJob(remoteInput);
  expect(job).toMatchObject({
    remoteId: 'gpu',
    remoteLabel: '实验机',
    outputDirectory: '/srv/same',
  });
  expect(job).not.toHaveProperty('remoteDigest');
  expect(jobs.enqueueJob(remoteInput).id).toBe(job.id);
  expect(mock.ask.mock.calls[0]?.[1].text).toContain('当前远程项目目录 /srv/same');
  const { remoteProgressTool } = await import('../agent/remote-progress');
  const progress = {
    jobId: job.id,
    stage: '检查报告',
    files: [{ path: 'build/检查结果.md', title: '报告' }],
  };
  const report = (id: string, path: string) =>
    remoteProgressTool(id).execute(
      'progress',
      { ...progress, files: [{ path, title: '报告' }] },
      undefined,
      undefined,
      {} as never,
    );
  expect(() => jobs.reportJobProgress(progress)).toThrow('远端会话');
  await expect(report('other', 'abc')).rejects.toThrow('当前远端会话');
  await expect(report(sessionId, '../outside')).rejects.toThrow('项目目录内');
  await expect(report(sessionId, '/srv/same2/other')).rejects.toThrow('项目目录内');
  expect(mock.stat).not.toHaveBeenCalled();
  mock.stat.mockResolvedValueOnce([{ exists: false }]);
  await expect(report(sessionId, 'missing')).rejects.toThrow('不存在');
  mock.exec.mockResolvedValueOnce({ code: 1 });
  await expect(report(sessionId, 'symlink')).rejects.toThrow('符号链接');
  await expect(report(sessionId, 'build/检查结果.md')).resolves.toMatchObject({
    details: { saved: true },
  });
  expect(mock.stat).toHaveBeenLastCalledWith(['/srv/same/build/检查结果.md'], undefined);
  finish(result);
  await idle();
  expect(jobs.getJobState().jobs[0]).toMatchObject({
    status: 'completed',
    files: [{ path: '/srv/same/build/检查结果.md', title: '报告' }],
  });
  expect(mock.locate).not.toHaveBeenCalled();
  await expect(report(sessionId, 'changed')).rejects.toThrow('当前远端会话');
  const path = '/srv/same/build/检查结果.md';
  expect(mock.stat).toHaveBeenLastCalledWith([path], expect.any(AbortSignal));
  await expect(jobs.locateRemoteJobFile(job.id, path)).resolves.toBe(path);
  await expect(jobs.locateRemoteJobFile(job.id, '/srv/same/private')).rejects.toThrow('未登记');
  mock.remote.mockReturnValue({ host: 'different.invalid', port: 22, label: '实验机' });
  const statCalls = mock.stat.mock.calls.length;
  await expect(jobs.locateRemoteJobFile(job.id, path)).rejects.toThrow('连接已变化');
  expect(mock.stat).toHaveBeenCalledTimes(statCalls);
});

it('等待队列和恢复入口都拒绝同路径更换主机、改目录或远程切换为本机', async () => {
  mock.location.mockReturnValue(sshLocation);
  let finish!: (reply: WorkspaceChat) => void;
  mock.ask.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = jobs.enqueueJob(input);
  const second = jobs.enqueueJob({ ...input, objectKey: 'two' });
  jobs.cancelJob(first.id);
  mock.remote.mockReturnValue({ host: 'different.invalid', label: '实验机', port: 22 });
  finish(result);
  await vi.waitFor(() =>
    expect(jobs.getJobState().jobs.find((job) => job.id === second.id)?.status).toBe('failed'),
  );
  expect(mock.ask).toHaveBeenCalledTimes(1);
  expect(jobs.getJobState().jobs.find((job) => job.id === second.id)).toMatchObject({
    status: 'failed',
    error: expect.stringContaining('连接已变化'),
  });
  expect(() => jobs.resumeJob(first.id)).toThrow('连接已变化');
  mock.remote.mockReturnValue({ host: 'example.invalid', label: '新名称', port: 22 });
  for (const next of [
    { ...sshLocation, remoteId: 'other' },
    { ...sshLocation, path: '/srv/new' },
    { kind: 'local', path: '/srv/same' },
  ]) {
    mock.location.mockReturnValue(next);
    expect(() => jobs.resumeJob(first.id)).toThrow('连接已变化');
  }
  mock.location.mockReturnValue(sshLocation);
  jobs.resumeJob(first.id);
  await idle();
  expect(mock.ask).toHaveBeenCalledTimes(2);
});

it('核验期间停止任务，迟到的远程成果不能重新写回', async () => {
  mock.location.mockReturnValue(sshLocation);
  let finish!: (reply: WorkspaceChat) => void;
  mock.ask.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const job = jobs.enqueueJob(input);
  mock.exec.mockImplementationOnce(async () => {
    jobs.cancelJob(job.id);
    return { code: 0 };
  });
  await expect(
    jobs.reportRemoteJobProgress(sessionId, {
      jobId: job.id,
      stage: 'late',
      files: [{ title: '结果', path: 'result.md' }],
    }),
  ).rejects.toThrow('当前远端会话');
  finish(result);
  await idle();
  expect(jobs.getJobState().jobs[0]).toMatchObject({ status: 'stopped', files: [] });
});

it.each(['removed', 'cancelled', 'moved'] as const)(
  '恢复后复核旧成果，处理 %s',
  async (scenario) => {
    mock.location.mockReturnValue(sshLocation);
    mock.ask.mockImplementationOnce(async () => {
      const job = jobs.getJobState().jobs[0]!;
      await jobs.reportRemoteJobProgress(sessionId, {
        jobId: job.id,
        stage: '已写入',
        question: '确认结果？',
        files: [{ path: 'result.md', title: '结果' }],
      });
      return result;
    });
    const job = jobs.enqueueJob(input);
    await idle();
    expect(jobs.getJobState().jobs[0]?.status).toBe('needs_input');
    mock.stat.mockImplementationOnce(async ([path]: string[]) => {
      if (scenario === 'removed') return [{ path, exists: false }];
      if (scenario === 'cancelled') jobs.cancelJob(job.id);
      else mock.location.mockReturnValue({ ...sshLocation, path: '/srv/changed' });
      return [{ path, exists: true, readable: true, directory: false }];
    });
    jobs.resumeJob(job.id, '继续');
    await idle();
    expect(mock.stat).toHaveBeenCalledTimes(2);
    const outcome = jobs.getJobState().jobs[0];
    if (scenario === 'cancelled') expect(outcome?.status).toBe('stopped');
    else
      expect(outcome).toMatchObject({
        status: 'failed',
        files: [],
        error: expect.stringContaining(scenario === 'removed' ? '不存在' : '连接已变化'),
      });
    expect(mock.locate).not.toHaveBeenCalled();
  },
);
