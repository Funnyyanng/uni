// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LearningCourse, LearningNote, LearningPracticeCard } from '../../../shared/learning';
import type { LearningScope, LearningScopeOutline } from '../../../shared/learning-scope';
import { LearningScopePicker, parsePageRanges } from './LearningScopePicker';
import { PracticeReview } from './PracticeReview';
import { NoteHistory } from './NoteHistory';
import { LearningStudyPanel } from './LearningStudyPanel';

const course: LearningCourse = {
  id: 1,
  name: '密码学',
  projectId: 'project',
  directory: '/courses/密码学',
  workingDirectory: '/work/1',
  sources: [
    {
      sourceId: 'pdf',
      title: '讲义.pdf',
      kind: 'file',
      localPath: '/courses/密码学/课件/讲义.pdf',
      version: 'v1',
      revision: 'hash-pdf',
    },
    {
      sourceId: 'ppt',
      title: '幻灯片.pptx',
      kind: 'file',
      localPath: '/courses/密码学/课件/幻灯片.pptx',
      version: 'v1',
      revision: 'hash-ppt',
    },
    {
      sourceId: 'txt',
      title: '参考.txt',
      kind: 'file',
      localPath: '/courses/密码学/课件/参考.txt',
      version: 'v1',
      revision: 'hash-txt',
    },
  ],
};
const note: LearningNote = {
  id: 'note',
  courseId: 1,
  title: '课程笔记',
  path: '/courses/密码学/学习笔记/笔记.md',
  revision: 'current',
  coveredSources: [],
  warnings: [],
  updatedAt: '2026-11-01T08:00:00Z',
};
const card: LearningPracticeCard = {
  id: 'practice',
  courseId: 1,
  prompt: '说明密钥的作用',
  answer: '参考答案',
  knowledge: '概念说明',
  strategy: '先分析条件',
  pitfalls: '不要混淆公钥与私钥',
  sourceIds: ['pdf'],
  scope: {
    courseId: 1,
    items: [
      {
        kind: 'source',
        id: 'pdf',
        title: '讲义',
        path: course.sources[0]!.localPath!,
        version: 'hash-pdf',
        selection: { kind: 'pages', ranges: [{ start: 2, end: 3 }] },
      },
    ],
  },
  revision: 'v1',
  dueAt: '2026-10-01',
  updatedAt: '2026-11-01',
  intervalDays: 1,
  successfulAttempts: 0,
  attempts: [],
  selfReviews: [],
  versions: [],
  origin: 'generated',
  verification: 'needs_check',
};
const inspect = vi.fn();
const inspectNote = vi.fn();
const readVersion = vi.fn();
const restore = vi.fn();
const queryPractice = vi.fn();
const getPractice = vi.fn();
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  inspect.mockImplementation(async ({ kind, id }) => {
    const source = course.sources.find((item) => item.sourceId === id)!;
    return {
      kind,
      id,
      title: source.title,
      path: source.localPath!,
      version: source.revision,
      unitKind: id === 'txt' ? 'file' : id === 'ppt' ? 'slides' : 'pages',
      unitCount: id === 'txt' ? 0 : 10,
      sections: [],
      ...(id === 'txt' ? { warning: '未识别章节' } : {}),
    } satisfies LearningScopeOutline;
  });
  inspectNote.mockResolvedValue({
    path: note.path,
    exists: true,
    revision: 'current',
    bytes: 40,
    versions: [{ revision: 'before', savedAt: '2026-10-31T08:00:00Z', summary: '补充第二节推导' }],
  });
  readVersion.mockImplementation(async ({ revision }) => ({
    path: note.path,
    revision: revision ?? 'current',
    text: revision ? '# 第一节\n保留我的批注\n' : '# 第一节\n保留我的批注\n# 第二节\n补充推导\n',
    current: !revision,
  }));
  restore.mockResolvedValue({ path: note.path, revision: 'before', restored: true });
  getPractice.mockResolvedValue(card);
  queryPractice.mockResolvedValue({ items: [], total: 0, offset: 0, limit: 50 });
  window.dela = {
    learning: {
      queryNotes: async () => ({ items: [], total: 0, offset: 0, limit: 50 }),
      inspectScopeItem: inspect,
      inspectNote,
      readNoteVersion: readVersion,
      restoreNote: restore,
      queryPractice,
      getPractice,
    },
  } as unknown as typeof window.dela;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete window.dela;
  vi.unstubAllGlobals();
});
function button(label: string) {
  const value = [...host.querySelectorAll('button')].find((item) =>
    item.textContent?.includes(label),
  );
  if (!value) throw new Error(`Missing ${label}`);
  return value;
}
async function change(selector: string, value: string) {
  await act(async () => {
    const input = host.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
    const prototype =
      input.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(
      new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }),
    );
  });
}
function Picker() {
  const [scope, setScope] = useState<LearningScope>({ courseId: 1, items: [] });
  const [valid, setValid] = useState(false);
  return (
    <>
      <LearningScopePicker
        course={course}
        value={scope}
        onChange={setScope}
        onValidChange={setValid}
        refresh={0}
      />
      <output data-valid={valid}>{JSON.stringify(scope)}</output>
    </>
  );
}

