// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { DelaApi, WorkspaceEntry } from '../../../shared/api';
import { useNavigationStore } from '../../navigation/view';
import { useWorkbenchLayout } from '../../workbench/layout-store';
import { useWorkspaceStore } from '../../workspace/store';
import { NoteTab } from './NoteTab';
import { NoteDraftSourceProvider, type NoteDraftSource } from './draft-source';
import { openNoteLink } from './markdown-links';

it('按当前笔记目录找文件，进入目标笔记预览后定位章节，PDF 使用真实页码', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const localAncestors = vi.fn(async (path: string) => [
    {
      name: path.split('/').at(-1),
      id: path,
      path,
      kind: 'file',
      parentId: null,
    } as WorkspaceEntry,
  ]);
  window.dela = { workspace: { localAncestors } } as unknown as DelaApi;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const text = '# 例题\n\n## 证明';
  const source: NoteDraftSource = {
    useDraft: () => ({
      content: { title: '第二 讲.md', format: 'markdown', text },
      text,
      saved: text,
      saving: false,
      error: null,
    }),
    acquire: async () => {},
    release: async () => true,
    save: async () => true,
    edit: () => {},
  };
  const rect = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, this.tagName === 'H2' ? 213 : 0, 0, 20);
    });
  const first = '/课 程/笔记/第一讲.md';
  try {
    await expect(openNoteLink(first, 'file://server/share/doc.md')).rejects.toThrow('本机文件');
    expect(localAncestors).not.toHaveBeenCalled();
    await openNoteLink(first, './第二%20讲.md', '证明');
    const target = '/课 程/笔记/第二 讲.md';
    expect(localAncestors).toHaveBeenCalledWith(target);
    expect(useNavigationStore.getState().reveal).toMatchObject({
      tabId: 'note:' + target,
      keep: true,
    });
    await act(async () =>
      root.render(
        <NoteDraftSourceProvider source={source}>
          <NoteTab tabId={`note:${target}`} groupId={useWorkbenchLayout.getState().focus} />
        </NoteDraftSourceProvider>,
      ),
    );
    expect(host.querySelector('[aria-label="Markdown 阅读预览"]')?.scrollTop).toBe(189);
    expect(host.querySelector('[aria-label="笔记目录"]')).not.toBeNull();
    expect(useNavigationStore.getState().documentHeading).toBeNull();
    await act(async () => openNoteLink(first, '../课件/第二讲.pdf', 'page=7'));
    expect(useNavigationStore.getState().documentPage).toMatchObject({
      tabId: 'preview:/课 程/课件/第二讲.pdf',
      page: 7,
    });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    rect.mockRestore();
    delete window.dela;
    useNavigationStore.setState(useNavigationStore.getInitialState());
    useWorkspaceStore.setState(useWorkspaceStore.getInitialState());
    vi.unstubAllGlobals();
  }
});
