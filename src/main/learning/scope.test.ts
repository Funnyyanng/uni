import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { learningScopeSchema } from '../../shared/learning-scope';

const fixture = vi.hoisted(() => ({
  root: '',
  sourcePath: '',
  notePath: '',
  version: '2026-11-01',
  sourceHash: '',
  outline: {} as object,
  jobs: 0,
  ensured: false,
  aliasedOutput: false,
  escapedOutline: false,
}));
fixture.root = realpathSync(mkdtempSync(join(tmpdir(), 'dela-learning-scope-')));
vi.mock('../agent/skills', () => ({
  ensureBuiltinSkills: () => {
    fixture.ensured = true;
  },
}));
vi.mock('./index', () => ({
  getLearningCourses: () => [
    {
      id: 1,
      directory: fixture.root,
      sources: [
        {
          sourceId: 'file:1',
          title: '第一章',
          localPath: fixture.sourcePath,
          revision: fixture.sourceHash,
          version: fixture.version,
        },
        {
          sourceId: 'file:2',
          title: '第二章',
          localPath: join(fixture.root, '第二课件.pdf'),
          revision: fixture.sourceHash,
          version: fixture.version,
        },
      ],
    },
  ],
  queryLearningRecords: () => [
    { id: 'note-1', courseId: 1, path: fixture.notePath, title: '正式笔记' },
  ],
}));
vi.mock('../resources', () => ({
  prepareDocumentResource: async (ref: { id: string }) => {
    if (!fixture.ensured) throw new Error('the bundled reader was not synchronized');
    const output = join(fixture.root, `job-${++fixture.jobs}`);
    mkdirSync(output);
    const input = join(output, 'input');
    copyFileSync(ref.id, input);
    const outlinePath = join(output, 'outline.json');
    if (fixture.escapedOutline) {
      const unrelated = join(fixture.root, 'unrelated.json');
      writeFileSync(unrelated, JSON.stringify(fixture.outline));
      symlinkSync(unrelated, outlinePath);
    } else writeFileSync(outlinePath, JSON.stringify(fixture.outline));
    const script = join(output, 'reader.cjs');
    writeFileSync(
      script,
      `process.stdout.write(JSON.stringify({outline:${JSON.stringify(join(output, 'outline.json'))}}));`,
    );
    const alias = `${output}-alias`;
    if (fixture.aliasedOutput) symlinkSync(output, alias, 'dir');
    return {
      jobId: output,
      output: fixture.aliasedOutput ? alias : output,
      input,
      python: process.execPath,
      script,
    };
  },
  releaseDocumentResource: async (path: string) => {
    rmSync(path, { recursive: true });
  },
}));
import { inspectLearningScopeItem, validateLearningScope } from './scope';

beforeEach(() => {
  fixture.ensured = false;
  fixture.aliasedOutput = false;
  fixture.escapedOutline = false;
  rmSync(fixture.root, { force: true, recursive: true });
  mkdirSync(fixture.root);
  fixture.sourcePath = join(fixture.root, '课件.pdf');
  fixture.notePath = join(fixture.root, '正式笔记.md');
  writeFileSync(fixture.sourcePath, 'source content');
  copyFileSync(fixture.sourcePath, join(fixture.root, '第二课件.pdf'));
  writeFileSync(fixture.notePath, '# chapter\nmy comments');
  fixture.sourceHash = createHash('sha256').update(readFileSync(fixture.sourcePath)).digest('hex');
  fixture.outline = {
    kind: 'pdf',
    unitCount: 3,
    units: [1, 2, 3].map((number) => ({ number, titleCandidate: `Page ${number}` })),
  };
});
afterAll(() => rmSync(fixture.root, { recursive: true, force: true }));

it('normalizes identical scopes and overlapping pages without adding any pages', () => {
  const item = {
    kind: 'source',
    id: 'file:1',
    title: '课件',
    path: fixture.sourcePath,
    version: fixture.version,
  };
  const parsed = learningScopeSchema.parse({
    courseId: 1,
    items: [
      {
        ...item,
        selection: {
          kind: 'pages',
          ranges: [
            { start: 5, end: 6 },
            { start: 1, end: 2 },
          ],
        },
      },
      { ...item, selection: { kind: 'pages', ranges: [{ start: 2, end: 3 }] } },
    ],
  });
  expect(parsed.items).toHaveLength(1);
  expect(parsed.items[0]!.selection).toEqual({
    kind: 'pages',
    ranges: [
      { start: 1, end: 3 },
      { start: 5, end: 6 },
    ],
  });
});

