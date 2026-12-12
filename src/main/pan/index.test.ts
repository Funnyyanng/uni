import type { WebContents } from 'electron';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import type { PanProject, PanResult } from '../../shared/pan';

const test = vi.hoisted(() => ({
  projects: [] as PanProject[],
  handles: new Map<string, (event: { sender: WebContents }, input?: unknown) => unknown>(),
  dialog: vi.fn(),
  connect: vi.fn(),
  sync: vi.fn(),
  save: vi.fn(),
  settings: new Map<string, string>(),
  toggle: vi.fn(),
}));
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => ({}) },
  ipcRenderer: {
    invoke: async (channel: string, input: unknown) =>
      test.handles.get(channel)!({ sender }, input),
  },
  ipcMain: {
    handle: (
      channel: string,
      handler: (event: { sender: WebContents }, input?: unknown) => unknown,
    ) => test.handles.set(channel, handler),
  },
  dialog: { showMessageBox: test.dialog },
}));
vi.mock('../ipc', () => ({ checkWorkspaceSender: vi.fn() }));
vi.mock('../notifications/system', () => ({ isWorkspaceWindow: vi.fn() }));
vi.mock('../storage', () => ({ storageDirectory: () => '/data' }));
vi.mock('../settings/prefs', () => ({
  readSetting: (key: string) => test.settings.get(key),
  writeSetting: test.save,
}));
vi.mock('./api', () => ({ connectPan: test.connect }));
vi.mock('./sync', () => ({
  syncProjects: () => test.projects.map((item) => ({ ...item })),
  synchronize: test.sync,
  setAutoPull: test.toggle,
}));

const sender = {} as WebContents;
const id = '61b30f41-da3f-457b-8118-b42379777072';
const project = { id, name: '项目甲', path: '/data/alpha', autoPull: false, lastSyncedAt: null };
const call = (name: string, input?: unknown) =>
  test.handles.get('pan:' + name)!({ sender }, input) as Promise<PanResult>;
beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  test.projects = [{ ...project }];
  test.settings.clear();
  test.save.mockImplementation((key: string, value: string) => test.settings.set(key, value));
  test.connect.mockResolvedValue({});
  (await import('./index')).registerPanIpc();
});

it('does not touch campus credentials before a project has opted in', async () => {
  (await import('./index')).startPanAutoPull(sender);
  expect(test.connect).not.toHaveBeenCalled();
});

it('pulls only opted-in projects once, without login popups and despite one project failing', async () => {
  test.projects.push(
    { ...project, id: 'b', autoPull: true },
    { ...project, id: 'c', autoPull: true },
  );
  test.sync.mockRejectedValueOnce(new Error('存在冲突'));
  const { startPanAutoPull } = await import('./index');
  startPanAutoPull(sender);
  startPanAutoPull(sender);
  await vi.waitFor(() => expect(test.save).toHaveBeenCalledOnce());
  expect(test.connect).toHaveBeenCalledExactlyOnceWith(sender, expect.anything(), false);
  expect(test.sync.mock.calls.map((args) => args.slice(1, 3))).toEqual([
    ['pull', 'b'],
    ['pull', 'c'],
  ]);
  expect(test.save.mock.calls[0]![1]).toContain('存在冲突');
});

it('requires affirmative confirmation for each upload and bulk import', async () => {
  test.dialog.mockResolvedValue({ response: 0 });
  expect((await call('upload', id)).cancelled).toBe(true);
  expect((await call('pull')).cancelled).toBe(true);
  expect(test.dialog).toHaveBeenCalledTimes(2);
  expect(test.connect).not.toHaveBeenCalled();
  test.dialog.mockResolvedValue({ response: 1 });
  await call('upload', id);
  expect(test.sync.mock.calls[0]!.slice(1, 3)).toEqual(['upload', id]);
});

it('rejects concurrent requests and aborts the current transfer', async () => {
  test.connect.mockImplementation(
    (_sender, signal: AbortSignal) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', reject)),
  );
  const first = call('pull', id);
  await expect(call('pull', id)).rejects.toThrow('已有云盘任务');
  await call('cancel');
  expect((await first).cancelled).toBe(true);
  expect(test.sync).not.toHaveBeenCalled();
});