it('validates actual page numbers without silently widening malformed ranges', () => {
  expect(parsePageRanges('5, 1-3, 3–4', 10)).toEqual([{ start: 1, end: 5 }]);
  for (const value of ['', '0', '1-11', '5-2', '1-2-3', '2,', '第二页'])
    expect(() => parsePageRanges(value, 10)).toThrow();
});

it('retains independent PDF page ranges and PPT slide ranges and disables invalid scope', async () => {
  await act(async () => root.render(<Picker />));
  await act(async () =>
    host.querySelector<HTMLInputElement>('[aria-label="选择资料：讲义.pdf"]')!.click(),
  );
  await act(async () =>
    host.querySelector<HTMLInputElement>('[aria-label="选择资料：幻灯片.pptx"]')!.click(),
  );
  await change('[aria-label="讲义.pdf的范围方式"]', 'pages');
  expect(host.querySelector('output')!.getAttribute('data-valid')).toBe('false');
  await change('[aria-label="讲义.pdf的文件实际页码"]', '2-3, 7');
  await change('[aria-label="幻灯片.pptx的范围方式"]', 'pages');
  await change('[aria-label="幻灯片.pptx的幻灯片序号"]', '4-6');
  const scope = JSON.parse(host.querySelector('output')!.textContent!) as LearningScope;
  expect(scope.items.map((item) => [item.id, item.selection])).toEqual([
    [
      'pdf',
      {
        kind: 'pages',
        ranges: [
          { start: 2, end: 3 },
          { start: 7, end: 7 },
        ],
      },
    ],
    ['ppt', { kind: 'pages', ranges: [{ start: 4, end: 6 }] }],
  ]);
  expect(scope.items.map((item) => item.version)).toEqual(['hash-pdf', 'hash-ppt']);
  expect(host.querySelector('output')!.getAttribute('data-valid')).toBe('true');
  await change('[aria-label="幻灯片.pptx的幻灯片序号"]', '4-60');
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('1–10');
  expect(host.querySelector('output')!.getAttribute('data-valid')).toBe('false');
});

it('offers only explicit whole-file selection when chapters cannot be recognized', async () => {
  await act(async () => root.render(<Picker />));
  await act(async () =>
    host.querySelector<HTMLInputElement>('[aria-label="选择资料：参考.txt"]')!.click(),
  );
  expect(
    [...host.querySelector<HTMLSelectElement>('[aria-label="参考.txt的范围方式"]')!.options].map(
      (option) => option.value,
    ),
  ).toEqual(['all']);
  expect(host.textContent).toContain('仅支持整份文件');
});

it('renders formulas, tables, code and source-relative images in independent explanations without any submission', async () => {
  const save = vi.fn();
  await act(async () =>
    root.render(
      <PracticeReview
        card={{
          ...card,
          knowledge:
            '$x^2 + y^2$\n\n|变量|意义|\n|---|---|\n|x|输入|\n\n```python\nprint(1)\n```\n\n![课程图](figures/chart.png)',
        }}
        course={course}
        onSubmit={save}
      />,
    ),
  );
  expect(host.querySelector('img')).toBeNull();
  await act(async () => button('知识点讲解').click());
  expect(host.querySelector('.katex')).not.toBeNull();
  expect(host.querySelector('table')).not.toBeNull();
  expect(host.querySelector('code')!.textContent).toContain('print');
  const url = new URL(host.querySelector('img')!.getAttribute('src')!);
  expect(url.protocol).toBe('dela-resource:');
  expect(url.searchParams.get('id')).toBe(course.sources[0]!.localPath);
  expect(decodeURIComponent(url.pathname)).toBe('/figures/chart.png');
  expect(host.textContent).not.toContain('参考答案');
  expect(save).not.toHaveBeenCalled();
});

