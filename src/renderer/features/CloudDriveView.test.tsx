// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { PanState } from '../../shared/pan';
import { CloudDriveView } from './CloudDriveView';

vi.mock('../workspace/store', () => ({ errorText: (error: Error) => error.message }));
vi.mock('../navigation/view', () => ({ useNavigationStore: { getState: () => ({}) } }));

it('scopes manual transfers, requires an initial sync before automatic pull and shows live changes', async () => {
  const project = {
    id: 'project-a',
    name: '研究',
    path: '/a',
    autoPull: false,
    lastSyncedAt: null,
  };
  const snapshot: PanState = {
    projects: [project],
    busy: false,
    periodicPull: false,
    message: '',
    result: null,
  };
  let send!: (next: PanState) => void;
  const off = vi.fn();
  const pan = {
    getState: vi.fn().mockResolvedValue(snapshot),
    onUpdate: (listener: typeof send) => {
      send = listener;
      return off;
    },
    upload: vi.fn(),
    pull: vi.fn(),
    cancel: vi.fn().mockResolvedValue(undefined),
    setAutoPull: vi.fn(),
    setPeriodicPull: vi.fn(),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('dela', { pan });
  const container = document.createElement('div');
  const root = createRoot(container);
  const button = (selector: string) => container.querySelector<HTMLButtonElement>(selector)!;
  try {
    await act(async () => root.render(<CloudDriveView />));
    expect(button('[aria-label="自动拉取 研究"]').disabled).toBe(true);
    await act(async () => button('[aria-label="上传 研究"]').click());
    expect(pan.upload).toHaveBeenCalledWith(project.id);
    await act(async () => button('[aria-label="拉取 研究"]').click());
    expect(pan.pull).toHaveBeenCalledWith(project.id);
    await act(async () =>
      send({ ...snapshot, projects: [{ ...project, lastSyncedAt: new Date().toISOString() }] }),
    );
    await act(async () => button('[aria-label="自动拉取 研究"]').click());
    expect(pan.setAutoPull).toHaveBeenCalledWith(project.id, true);
    const periodic = () => button('[aria-label="每 30 分钟自动拉取"]');
    expect(periodic().disabled).toBe(true);
    await act(async () =>
      send({
        ...snapshot,
        projects: [{ ...project, autoPull: true, lastSyncedAt: new Date().toISOString() }],
      }),
    );
    await act(async () => periodic().click());
    expect(pan.setPeriodicPull).toHaveBeenCalledWith(true);
    await act(async () => send({ ...snapshot, periodicPull: true }));
    expect(container.textContent).toContain('定时拉取已暂停');
    await act(async () => periodic().click());
    expect(pan.setPeriodicPull).toHaveBeenCalledWith(false);
    await act(async () => send({ ...snapshot, busy: true, message: '拉取论文' }));
    expect(container.textContent).toContain('拉取论文');
    expect(button('[aria-label="上传 研究"]').disabled).toBe(true);
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((item) => item.textContent === '停止同步')!
        .click(),
    );
    expect(pan.cancel).toHaveBeenCalledOnce();
    await act(async () =>
      send({
        ...snapshot,
        result: {
          cancelled: false,
          downloaded: 1,
          uploaded: 0,
          skipped: 0,
          imported: 0,
          automatic: true,
          direction: 'pull',
          projectId: project.id,
          finishedAt: new Date().toISOString(),
          issues: ['版本冲突'],
        },
      }),
    );
    expect(container.textContent).toContain('部分完成');
    expect(container.querySelector('[role=alert]')!.textContent).toContain('版本冲突');
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((item) => item.textContent?.includes('重试拉取'))!
        .click(),
    );
    expect(pan.pull).toHaveBeenCalledTimes(2);
    expect(pan.pull).toHaveBeenLastCalledWith(project.id);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(off).toHaveBeenCalledOnce();
});