it('delivers the preload toggle to its corresponding project and state', async () => {
  const { pan } = await import('../../preload/pan');
  await pan.setAutoPull(id, true);
  expect(test.toggle).toHaveBeenCalledWith(id, true);
});
it('stops an upload when the user changes the selected directory during login', async () => {
  test.dialog.mockResolvedValue({ response: 1 });
  test.connect.mockImplementation(async () => {
    test.projects[0]!.path = '/different';
    return {};
  });
  expect((await call('upload', id)).issues[0]).toContain('重新确认');
  expect(test.sync).not.toHaveBeenCalled();
});
it('cancels on quit without using the database again', async () => {
  test.connect.mockImplementation(
    (_sender, signal: AbortSignal) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', reject)),
  );
  const first = call('pull', id);
  (await import('./index')).stopPanSync();
  expect((await first).cancelled).toBe(true);
  expect(test.save).not.toHaveBeenCalled();
  expect(test.sync).not.toHaveBeenCalled();
});
it('never persists signed download URLs or authentication tokens in errors', async () => {
  test.connect.mockRejectedValue(
    new Error('登录失败 user_token=secret https://pan.sjtu.edu.cn/file?access_token=secret'),
  );
  const result = await call('pull', id);
  expect(result.issues[0]).not.toContain('secret');
  expect(test.save.mock.calls[0]![1]).not.toContain('secret');
});

afterEach(() => {
  vi.useRealTimers();
});
const interval = 30 * 60 * 1000;
it('defaults to startup only and starts or stops the extra half-hour schedule from the preload', async () => {
  vi.useFakeTimers();
  const { startPanAutoPull, stopPanSync } = await import('./index');
  const { pan } = await import('../../preload/pan');
  startPanAutoPull(sender);
  expect((await pan.getState()).periodicPull).toBe(false);
  await expect(pan.setPeriodicPull(true)).rejects.toThrow('至少一个项目');
  test.projects.push({ ...project, id: 'selected', autoPull: true });
  await vi.advanceTimersByTimeAsync(interval * 2);
  expect(test.connect).not.toHaveBeenCalled();
  expect((await pan.setPeriodicPull(true)).periodicPull).toBe(true);
  await vi.advanceTimersByTimeAsync(interval - 1);
  expect(test.connect).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(test.sync.mock.calls.map((args) => args.slice(1, 3))).toEqual([['pull', 'selected']]);
  expect((await pan.getState()).result?.periodic).toBe(true);
  expect(test.connect).toHaveBeenCalledWith(sender, expect.anything(), false);
  test.projects = [];
  await vi.advanceTimersByTimeAsync(interval);
  expect(test.connect).toHaveBeenCalledOnce();
  await pan.setPeriodicPull(false);
  test.projects = [{ ...project, autoPull: true }];
  await vi.advanceTimersByTimeAsync(interval);
  expect(test.connect).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  stopPanSync();
});
it('restores scheduled pulls, drops overlapping ticks and clears the timer on quit', async () => {
  vi.useFakeTimers();
  test.settings.set('pan-periodic-pull', '1');
  test.projects = [{ ...project, autoPull: true }];
  let done!: () => void;
  test.sync.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        done = resolve;
      }),
  );
  const { startPanAutoPull, stopPanSync } = await import('./index');
  startPanAutoPull(sender);
  await vi.advanceTimersByTimeAsync(interval * 3);
  expect(test.sync).toHaveBeenCalledOnce();
  done();
  await vi.advanceTimersByTimeAsync(interval - 1);
  expect(test.sync).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(test.sync).toHaveBeenCalledTimes(2);
  stopPanSync();
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(interval * 2);
  expect(test.sync).toHaveBeenCalledTimes(2);
});
it('never prompts during periodic authentication failures', async () => {
  vi.useFakeTimers();
  test.settings.set('pan-periodic-pull', '1');
  test.projects = [{ ...project, autoPull: true }];
  test.connect.mockRejectedValue(new Error('校园登录已失效'));
  const { startPanAutoPull, stopPanSync } = await import('./index');
  startPanAutoPull(sender);
  await vi.advanceTimersByTimeAsync(interval * 2);
  expect(test.connect.mock.calls.map((call) => call[2])).toEqual([false, false, false]);
  expect(test.dialog).not.toHaveBeenCalled();
  expect(test.sync).not.toHaveBeenCalled();
  expect(test.settings.get('pan-last-result')).toContain('登录已失效');
  stopPanSync();
});
it('only initializes the selected project, retaining its verification on restart without enabling the periodic schedule', async () => {
  const { pan } = await import('../../preload/pan');
  test.sync.mockImplementation(async (_client, _action, _id, _signal, result) => {
    result.registration = 'created';
  });
  expect(await pan.initializeAutoPull(id)).toMatchObject({
    direction: 'initialize',
    registration: 'created',
    uploaded: 0,
    downloaded: 0,
    projectId: id,
  });
  expect(test.sync.mock.calls[0]!.slice(1, 3)).toEqual(['initialize', id]);
  expect(test.dialog).not.toHaveBeenCalled();
  expect(test.settings.has('pan-periodic-pull')).toBe(false);
  vi.resetModules();
  const app = await import('./index');
  app.registerPanIpc();
  app.startPanAutoPull(sender);
  expect((await pan.getState()).result?.registration).toBe('created');
});
