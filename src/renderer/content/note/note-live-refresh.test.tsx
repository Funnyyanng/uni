// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NoteTab } from './NoteTab';
import { NoteDraftSourceProvider, type NoteDraftSource } from './draft-source';
import { useNoteDrafts } from './drafts';
import type { DelaApi, DocumentContent } from '../../../shared/api';

vi.mock('./MarkdownEditor', () => ({
  MarkdownEditor: ({ value }: { value: string }) => <pre>{value}</pre>,
}));
vi.mock('../preview/CodeViewer', () => ({
  CodeViewer: ({ value }: { value: string }) => <pre aria-label="只读源码">{value}</pre>,
}));

let root: Root;
let container: HTMLDivElement;
let changed: (() => void) | undefined;
let disk: DocumentContent;
let source: NoteDraftSource;
const unsubscribe = vi.fn();
const key = '/courses/note.md';

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  disk = { title: 'note.md', format: 'markdown', text: 'old', revision: 'r1' };
  window.dela = {
    workspace: {
      read: vi.fn(async () => ({ ...disk })),
      saveNote: vi.fn(async () => {
        throw new Error('文件已在外部修改');
      }),
      exportMarkdownPdf: vi.fn(async () => null),
    },
  } as unknown as DelaApi;
  source = {
    useDraft: (entryId) => useNoteDrafts((state) => state.drafts[entryId]),
    acquire: (entryId, force) => useNoteDrafts.getState().acquire(entryId, force),
    refresh: (entryId) => useNoteDrafts.getState().refresh(entryId),
    release: (entryId) => useNoteDrafts.getState().release(entryId),
    edit: (entryId, text) => useNoteDrafts.getState().edit(entryId, text),
    save: (entryId) => useNoteDrafts.getState().save(entryId),
    onFileChanged: vi.fn((_entryId, listener) => {
      changed = listener;
      return unsubscribe;
    }),
  };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  useNoteDrafts.setState({ drafts: {} });
  delete window.dela;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function open(entryId = key) {
  await act(async () =>
    root.render(
      <NoteDraftSourceProvider source={source}>
        <NoteTab tabId={`note:${entryId}`} groupId="test" />
      </NoteDraftSourceProvider>,
    ),
  );
}

it('代码默认只读；切换到源码编辑再返回时展示当前草稿', async () => {
  const path = '/courses/example.py';
  disk = { title: 'example.py', format: 'text', text: 'print(1)', revision: 'r1' };
  const save = vi.spyOn(source, 'save');
  await open(path);
  expect(container.querySelector('[aria-label="只读源码"]')?.textContent).toBe('print(1)');
  const modeButton = (label: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === label,
    )!;
  await act(async () => modeButton('编辑源码').click());
  expect(container.querySelector('[aria-label="只读源码"]')).toBeNull();
  await act(async () => source.edit(path, 'print(2)'));
  await act(async () => modeButton('只读查看').click());
  expect(container.querySelector('[aria-label="只读源码"]')?.textContent).toBe('print(2)');
  expect(save).not.toHaveBeenCalled();
});

it('完整本地 Notebook 按单元打开，截断后只显示已读取的源码', async () => {
  disk = {
    title: 'homework.ipynb',
    format: 'text',
    text: JSON.stringify({
      cells: [{ cell_type: 'code', source: ['print(5)'] }],
    }),
    revision: 'r1',
  };
  await open('/courses/homework.ipynb');
  expect(container.querySelector('[aria-label="Notebook 单元格"]')?.textContent).toContain(
    'print(5)',
  );
  disk = { ...disk, text: '{"cells":[', revision: 'r2', readOnly: true, truncated: true };
  await act(async () => changed!());
  expect(container.querySelector('[aria-label="只读源码"]')?.textContent).toBe('{"cells":[');
  expect(container.textContent).toContain('只读显示开头');
  expect(container.textContent).not.toContain('编辑源码');
});

it('已开干净文本收到内容通知即刷新，卸载会取消订阅', async () => {
  await open();
  expect(source.onFileChanged).toHaveBeenCalledWith(key, expect.any(Function));
  disk = { ...disk, text: 'first step', revision: 'r2' };
  await act(async () => changed!());
  expect(container.querySelector('pre')?.textContent).toBe('first step');
  disk = { ...disk, text: 'second step', revision: 'r3' };
  await act(async () => changed!());
  expect(container.querySelector('pre')?.textContent).toBe('second step');
  await act(async () => root.unmount());
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

it('外部写入不覆盖未保存草稿，并沿用冲突提示', async () => {
  await open();
  await act(async () => useNoteDrafts.getState().edit(key, 'my unsaved text'));
  disk = { ...disk, text: 'AI text', revision: 'r2' };
  await act(async () => changed!());
  expect(container.querySelector('pre')?.textContent).toBe('my unsaved text');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('草稿仍在');
  expect(useNoteDrafts.getState().drafts[key]?.content.revision).toBe('r1');
});

it('阅读预览显示当前未保存草稿，返回编辑时不重载或改写正文', async () => {
  await open();
  const acquire = vi.spyOn(source, 'acquire');
  const edit = vi.spyOn(source, 'edit');
  const save = vi.spyOn(source, 'save');
  await act(async () => useNoteDrafts.getState().edit(key, '# 未保存的标题\n\n**我的修改**'));

  const preview = container.querySelector<HTMLButtonElement>('button[aria-label="阅读预览"]')!;
  await act(async () => preview.click());
  expect(container.querySelector('h1')?.textContent).toBe('未保存的标题');
  expect(container.querySelector('[data-streamdown="strong"]')?.textContent).toBe('我的修改');
  expect(container.querySelector('[aria-label="Markdown 阅读预览"]')).not.toBeNull();

  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="返回编辑"]')!.click(),
  );
  expect(container.querySelector('pre')?.textContent).toBe('# 未保存的标题\n\n**我的修改**');
  expect(useNoteDrafts.getState().drafts[key]?.saved).toBe('old');
  expect(acquire).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('导出使用当前草稿快照，取消保存不会重载或改写 Markdown', async () => {
  await open();
  await act(async () => useNoteDrafts.getState().edit(key, '# 导出我的最新修改'));
  const save = vi.spyOn(source, 'save');
  const acquire = vi.spyOn(source, 'acquire');
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="导出 PDF"]')!.click(),
  );
  expect(window.dela!.workspace.exportMarkdownPdf).toHaveBeenCalledWith(key, '# 导出我的最新修改');
  expect(container.querySelector('pre')?.textContent).toBe('# 导出我的最新修改');
  expect(useNoteDrafts.getState().drafts[key]?.saved).toBe('old');
  expect(save).not.toHaveBeenCalled();
  expect(acquire).not.toHaveBeenCalled();
});

it('外部读取失败后，重试仍需确认才可放弃未保存文本', async () => {
  await open();
  await act(async () => source.edit(key, '保留我的草稿'));
  vi.mocked(window.dela!.workspace.read).mockRejectedValueOnce(new Error('文件读取失败'));
  await act(async () => changed!());
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('文件读取失败');
  disk = { ...disk, text: '磁盘版本', revision: 'r2' };
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[role="alert"] button')!.click(),
  );
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain('未保存');
  expect(useNoteDrafts.getState().drafts[key]?.text).toBe('保留我的草稿');
  await act(async () =>
    Array.from(dialog.querySelectorAll('button'))
      .find((button) => button.textContent === '重新载入')!
      .click(),
  );
  expect(useNoteDrafts.getState().drafts[key]?.text).toBe('磁盘版本');
});
