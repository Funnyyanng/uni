// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import type { DelegatedTask } from '../../../shared/delegations';
import { DelegatedTasks } from './DelegatedTasks';

it('只展示当前会话的子任务，进度原地更新且停止操作绑定任务编号', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const stop = vi.fn(async () => {});
  const list = vi.fn(async () => []);
  let notify!: (item: DelegatedTask) => void;
  const unsubscribe = vi.fn();
  window.dela = {
    delegations: {
      list,
      stop,
      onUpdate: (cb: typeof notify) => {
        notify = cb;
        return unsubscribe;
      },
    },
  } as unknown as typeof window.dela;
  const item: DelegatedTask = {
    id: 'id1',
    parentId: 'active',
    projectId: 'project',
    started: Date.now(),
    remote: true,
    background: true,
    title: '整理内容',
    steps: ['read'],
    status: 'running',
  };
  try {
    await act(async () => root.render(<DelegatedTasks parentId="active" />));
    expect(list).toHaveBeenCalledWith('active');
    await act(async () => notify({ ...item, parentId: 'other' }));
    expect(container.textContent).toBe('');
    await act(async () => notify(item));
    expect(container.textContent).toContain('1 项运行中');
    await act(async () => container.querySelector('button')!.click());
    expect(stop).toHaveBeenCalledWith('id1');
    await act(async () => notify({ ...item, status: 'stopped', result: '已停止' }));
    expect(container.querySelector('button')).toBeNull();
    expect(container.textContent).toContain('已停止');
    expect(list).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    expect(unsubscribe).toHaveBeenCalled();
    delete window.dela;
    container.remove();
    vi.unstubAllGlobals();
  }
});
