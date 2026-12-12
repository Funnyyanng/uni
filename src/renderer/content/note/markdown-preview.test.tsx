// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { noteAssetUrl } from '../../../shared/note-files';
import { MarkdownPreview } from './MarkdownPreview';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('阅读模式渲染标题、表格、公式及同目录图片，并保留安全的 URL 过滤', async () => {
  const value = [
    '# 课程笔记',
    '',
    '| 项目 | 金额 |',
    '| --- | --- |',
    '| 现金流 | 100 |',
    '',
    '公式 $x^2$。',
    '',
    '$$\nV = \\frac{FCF}{r-g}\n$$',
    '',
    '![课件截图](assets/截图%201.png)',
    '',
    '[危险链接](javascript:alert%281%29)',
    '',
    '<script>alert(1)</script>',
  ].join('\n');

  await act(async () =>
    root.render(
      <MarkdownPreview entryId="/courses/note.md" value={value} scroll={0} onScroll={() => {}} />,
    ),
  );

  expect(host.querySelector('h1')?.textContent).toBe('课程笔记');
  expect(host.querySelector('td')?.textContent).toBe('现金流');
  expect(host.querySelectorAll('.katex')).toHaveLength(2);
  expect(host.querySelector('img')?.getAttribute('src')).toBe(
    noteAssetUrl('/courses/note.md', 'assets/截图 1.png'),
  );
  expect(host.querySelector('script')).toBeNull();
  expect(host.querySelector('a[href^="javascript:"]')).toBeNull();
  expect(host.querySelector('[contenteditable]')).toBeNull();
});

it('keeps each note image rooted in that note even when identical markdown is reused', async () => {
  const value = '![示例](figures/same.png)';
  await act(async () =>
    root.render(
      <div>
        <MarkdownPreview
          entryId="/courses/one/note.md"
          value={value}
          scroll={0}
          onScroll={() => {}}
        />
        <MarkdownPreview
          entryId="/courses/two/note.md"
          value={value}
          scroll={0}
          onScroll={() => {}}
        />
      </div>,
    ),
  );
  expect([...host.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual([
    noteAssetUrl('/courses/one/note.md', 'figures/same.png'),
    noteAssetUrl('/courses/two/note.md', 'figures/same.png'),
  ]);
  await act(async () =>
    root.render(
      <MarkdownPreview
        entryId="/courses/three/note.md"
        value={value}
        scroll={0}
        onScroll={() => {}}
      />,
    ),
  );
  expect(host.querySelector('img')?.getAttribute('src')).toBe(
    noteAssetUrl('/courses/three/note.md', 'figures/same.png'),
  );
  await act(async () =>
    root.render(
      <MarkdownPreview
        entryId="/courses/four/note.md"
        value={value}
        scroll={0}
        onScroll={() => {}}
      />,
    ),
  );
  expect(host.querySelector('img')?.getAttribute('src')).toBe(
    noteAssetUrl('/courses/four/note.md', 'figures/same.png'),
  );
});

it('文首属性和提示块可与表格、中文、公式共用，普通引用保留', async () => {
  const value = [
    '---',
    '课程: 公司金融学',
    '复习:',
    '  重点: [现值, 终值]',
    '---',
    '# 折现',
    '',
    '> [!TIP]',
    '> 记住 $PV=FV/(1+r)$。',
    '',
    '> [!WARNING]',
    '> 检查期间和利率。',
    '',
    '> 一般引用',
  ].join('\r\n');
  await act(async () =>
    root.render(
      <MarkdownPreview entryId="/notes/one.md" value={value} scroll={0} onScroll={() => {}} />,
    ),
  );
  expect([...host.querySelectorAll('td')].map((item) => item.textContent)).toEqual([
    '课程',
    '公司金融学',
    '复习.重点[0]',
    '现值',
    '复习.重点[1]',
    '终值',
  ]);
  expect(host.querySelectorAll('aside')).toHaveLength(2);
  expect(host.querySelector('aside')?.textContent).toContain('提示');
  expect(host.querySelector('aside .katex')).not.toBeNull();
  expect(host.querySelector('blockquote')?.textContent).toContain('一般引用');
  expect(host.textContent).not.toContain('[!TIP]');
});

it('保留外链安全检查，支持同名章节、跨文件锚点和带页码的 PDF 链接', async () => {
  const value = [
    '[本页](#定理-1) [笔记](../密码%20学.md#%E5%AE%9A%E7%90%86) [课件](file:///courses/one.pdf#page=42)',
    '',
    '[学校](https://www.sjtu.edu.cn) [危险](javascript:alert%281%29)',
    '',
    '# 定理',
    '',
    '## 定理',
  ].join('\n');
  const onOpenFile = vi.fn(async () => {});
  await act(async () =>
    root.render(
      <MarkdownPreview
        entryId="/notes/one.md"
        value={value}
        scroll={0}
        onScroll={() => {}}
        onOpenFile={onOpenFile}
      />,
    ),
  );
  const links = [...host.querySelectorAll<HTMLButtonElement>('button[role=link]')];
  expect(links.map((link) => link.textContent)).toEqual(['本页', '笔记', '课件']);
  expect(host.querySelector('a[href^="javascript:"]')).toBeNull();
  expect(host.querySelector('a[href^="file:"]')).toBeNull();
  expect(host.querySelector('[data-streamdown=link]')?.textContent).toBe('学校');
  const heading = host.querySelector('h2')!;
  vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 180, 0, 28));
  await act(async () => links.forEach((link) => link.click()));
  expect(host.querySelector('[role=region]')?.scrollTop).toBe(156);
  expect(onOpenFile).toHaveBeenNthCalledWith(1, '../%E5%AF%86%E7%A0%81%20%E5%AD%A6.md', '定理');
  expect(onOpenFile).toHaveBeenNthCalledWith(2, 'file:///courses/one.pdf', 'page=42');
});

it('打印时保留链接正文、属性和提示，不插入交互操作', async () => {
  await act(async () =>
    root.render(
      <MarkdownPreview
        entryId="/notes/one.md"
        controls={false}
        value={'---\n作者: 学生\n---\n\n> [!NOTE]\n> [参见附件](other.md)'}
        scroll={0}
        onScroll={() => {}}
      />,
    ),
  );
  expect(host.querySelector('button')).toBeNull();
  expect(host.querySelector('aside')?.textContent).toContain('参见附件');
  expect(host.querySelector('table')?.textContent).toContain('学生');
});

it('文首 YAML 格式有误时原样保留，正文仍然可读', async () => {
  await act(async () =>
    root.render(
      <MarkdownPreview
        value={'---\n课程: [无效\n---\n\n# 正文'}
        entryId="/notes/one.md"
        scroll={0}
        onScroll={() => {}}
      />,
    ),
  );
  await vi.waitFor(() => expect(host.querySelector('pre')?.textContent).toContain('课程: [无效'));
  expect(host.querySelector('h1')?.textContent).toBe('正文');
  expect(host.querySelector('table')).toBeNull();
});
