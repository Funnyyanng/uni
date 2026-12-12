// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import type { MineruState } from '../../../shared/mineru';
import type { LearningCourse } from '../../../shared/learning';
import { MineruImport } from './MineruImport';
import { useJobs } from '../jobs/store';
it.each([undefined, 'lite'] as const)(
  '仅对所选 PDF 版本入队，文件或模式变化时重新确认（模式 %s）',
  async (mode) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const element = document.createElement('div');
    document.body.append(element);
    const root = createRoot(element);
    const enqueue = vi.fn(async () => ({ status: 'queued' }));
    const getState = vi.fn(async (): Promise<MineruState> => ({
      enabled: true,
      configured: true,
      mode,
    }));
    window.dela = {
      mineru: { getState },
      jobs: { enqueue, getState: async () => ({ jobs: [] }) },
    } as unknown as typeof window.dela;
    const render = async (revision: string) => {
      const course = {
        id: 1,
        projectId: 'project',
        sources: [
          { title: '公式', localPath: '/dir/a.pdf', sourceId: 'chosen', revision },
          { title: '私人笔记', localPath: '/dir/note.md', sourceId: 'skip', revision },
        ],
      } as LearningCourse;
      await act(async () => root.render(<MineruImport course={course} />));
    };
    const select = () => element.querySelector('select')!;
    const choose = async () =>
      act(async () => {
        select().selectedIndex = 1;
        select().dispatchEvent(new Event('change', { bubbles: true }));
      });
    try {
      await render('old');
      expect(getState).not.toHaveBeenCalled();
      await act(async () => {
        const details = element.querySelector('details')!;
        details.open = true;
        details.dispatchEvent(new Event('toggle'));
      });
      expect(element.textContent).toContain('第三方 MinerU');
      expect(element.textContent).toContain(mode === 'lite' ? '轻量版逐页解析' : '精准版每份');
      expect(select().options.length).toBe(2);
      await choose();
      await render('new');
      expect(element.querySelector('button')?.disabled).toBe(true);
      expect(enqueue).not.toHaveBeenCalled();
      await choose();
      if (mode === 'lite') {
        getState.mockResolvedValue({ enabled: true, configured: true, mode: 'pro' });
        await act(async () => element.querySelector('button')!.click());
        expect(enqueue).not.toHaveBeenCalled();
        expect(element.textContent).toContain('配置已变化');
        expect(select().value).toBe('');
        await choose();
      }
      await act(async () => element.querySelector('button')!.click());
      expect(enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ sourceIds: ['chosen'], mineruRevision: 'new', action: 'mineru' }),
      );
      expect(element.textContent).toContain('任务已加入队列');
    } finally {
      await act(async () => root.unmount());
      useJobs.setState({ jobs: [] });
      delete window.dela;
      element.remove();
      vi.unstubAllGlobals();
    }
  },
);
