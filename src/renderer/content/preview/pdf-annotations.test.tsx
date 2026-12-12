// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PdfSelectionActions } from './PdfTools';
import {
  readPdfSelection,
  renderPdfMarks,
  quoteMarkdown,
  type PdfSelection,
} from './pdf-annotations';

vi.mock('../../features/learning/LearningMarkdown', () => ({
  LearningMarkdown: ({ children }: { children: string }) => <section>{children}</section>,
}));

const rect = { x1: 10, y1: 20, x2: 50, y2: 30, page: 2 };
const selection: PdfSelection = {
  text: '利息税盾\n现金流',
  rects: [rect, { ...rect, y1: 40, y2: 50 }, { ...rect, page: 3 }],
};
const explainPassage = vi.fn();
const saveNote = vi.fn();
const changeMark = vi.fn();
const close = vi.fn();
let mount: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('dela', { learning: { explainPassage } });
  mount = document.createElement('div');
  document.body.append(mount);
  root = createRoot(mount);
});

afterEach(async () => {
  await act(async () => root.unmount());
  mount.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function open(selected = selection) {
  return act(async () => {
    root.render(
      <PdfSelectionActions
        selection={selected}
        atTop={false}
        title="金融学.pdf"
        close={close}
        saveNote={saveNote}
        changeMark={changeMark}
        busy={false}
      />,
    );
  });
}

function button(label: string) {
  return [...mount.querySelectorAll('button')].find(
    (item) => item.textContent === label || item.getAttribute('aria-label') === label,
  )!;
}

it('copies each selected page only once and keeps the student note outside the quotation', () => {
  expect(quoteMarkdown('金融学.pdf', selection, '我的思路')).toBe(
    '> 利息税盾\n> 现金流\n>\n> —— 金融学.pdf · 第 2、3 页\n\n我的思路',
  );
});

it('treats Markdown links in PDF filenames and selected passages as quoted text', () => {
  const output = quoteMarkdown('![图](link)', { ...selection, text: '[原文](link)\r补充' });
  expect(output).toContain('!\\[图\\](link)');
  expect(output).toContain('\\[原文\\](link)');
  expect(output).toContain('\n> 补充');
});

it('draws each visible page only once after a zoom, then removes deleted highlights', () => {
  const page = document.createElement('div');
  page.append(document.createElement('canvas'));
  mount.append(page);
  const viewport = {
    convertToViewportPoint: (x: number, y: number) => [x * 2, 200 - y * 2],
    width: 200,
    height: 200,
  };
  const viewer = {
    viewer: mount,
    getPageView: (index: number) => (index === 1 ? { div: page, viewport } : undefined),
  } as unknown as PDFViewer;
  const marks = [{ ...selection, id: 'm', tone: 'green' as const, note: '' }];
  renderPdfMarks(viewer, marks);
  renderPdfMarks(viewer, marks, 2);
  const blocks = page.querySelectorAll<HTMLElement>('[data-pdf-highlights] > div');
  expect(blocks).toHaveLength(2);
  expect(blocks[0]!.style.left).toBe('10%');
  expect(blocks[0]!.style.top).toBe('70%');
  expect(blocks[0]!.style.width).toBe('40%');
  renderPdfMarks(viewer, []);
  expect(page.querySelector('[data-pdf-highlights]')).toBeNull();
});

it('does not capture selected content outside the PDF text layer', () => {
  const other = document.createElement('div');
  other.textContent = '个人备注';
  mount.append(other);
  const native = window.getSelection()!;
  native.selectAllChildren(other);
  expect(readPdfSelection(native, { viewer: mount } as unknown as PDFViewer)).toBeNull();
  native.removeAllRanges();
});

it('saves a coloured local highlight without contacting the model', async () => {
  changeMark.mockResolvedValue(true);
  await open();
  await act(async () => button('蓝色高亮').click());
  expect(changeMark).toHaveBeenCalledWith(
    expect.objectContaining({ ...selection, tone: 'blue', note: '' }),
  );
  expect(close).toHaveBeenCalledTimes(1);
  expect(explainPassage).not.toHaveBeenCalled();
});

it('requests an explanation only on demand, excludes the personal note, and keeps labeled AI output for export', async () => {
  explainPassage.mockResolvedValue('公式 $V=1$');
  await open();
  await act(async () => button('随记').click());
  await act(async () => {
    const input = mount.querySelector('textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      input,
      '个人笔记',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(explainPassage).not.toHaveBeenCalled();
  await act(async () => button('AI 解释').click());
  expect(explainPassage).toHaveBeenCalledWith({
    title: '金融学.pdf',
    text: selection.text,
    pages: [2, 3],
  });
  expect(mount.textContent).toContain('公式 $V=1$');
  await act(async () => button('另存为笔记').click());
  expect(saveNote).toHaveBeenCalledWith(
    expect.stringContaining('个人笔记\n\n**AI 解释**\n\n公式 $V=1$'),
  );
  expect(changeMark).not.toHaveBeenCalled();
});

it('does not silently truncate a long quote for explanation', async () => {
  await open({ ...selection, text: '字'.repeat(4001) });
  expect(button('AI 解释').disabled).toBe(true);
  expect(mount.textContent).toContain('4000');
  expect(explainPassage).not.toHaveBeenCalled();
});
