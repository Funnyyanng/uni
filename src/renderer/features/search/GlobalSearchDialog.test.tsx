// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ExecutionJob } from '../../../shared/jobs';
import { useJobs } from '../jobs/store';
import { GlobalSearchDialog } from './GlobalSearchDialog';

vi.mock('../jobs/JobCard', () => ({ jobLabels: { completed: '本轮处理结束' } }));
it('waits for Chinese composition to finish and opens the job associated with an output file', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const query = vi.fn().mockResolvedValue([]);
  const select = vi.fn();
  vi.useFakeTimers();
  window.dela = { search: { query } } as unknown as typeof window.dela;
  useJobs.setState({
    jobs: [
      {
        id: 'a',
        title: '第二次作业',
        courseName: '公司金融学',
        stage: '已保存',
        status: 'completed',
        files: [{ title: '答案', path: '/private/现金流.pdf' }],
      } as ExecutionJob,
    ],
  });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(<GlobalSearchDialog open onOpenChange={() => {}} onSelect={select} />),
    );
    const input = document.querySelector('input[role=combobox]')!;
    const type = (value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await act(async () => {
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      type('xianjinliu');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(query).not.toHaveBeenCalled();
    await act(async () => {
      type('现金流');
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(query).toHaveBeenCalledExactlyOnceWith('现金流');
    expect(document.querySelector('[role=option]')?.textContent).toContain('第二次作业');
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(select).toHaveBeenCalledWith(
      expect.objectContaining({ target: { page: 'jobs', jobId: 'a' } }),
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
    useJobs.setState({ jobs: [] });
    delete window.dela;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
