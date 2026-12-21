import { it, expect, vi, afterEach } from 'vitest';
import { checkDigest } from './digest';
const f = vi.hoisted(() => ({ sent: vi.fn(), sync: vi.fn(), save: vi.fn(), read: vi.fn() }));
vi.mock('./local-progress', () => ({
  localProgress: () => new Map([[undefined, '已有提交包，待确认']]),
}));
vi.mock('./index', () => ({ canvasOwner: () => 'test', refreshTodos: f.sync }));
vi.mock('../credentials', () => ({ loadMailCredentials: () => ({ address: 'test@example.org' }) }));
vi.mock('../mail/api', () => ({ sendMessage: f.sent }));
vi.mock('../database', () => ({
  getDatabase: () => ({ prepare: () => ({ get: f.read, run: f.save }) }),
}));
afterEach(() => vi.useRealTimers());
it('checks at Shanghai 10:00, skips stale and completed work, retries failure and persists success', async () => {
  vi.useFakeTimers();
  const start = Date.parse('2026-12-13T02:00:00Z');
  vi.setSystemTime(start - 1);
  await checkDigest();
  expect(f.sync).not.toHaveBeenCalled();
  vi.setSystemTime(start);
  const task = (status: string, hours: number, courseId = 1) => ({
    courseId,
    assignmentId: 5,
    source: 'canvas',
    title: status + hours + '-' + courseId,
    status,
    dueAt: new Date(start + hours * 3600000).toISOString(),
  });
  f.sync.mockResolvedValue({
    connected: true,
    canvasCourses: [{ id: 1 }, { id: 2, error: 'offline' }],
    items: [
      task('pending', 48),
      task('resubmit', 2),
      task('submitted', 5),
      task('graded', 5),
      task('unknown', 5),
      task('pending', -1),
      task('pending', 50),
      task('pending', 3, 2),
    ],
  });
  f.sent.mockResolvedValueOnce({ ok: false }).mockResolvedValue({ ok: true });
  await expect(checkDigest()).rejects.toThrow();
  expect(f.save).not.toHaveBeenCalled();
  vi.setSystemTime(start + 900000);
  await Promise.all([checkDigest(), checkDigest()]);
  expect(f.sent).toHaveBeenCalledTimes(2);
  const message = f.sent.mock.calls[1]![0];
  expect(message.text).toContain('本地进度：已有提交包，待确认');
  expect(message.to).toEqual(['test@example.org']);
  expect(message.text).toMatch(/resubmit2-1[\s\S]*pending48-1/);
  expect(message.text).not.toMatch(/submitted|graded|unknown|pending-1|pending50|pending3-2/);
  expect(f.save).toHaveBeenCalledTimes(1);
  f.read.mockReturnValue({ found: 1 });
  vi.setSystemTime(start + 3600000);
  await checkDigest();
  expect(f.sent).toHaveBeenCalledTimes(2);
});

it('escapes titles and keeps links on the Canvas assignment page', async () => {
  const { digestHtml } = await import('./digest-template');
  const html = digestHtml(
    [
      {
        courseId: 3,
        assignmentId: 8,
        id: 'x',
        title: '<img src=x>',
        status: 'pending',
        dueAt: '2026-12-20T15:59:59Z',
      } as import('../../shared/todo').TodoItem,
    ],
    new Map([['x', '已有提交版，核对版本后上传（a&b.zip）']]),
    Date.parse('2026-12-19T02:00:00Z'),
    false,
  );
  expect(html).toContain('明天 12月20日 23:59');
  expect(html).toContain('前往 Canvas 提交');
  expect(html).toContain('href="https://oc.sjtu.edu.cn/courses/3/assignments/8"');
  expect(html).not.toContain('<img');
  expect(html).toContain('a&amp;b.zip');
});

it.each([false, true])('sends one daily empty digest with incomplete=%s', async (incomplete) => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T02:00:00Z'));
  vi.resetModules();
  vi.resetAllMocks();
  const { checkDigest: run } = await import('./digest');
  f.sync.mockResolvedValue({
    connected: true,
    canvasCourses: [{ id: 1, error: incomplete ? 'offline' : null }],
    items: [],
  });
  f.sent.mockResolvedValue({ ok: true });
  await run();
  const expected = incomplete ? '作业状态尚未全部核实' : '暂无待提交作业';
  const message = f.sent.mock.calls[0]![0];
  for (const body of [message.subject, message.html, message.text])
    expect(body).toContain(expected);
  expect(message.html).not.toContain('href=');
  expect(f.save).toHaveBeenCalledOnce();
  f.read.mockReturnValue({ found: 1 });
  vi.advanceTimersByTime(3600000);
  await run();
  expect(f.sent).toHaveBeenCalledOnce();
});