it('shows historical attempts with their original question, answer and image base instead of current answers', async () => {
  const oldPath = '/courses/密码学/旧资料/旧版.md';
  const historical = {
    ...card,
    attempts: [
      {
        id: 'attempt',
        response: '当时的回答',
        createdAt: '2026-10-30',
        errorCause: '',
        revision: 'old',
        kind: 'response' as const,
      },
    ],
    versions: [
      {
        revision: 'old',
        prompt: '旧题目',
        answer: '旧答案 ![旧图](old.png)',
        knowledge: '',
        strategy: '',
        pitfalls: '',
        sourceIds: [],
        scope: {
          courseId: 1,
          items: [
            {
              kind: 'note' as const,
              id: 'old-note',
              title: '旧版',
              path: oldPath,
              version: 'old-sha',
              selection: { kind: 'all' as const },
            },
          ],
        },
        origin: 'generated' as const,
        verification: 'needs_check' as const,
        verificationEvidence: '',
        createdAt: '2026-10-30',
      },
    ],
  };
  getPractice.mockResolvedValue(historical);
  await act(async () =>
    root.render(<PracticeReview card={historical} course={course} onSubmit={vi.fn()} />),
  );
  await act(async () => button('查看历史记录').click());
  expect(host.textContent).toContain('旧题目');
  expect(host.textContent).toContain('旧答案');
  expect(new URL(host.querySelector('img')!.getAttribute('src')!).searchParams.get('id')).toBe(
    oldPath,
  );
});

it('compares note history and restores with the inspected current revision, preserving conflict feedback', async () => {
  const done = vi.fn();
  await act(async () => root.render(<NoteHistory note={note} onRestored={done} />));
  await act(async () => {
    const details = host.querySelector('details')!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
  expect(host.textContent).toContain('补充第二节推导');
  await change('select', 'before');
  expect(host.querySelector('[aria-label="笔记版本差异"]')!.textContent).toContain('保留我的批注');
  expect(host.querySelector('.text-green')!.textContent).toContain('补充推导');
  restore.mockRejectedValueOnce(new Error('笔记已变化，恢复操作未执行'));
  await act(async () => button('恢复此版本').click());
  expect(done).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('恢复操作未执行');
  await act(async () => button('恢复此版本').click());
  expect(restore).toHaveBeenLastCalledWith({
    courseId: 1,
    path: note.path,
    revision: 'before',
    expectedRevision: 'current',
  });
  expect(done).toHaveBeenCalledTimes(1);
});

it('paginates more than 200 questions and fetches details only when a question is opened', async () => {
  const summaries = Array.from({ length: 251 }, (_, index) => ({
    id: `card-${index}`,
    courseId: 1,
    prompt: `第${index + 1}题`,
    sourceIds: [],
    dueAt: '2026-10-01',
    updatedAt: 'v1',
    attemptCount: 0,
    selfReviewCount: 0,
    versionCount: 1,
  }));
  queryPractice.mockImplementation(async ({ offset = 0, limit = 50 }) => ({
    items: summaries.slice(offset, offset + limit),
    total: summaries.length,
    offset,
    limit,
  }));
  getPractice.mockResolvedValue({ ...card, id: 'card-200' });
  await act(async () =>
    root.render(
      <LearningStudyPanel
        course={course}
        tab="练习"
        onTabChange={vi.fn()}
        start={vi.fn()}
        starting={false}
        refresh={0}
        onClearGroup={vi.fn()}
        openFile={vi.fn()}
      />,
    ),
  );
  expect(host.textContent).toContain('1–50 / 251');
  expect(getPractice).not.toHaveBeenCalled();
  for (let i = 0; i < 4; i++) await act(async () => button('下一页').click());
  expect(host.textContent).toContain('201–250 / 251');
  expect(host.textContent).toContain('第201题');
  expect(queryPractice).toHaveBeenLastCalledWith(
    expect.objectContaining({ courseId: 1, offset: 200, limit: 50 }),
  );
  await act(async () => button('查看解析与自查').click());
  expect(getPractice).toHaveBeenCalledWith('card-200');
  await change('[aria-label="筛选练习记录"]', 'favorite');
  expect(queryPractice).toHaveBeenLastCalledWith(
    expect.objectContaining({ courseId: 1, offset: 0, favorite: true }),
  );
});