it('validates actual file pages and supplies the exact reader range', async () => {
  const outline = await inspectLearningScopeItem({ courseId: 1, kind: 'source', id: 'file:1' });
  expect(outline.unitCount).toBe(3);
  const scope = {
    courseId: 1,
    items: [{ ...outline, selection: { kind: 'pages', ranges: [{ start: 2, end: 3 }] } }],
  };
  const checked = await validateLearningScope(scope);
  expect(checked.items[0]!.readerSelection).toEqual({ option: '--text-pages', value: '2-3' });
  scope.items[0]!.selection.ranges[0]!.end = 4;
  await expect(validateLearningScope(scope)).rejects.toThrow('超出文件');
});

it('accepts the canonical reader path for an aliased task directory without allowing an escaped outline', async () => {
  fixture.aliasedOutput = true;
  const outline = await inspectLearningScopeItem({ courseId: 1, kind: 'source', id: 'file:1' });
  expect(outline.unitKind).toBe('pages');
  expect(outline.unitCount).toBe(3);
  fixture.escapedOutline = true;
  const rejected = await inspectLearningScopeItem({ courseId: 1, kind: 'source', id: 'file:1' });
  expect(rejected.unitKind).toBe('file');
  expect(rejected.warning).toContain('无效位置');
});

it('keeps each of two selected files confined to its own selected pages', async () => {
  const first = await inspectLearningScopeItem({ courseId: 1, kind: 'source', id: 'file:1' });
  const second = await inspectLearningScopeItem({ courseId: 1, kind: 'source', id: 'file:2' });
  const result = await validateLearningScope({
    courseId: 1,
    items: [
      { ...first, selection: { kind: 'pages', ranges: [{ start: 1, end: 1 }] } },
      { ...second, selection: { kind: 'pages', ranges: [{ start: 2, end: 3 }] } },
    ],
  });
  expect(result.items.map((item) => [item.id, item.readerSelection?.value])).toEqual([
    ['file:1', '1'],
    ['file:2', '2-3'],
  ]);
});

it('detects changed content even if the upstream version is unchanged, and rejects stale note versions', async () => {
  const source = await inspectLearningScopeItem({ courseId: 1, kind: 'source', id: 'file:1' });
  writeFileSync(fixture.sourcePath, 'changed content');
  await expect(
    validateLearningScope({ courseId: 1, items: [{ ...source, selection: { kind: 'all' } }] }),
  ).rejects.toThrow('资料内容已变化');
  const note = await inspectLearningScopeItem({ courseId: 1, kind: 'note', id: 'note-1' });
  writeFileSync(fixture.notePath, '# chapter\nmy newer comments');
  await expect(
    validateLearningScope({ courseId: 1, items: [{ ...note, selection: { kind: 'all' } }] }),
  ).rejects.toThrow('重新确认');
});

it('groups parser chunks under real headings and never offers automatic chunks as chapters', async () => {
  fixture.outline = {
    kind: 'docx',
    unitCount: 3,
    units: [
      { number: 1, titleCandidate: '序言', blockStart: 1, blockEnd: 1 },
      {
        number: 2,
        titleCandidate: '第一章',
        sectionTitle: '第一章',
        sectionStart: 2,
        blockStart: 2,
        blockEnd: 5,
      },
      {
        number: 3,
        titleCandidate: '续文',
        sectionTitle: '第一章',
        sectionStart: 2,
        blockStart: 6,
        blockEnd: 8,
      },
    ],
  };
  const outline = await inspectLearningScopeItem({ courseId: 1, kind: 'source', id: 'file:1' });
  expect(outline.sections).toEqual([
    { id: 'section:2', title: '第一章', unitNumbers: [2, 3], blockStart: 2, blockEnd: 8 },
  ]);
  const checked = await validateLearningScope({
    courseId: 1,
    items: [{ ...outline, selection: { kind: 'sections', sectionIds: ['section:2'] } }],
  });
  expect(checked.items[0]!.readerSelection).toEqual({ option: '--sections', value: '2,3' });
  fixture.outline = {
    kind: 'text',
    unitCount: 1,
    units: [{ number: 1, titleCandidate: 'This is ordinary text', startLine: 1, endLine: 50 }],
  };
  const unstructured = await inspectLearningScopeItem({
    courseId: 1,
    kind: 'source',
    id: 'file:1',
  });
  expect(unstructured.unitKind).toBe('file');
  expect(unstructured.sections).toEqual([]);
});

it('rejects a source whose registered path escapes the course through a link', async () => {
  const actual = fixture.sourcePath;
  fixture.sourcePath = join(fixture.root, 'linked.pdf');
  symlinkSync(actual, fixture.sourcePath);
  await expect(
    inspectLearningScopeItem({ courseId: 1, kind: 'source', id: 'file:1' }),
  ).rejects.toThrow('真实路径');
});
