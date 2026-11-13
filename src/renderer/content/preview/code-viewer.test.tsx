// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { EditorView } from '@codemirror/view';
import { expect, it, vi } from 'vitest';
import { CodeViewer } from './CodeViewer';

it('可以直接搜索只读源码，并完整复制重读后的内容和原换行', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const writeText = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const render = async (value: string) =>
    act(async () =>
      root.render(<CodeViewer value={value} filename="sample.ts" scroll={0} onScroll={vi.fn()} />),
    );
  try {
    await render('const answer = 41;');
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-editor')!)!;
    expect(view.state.readOnly).toBe(true);
    expect(container.textContent).toContain('TypeScript');
    const buttons = container.querySelectorAll<HTMLButtonElement>('[role=toolbar] button');
    await act(async () => buttons[0]!.click());
    expect(container.querySelector('input[aria-label="查找"]')).not.toBeNull();
    expect(container.querySelector('input[name="replace"]')).toBeNull();

    const updated = 'const answer = 42;\r\nconsole.log(answer);\r\n';
    await render(updated);
    expect(view.state.doc.line(1).text).toBe('const answer = 42;');
    await act(async () => buttons[1]!.click());
    expect(writeText).toHaveBeenCalledWith(updated);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    Reflect.deleteProperty(navigator, 'clipboard');
    vi.unstubAllGlobals();
  }
});
