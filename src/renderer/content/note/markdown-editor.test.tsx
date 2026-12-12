// @vitest-environment jsdom
// 编辑器只回传用户改动的字节：换行符跟随文件，CRLF 文件改一处不会整篇变成 LF。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { undo } from '@codemirror/commands';
import { moveNoteView, noteViews } from './view-memory';
import { MarkdownEditor, lineSeparatorOf } from './MarkdownEditor';

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom 不实现 Range 排版，CodeMirror 在下一帧会调用这两个接口测量文字。
  Range.prototype.getClientRects ??= () => document.body.getClientRects();
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  noteViews.clear();
});

describe('lineSeparatorOf', () => {
  it('按第一个换行判定', () => {
    expect(lineSeparatorOf('a\r\nb\nc')).toBe('\r\n');
    expect(lineSeparatorOf('a\nb\r\nc')).toBe('\n');
    expect(lineSeparatorOf('单行')).toBe('\n');
    expect(lineSeparatorOf('\nb')).toBe('\n');
  });
});

describe('MarkdownEditor', () => {
  it('外部改写 CRLF 文件并追加内容后，按实际换行位置继续输入，支持磁盘换行变化', async () => {
    const onChange = vi.fn();
    const render = (value: string) =>
      act(async () =>
        root.render(
          <MarkdownEditor value={value} filename="a.md" onChange={onChange} onSave={() => {}} />,
        ),
      );
    await render('a\r\nbcd\r\nend');
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!;
    for (const text of [
      'a\r\nXcd\r\nend',
      'a\r\nXcd\r\nend\r\nlast',
      'a\nXcd\nend',
      'a\r\nXcd\r\nend',
    ]) {
      await render(text);
      expect(view.state.sliceDoc()).toBe(text);
    }
    expect(onChange).not.toHaveBeenCalled();
    await act(async () =>
      view.dispatch({ changes: { from: view.state.doc.line(2).to, insert: '!' } }),
    );
    expect(onChange).toHaveBeenCalledExactlyOnceWith('a\r\nXcd!\r\nend');
  });

  it('重命名后保持撤销历史、光标和滚动位置，新的编辑只写入当前目标', async () => {
    const before = vi.fn();
    const after = vi.fn();
    const editor = () =>
      EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!;
    await act(async () =>
      root.render(
        <MarkdownEditor
          value="old"
          editorStateKey="before"
          filename="before.md"
          onChange={before}
          onSave={() => {}}
        />,
      ),
    );
    await act(async () =>
      editor().dispatch({ changes: { from: 3, insert: '!' }, selection: { anchor: 4 } }),
    );
    editor().scrollDOM.scrollTop = 78;
    moveNoteView('before', 'after');
    await act(async () => root.render(null));
    await act(async () =>
      root.render(
        <MarkdownEditor
          value="old!"
          editorStateKey="after"
          filename="after.md"
          onChange={after}
          onSave={() => {}}
        />,
      ),
    );
    expect(editor().state.selection.main.head).toBe(4);
    expect(editor().scrollDOM.scrollTop).toBe(78);
    await act(async () => {
      expect(undo(editor())).toBe(true);
    });
    expect(before).toHaveBeenCalledExactlyOnceWith('old!');
    expect(after).toHaveBeenCalledExactlyOnceWith('old');
  });

  it.each([
    ['CRLF', '第一行\r\n第二行\r\n', '第一行\r\n第二行!\r\n'],
    ['LF', '第一行\n第二行\n', '第一行\n第二行!\n'],
  ])('%s 文件编辑一处后回传的正文只差这一处', async (_label, original, expected) => {
    const onChange = vi.fn();
    await act(async () =>
      root.render(
        <MarkdownEditor
          value={original}
          filename="a.txt"
          onChange={onChange}
          onSave={() => {}}
          onScroll={() => {}}
          scroll={0}
        />,
      ),
    );
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!;
    expect(view.state.sliceDoc()).toBe(original);
    // 编辑器内的位置不计 \r：在第二行行尾插入。
    const at = view.state.doc.line(2).to;
    await act(async () => view.dispatch({ changes: { from: at, insert: '!' } }));
    expect(onChange).toHaveBeenLastCalledWith(expected);
  });
});
