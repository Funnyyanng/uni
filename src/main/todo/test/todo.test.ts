import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn() },
}));
vi.mock('../../database', () => ({ getDatabase: vi.fn() }));
vi.mock('../../credentials', () => ({
  loadCanvasToken: vi.fn(() => 'test-token'),
}));
vi.mock('../../ipc', () => ({ checkWorkspaceSender: vi.fn() }));
vi.mock('../../canvas/api', () => ({
  listTodoCanvasCourses: vi.fn(),
  listTodoCanvasAssignments: vi.fn(),
}));
import { getDatabase } from '../../database';
import { loadCanvasToken } from '../../credentials';
import { listTodoCanvasAssignments, listTodoCanvasCourses } from '../../canvas/api';
import {
  getTodoState,
  markTodoRead,
  refreshTodos,
  removeTodo,
  saveTodo,
  todoNotifications,
} from '..';

let db: DatabaseSync;
const assignment = (id: number, submission = { workflow_state: 'unsubmitted' }) => ({
  id,
  name: `作业 ${id}`,
  submission,
  due_at: null,
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadCanvasToken).mockReturnValue('test-token');
  db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE todo_items (id TEXT PRIMARY KEY, owner TEXT NOT NULL, data TEXT NOT NULL, read_at TEXT, notice_at TEXT); CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);',
  );
  vi.mocked(getDatabase).mockReturnValue({
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => {
      db.exec('BEGIN');
      try {
        fn();
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as ReturnType<typeof getDatabase>);
  vi.mocked(listTodoCanvasCourses).mockResolvedValue([
    { id: 1, name: '测试课程', code: 'TEST101' },
  ]);
  vi.mocked(listTodoCanvasAssignments).mockResolvedValue([assignment(1)]);
});
afterEach(() => db.close());

describe('TODO 持久化与同步', () => {
  it('persists supplied rubric and submission requirements for Canvas assignments', async () => {
    vi.mocked(listTodoCanvasAssignments).mockResolvedValue([
      {
        ...assignment(1),
        submission_types: ['online_upload'],
        allowed_extensions: ['pdf'],
        rubric: [{ description: '证据', points: 5 }],
        use_rubric_for_grading: true,
      },
    ]);
    await refreshTodos();
    expect(getTodoState().items[0]?.assignmentRequirements).toMatchObject({
      submissionTypes: ['online_upload'],
      allowedExtensions: ['pdf'],
      rubric: [{ description: '证据', points: 5 }],
      useRubricForGrading: true,
      allowedAttempts: null,
    });
  });
  it('历史导入不刷屏，新作业只通知一次，已读不会改变完成状态', async () => {
    await refreshTodos();
    expect(todoNotifications()).toHaveLength(0);
    vi.mocked(listTodoCanvasAssignments).mockResolvedValue([assignment(1), assignment(2)]);
    await refreshTodos();
    const notice = todoNotifications()[0]!;
    expect(notice.readAt).toBeNull();
    const item = getTodoState().items.find((item) => item.assignmentId === 2)!;
    markTodoRead(item.id);
    await refreshTodos();
    expect(todoNotifications()).toHaveLength(1);
    expect(todoNotifications()[0]!.readAt).not.toBeNull();
    expect(getTodoState().items.find((row) => row.id === item.id)!.status).toBe('pending');
    expect(getTodoState().syncing).toBe(false);
  });
  it('Canvas 作业保存课程代码，供日历与课表使用同一配色键', async () => {
    await refreshTodos();
    expect(getTodoState().items.find((item) => item.source === 'canvas')).toMatchObject({
      courseCode: 'TEST101',
      courseName: '测试课程',
    });
  });
  it('远端完成不意味着本地已读', async () => {
    await refreshTodos();
    vi.mocked(listTodoCanvasAssignments).mockResolvedValue([assignment(1), assignment(2)]);
    await refreshTodos();
    vi.mocked(listTodoCanvasAssignments).mockResolvedValue([
      assignment(1),
      assignment(2, { workflow_state: 'submitted' }),
    ]);
    await refreshTodos();
    expect(getTodoState().items.find((item) => item.assignmentId === 2)).toMatchObject({
      status: 'submitted',
      readAt: null,
    });
  });
  it('失败保留旧缓存并报告错误，成功的空列表才移除已消失作业', async () => {
    await refreshTodos();
    vi.mocked(listTodoCanvasAssignments).mockRejectedValueOnce(new Error('离线'));
    await refreshTodos();
    expect(getTodoState().items).toHaveLength(1);
    expect(getTodoState().error).toContain('离线');
    vi.mocked(listTodoCanvasAssignments).mockResolvedValue([]);
    await refreshTodos();
    expect(getTodoState().items).toHaveLength(0);
  });
  it('reports every active course, including courses with no assignments, and per-course failures', async () => {
    vi.mocked(listTodoCanvasCourses).mockResolvedValue([
      { id: 1, name: '课程一', code: 'ONE', term: '2026-2027 Fall' },
      { id: 2, name: '课程二', code: 'TWO', term: '2026-2027 Fall' },
      { id: 3, name: '课程三', code: 'THREE', term: '2026-2027 Fall' },
    ]);
    vi.mocked(listTodoCanvasAssignments).mockImplementation(async (courseId) =>
      courseId === 3 ? [] : [assignment(courseId)],
    );
    const first = await refreshTodos();
    expect(first.canvasCourses).toHaveLength(3);
    expect(first.items[0]).toMatchObject({ courseTerm: '2026-2027 Fall' });
    const previousSync = first.canvasCourses!.find((course) => course.id === 2)!.syncedAt;
    vi.mocked(listTodoCanvasAssignments).mockImplementation(async (courseId) => {
      if (courseId === 2) throw new Error('暂时不可用');
      return courseId === 3 ? [] : [assignment(1, { workflow_state: 'submitted' })];
    });
    const result = await refreshTodos();
    expect(result.canvasCourses).toEqual([
      expect.objectContaining({
        id: 1,
        error: null,
        syncedAt: expect.any(String),
      }),
      expect.objectContaining({
        id: 2,
        error: '暂时不可用',
        syncedAt: previousSync,
      }),
      expect.objectContaining({
        id: 3,
        error: null,
        syncedAt: expect.any(String),
      }),
    ]);
    expect(result.items.find((item) => item.courseId === 1)?.status).toBe('submitted');
    expect(result.items.find((item) => item.courseId === 2)?.status).toBe('pending');
    expect(result.error).toContain('课程二：暂时不可用');
    expect(result.syncedAt).toBe(first.syncedAt);
  });
  it('removes inactive-course assignments only after a successful complete course list', async () => {
    const personal = saveTodo({ title: '我的待办' }).items[0]!;
    await refreshTodos();
    vi.mocked(listTodoCanvasCourses).mockRejectedValueOnce(new Error('课程列表失败'));
    const failed = await refreshTodos();
    expect(failed.items).toHaveLength(2);
    expect(failed.canvasCourses).toHaveLength(1);
    expect(failed.canvasCourses![0]!.error).toBe('课程列表失败');
    vi.mocked(listTodoCanvasCourses).mockResolvedValue([]);
    const result = await refreshTodos();
    expect(result.items).toEqual([expect.objectContaining({ id: personal.id })]);
    expect(result.canvasCourses).toEqual([]);
    expect(result.error).toBeNull();
  });
  it('个人待办可编辑、完成、重开和删除，不能手动完成 Canvas 作业', async () => {
    const item = saveTodo({ title: '准备报告' }).items[0]!;
    saveTodo({ id: item.id, title: '准备报告', completed: true });
    expect(getTodoState().items[0]!.status).toBe('completed');
    saveTodo({ id: item.id, title: '报告', notes: '补图', completed: false });
    expect(getTodoState().items[0]).toMatchObject({
      title: '报告',
      notes: '补图',
      status: 'pending',
    });
    await refreshTodos();
    const canvas = getTodoState().items.find((item) => item.source === 'canvas')!;
    expect(() => saveTodo({ id: canvas.id, title: '错误', completed: true })).toThrow();
    removeTodo(item.id);
    expect(getTodoState().items).toHaveLength(1);
  });
  it('写入日历标记与颜色随待办保存，完成等局部更新不会丢失', () => {
    const item = saveTodo({
      title: '准备报告',
      dueAt: '2026-09-22T10:00:00.000Z',
      calendar: true,
      color: 'rose',
    }).items[0]!;
    expect(item).toMatchObject({ calendar: true, color: 'rose' });
    saveTodo({ id: item.id, title: '准备报告', completed: true });
    expect(getTodoState().items[0]).toMatchObject({
      calendar: true,
      color: 'rose',
      status: 'completed',
    });
    expect(() => saveTodo({ title: '非法颜色', color: 'nope' })).toThrow();
  });
  it('切换或断开令牌不显示之前账号的作业和通知', async () => {
    await refreshTodos();
    vi.mocked(loadCanvasToken).mockReturnValue(null);
    expect(getTodoState().items).toHaveLength(0);
    expect(todoNotifications()).toHaveLength(0);
  });
  it('钥匙串不可用时仍能读取本地待办，不泄露其他账号作业', async () => {
    await refreshTodos();
    saveTodo({ title: '本地事项' });
    vi.mocked(loadCanvasToken).mockImplementation(() => {
      throw new Error('keychain denied');
    });
    expect(getTodoState().items.map((item) => item.title)).toEqual(['本地事项']);
    expect(todoNotifications()).toHaveLength(0);
  });
  it('重叠刷新共用一次网络请求', async () => {
    await Promise.all([refreshTodos(), refreshTodos()]);
    expect(listTodoCanvasAssignments).toHaveBeenCalledTimes(1);
  });
});

it('精准核对当前课程，保留其他课程待办和失败状态，不伪造全量成功', async () => {
  vi.mocked(listTodoCanvasCourses).mockResolvedValue([
    { id: 1, name: '课程一', code: 'A' },
    { id: 2, name: '课程二', code: 'B' },
  ]);
  vi.mocked(listTodoCanvasAssignments).mockImplementation(async (id) => [assignment(id)]);
  await refreshTodos();
  const before = getTodoState();
  vi.mocked(listTodoCanvasAssignments).mockImplementation(async (id) => {
    if (id === 2) throw new Error('课程二离线');
    return [assignment(1)];
  });
  await refreshTodos({ courseId: 2 });
  vi.clearAllMocks();
  vi.mocked(listTodoCanvasAssignments).mockResolvedValue([
    assignment(1, { workflow_state: 'submitted' }),
  ]);
  const next = await refreshTodos({ courseId: 1 });
  expect(listTodoCanvasAssignments).toHaveBeenCalledExactlyOnceWith(1);
  expect(listTodoCanvasCourses).not.toHaveBeenCalled();
  expect(next.items.find((item) => item.courseId === 1)?.status).toBe('submitted');
  expect(next.items.find((item) => item.courseId === 2)).toEqual(
    before.items.find((item) => item.courseId === 2),
  );
  expect(next.syncedAt).toBe(before.syncedAt);
  expect(next.canvasCourses?.find((course) => course.id === 2)?.error).toBe('课程二离线');
  expect(next.error).toContain('课程二离线');
});

it('keeps due and reminder separate, persists project references, and protects recurring masters', () => {
  const state = saveTodo({
    title: '项目资料检查',
    area: 'project',
    projectId: 'research-project',
    priority: 'high',
    estimateMinutes: 25,
    dueAt: '2026-10-31T13:00:00Z',
    remindAt: '2026-10-30T13:00:00Z',
  });
  const item = state.items.find((item) => item.source === 'personal')!;
  expect(item).toMatchObject({
    area: 'project',
    projectId: 'research-project',
    estimateMinutes: 25,
  });
  saveTodo({
    id: item.id,
    title: item.title,
    recurrence: { frequency: 'weekly', startDate: '2026-10-30', weekdays: [5] },
  });
  expect(() => saveTodo({ id: item.id, title: item.title, completed: true })).toThrow('具体日期');
  expect(getTodoState().items[0]).toMatchObject({
    status: 'pending',
    dueAt: '2026-10-31T13:00:00Z',
    remindAt: '2026-10-30T13:00:00Z',
  });
  expect(() =>
    saveTodo({ title: '错误日期', recurrence: { frequency: 'daily', startDate: '2026-02-30' } }),
  ).toThrow('日期无效');
  saveTodo({ id: item.id, title: item.title, recurrence: null, completed: true });
  expect(getTodoState().items[0]?.status).toBe('completed');
});
