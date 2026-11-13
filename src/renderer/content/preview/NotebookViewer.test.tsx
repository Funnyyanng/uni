// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import NotebookViewer from './NotebookViewer';

vi.mock('./CodeViewer', () => ({
  CodeViewer: ({ value }: { value: string }) => <pre data-raw>{value}</pre>,
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function open(value: string, resolveImage?: (src: string) => string) {
  await act(async () =>
    root.render(
      <NotebookViewer
        filename="lab.ipynb"
        value={value}
        scroll={0}
        onScroll={() => {}}
        resolveImage={resolveImage}
      />,
    ),
  );
}

async function press(label: string) {
  const button = Array.from(container.querySelectorAll('button')).find(
    (item) => item.textContent === label,
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

it('按顺序显示代码与说明，仅切换到 JSON 时显示原始输出文本', async () => {
  const raw = JSON.stringify({
    metadata: { kernelspec: { language: 'python' } },
    cells: [
      {
        cell_type: 'markdown',
        source: ['# 模型介绍\n', '<iframe src="https://example.invalid"></iframe>'],
      },
      {
        cell_type: 'code',
        source: 'return 42',
        outputs: [{ data: { 'text/html': '<b>存储的输出</b>' } }],
      },
    ],
  });
  await open(raw);
  expect(container.textContent).toContain('python · 2 个单元格');
  expect(container.querySelector('h1')?.textContent).toBe('模型介绍');
  expect(container.querySelector('code .hljs-keyword')?.textContent).toBe('return');
  expect(container.textContent).not.toContain('存储的输出');
  expect(container.querySelector('iframe')).toBeNull();
  await press('查看源码');
  expect(container.querySelector('code')?.textContent).toContain('# 模型介绍\n<iframe');
  await press('查看原始 JSON');
  expect(container.querySelector('[data-raw]')?.textContent).toBe(raw);
  expect(container.querySelector('iframe,b')).toBeNull();
  await press('查看单元格');
  expect(container.textContent).not.toContain('存储的输出');
});

it('支持讲义的本地插图，保留代码示例中文字，丢弃活动属性和外部地址', async () => {
  const resolve = vi.fn((src: string) =>
    src === 'bad.png'
      ? 'https://example.invalid/return'
      : `dela-resource://note-asset/${encodeURIComponent(src)}?id=lab`,
  );
  const source = [
    '<img src="images/1.png" width=400 onerror="alert(1)" alt="题图" />',
    '![第二张图](images/2%20a.png)',
    '<img src="https://example.invalid/image.png" >',
    '![上级](%2e%2e/out.png)',
    '![不可用](bad.png)',
    '```html\n<img src="example.png" />\n```',
  ].join('\n\n');
  await open(JSON.stringify({ cells: [{ cell_type: 'markdown', source }] }), resolve);
  const images = [...container.querySelectorAll('img')];
  expect(images.map((image) => image.alt)).toEqual(['题图', '第二张图']);
  expect(
    images.every(
      (image) => image.src.startsWith('dela-resource://') && !image.hasAttribute('onerror'),
    ),
  ).toBe(true);
  expect(resolve.mock.calls.map(([src]) => src)).toEqual([
    'images/1.png',
    'images/2 a.png',
    'bad.png',
  ]);
  expect(container.querySelector('code')?.textContent).toContain('<img src="example.png" />');
});

it('只显示折叠的纯文本输出并限制每个单元的预览长度', async () => {
  await open(
    JSON.stringify({
      cells: [
        {
          cell_type: 'code',
          source: 'saved()',
          outputs: [
            { output_type: 'stream', name: 'stdout', text: ['普通输出\n', '两行'] },
            {
              output_type: 'display_data',
              data: { 'text/plain': '<b>文本值</b>', 'text/html': '<iframe>活动输出</iframe>' },
            },
            { output_type: 'error', traceback: ['错误 A', '错误 B'] },
            { output_type: 'execute_result', data: { 'text/plain': 'x'.repeat(15_000) } },
          ],
        },
      ],
    }),
  );
  const details = container.querySelector('details')!;
  expect(details.open).toBe(false);
  expect(details.querySelector('pre')?.textContent).toContain(
    '普通输出\n两行\n<b>文本值</b>\n错误 A\n错误 B',
  );
  expect(details.querySelector('pre')?.textContent?.length).toBe(12_000);
  expect(details.textContent).not.toContain('活动输出');
  expect(details.querySelector('iframe,b')).toBeNull();
});

it.each([
  ['{', 'JSON 格式不完整'],
  ['{"cells":[{"cell_type":"code","source":7}]}', '第 1 个单元格'],
])('无法解析时仍可检查原文件', async (raw, reason) => {
  await open(raw);
  expect(container.querySelector('[role=alert]')?.textContent).toContain(reason);
  expect(container.querySelector('[data-raw]')?.textContent).toBe(raw);
});

it('长 Notebook 分页而不遗漏末尾单元，并在外部文件缩短后显示有效页', async () => {
  const cells = Array.from({ length: 21 }, (_, index) => ({
    cell_type: 'raw',
    source: `章节 ${index + 1}`,
  }));
  await open(JSON.stringify({ cells }));
  expect(container.querySelectorAll('section')).toHaveLength(20);
  await press('下一页');
  expect(container.querySelectorAll('section')).toHaveLength(1);
  expect(container.querySelector('code')?.textContent).toBe('章节 21');
  await open(JSON.stringify({ cells: cells.slice(0, 1) }));
  expect(container.querySelector('code')?.textContent).toBe('章节 1');
});
