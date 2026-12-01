import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  courses: vi.fn(),
  refresh: vi.fn(),
  complete: vi.fn(),
  provider: vi.fn(),
  database: vi.fn(),
}));
vi.mock('../../database', () => ({ getDatabase: mocks.database }));
vi.mock('../index', () => ({
  getLearningCourses: mocks.courses,
  refreshLearningSources: mocks.refresh,
}));
vi.mock('../../agent/providers', () => ({ getActiveLlmProvider: mocks.provider }));
vi.mock('../../agent/pi', () => ({
  completeCourseText: mocks.complete,
  courseModelIdentity: () => 'mock',
}));
vi.mock('../../resources', () => ({}));
vi.mock('../../canvas/local-bindings', () => ({
  localCanvasSignature: (path: string) => path,
  localCanvasHash: async (path: string) => {
    const { readFile } = await import('node:fs/promises');
    return createHash('sha256')
      .update(await readFile(path))
      .digest('hex');
  },
}));

import {
  askCourse,
  compileCourseKnowledge,
  listCourseConcepts,
  resolveCourseCitation,
  splitCourseText,
} from '../knowledge';

let db: Database.Database;
let folder: string;
let path: string;
const body = '# 资本结构\n\n可扣除的利息降低应纳税利润，形成利息税盾。';
const revision = createHash('sha256').update(body).digest('hex');

beforeEach(async () => {
  vi.resetAllMocks();
  db = new Database(':memory:');
  mocks.database.mockReturnValue(db);
  folder = await mkdtemp(join(tmpdir(), 'dela-course-knowledge-'));
  path = join(folder, '讲义.md');
  await writeFile(path, body);
  mocks.courses.mockReturnValue([
    {
      id: 1,
      directory: folder,
      projectId: 'project',
      sources: [{ sourceId: 'file:1', revision, localPath: path, title: '讲义.md' }],
    },
    { id: 2, directory: folder, projectId: 'other', sources: [] },
  ]);
  mocks.provider.mockReturnValue({ id: 'provider' });
});

afterEach(async () => {
  db.close();
  await rm(folder, { recursive: true, force: true });
});

it('takes PDF page numbers only from extractor metadata', () => {
  expect(
    splitCourseText('## PDF文件第 99 页\n税盾\n第二页', '.pdf', [
      { page: 1, startLine: 1, endLine: 2 },
      { page: 2, startLine: 3, endLine: 3 },
    ]),
  ).toEqual([
    { unit: 1, kind: 'page', text: '## PDF文件第 99 页\n税盾' },
    { unit: 2, kind: 'page', text: '第二页' },
  ]);
});

it('finds course-only body matches, maps citation IDs, and rejects a stale document', async () => {
  mocks.complete.mockResolvedValue('利息税盾来自利息抵扣【1】。');
  const result = await askCourse({ courseId: 1, question: '利息税盾是什么' });
  expect(result.answer).toContain('【1】');
  expect(result.citations[0]).toMatchObject({ sourceId: 'file:1', revision, unit: 2 });
  expect((await askCourse({ courseId: 2, question: '利息税盾' })).citations).toEqual([]);
  expect(await resolveCourseCitation({ courseId: 1, sourceId: 'file:1', revision })).toMatchObject({
    projectId: 'project',
  });
  await writeFile(path, '改过的文件');
  await expect(
    resolveCourseCitation({ courseId: 1, sourceId: 'file:1', revision }),
  ).rejects.toThrow('版本已变化');
});

function lecture(units: number[], cited = units) {
  return JSON.stringify({
    title: '资本结构与税盾',
    sections: {
      overview: `引自 ${cited.map((unit) => `【${unit}】`).join('')}`,
      concepts: '可抵扣利息带来税盾。',
      formulas: '税盾是可抵扣利息与税率的乘积。',
      workedExamples: '本组未提供',
      questions: '本组未提供',
    },
    keyPoints: [],
    units,
  });
}

const input = { courseId: 1, sourceIds: ['file:1'] };
const review = '{"approved":true,"issue":""}';

it('searches original text without calling the model', async () => {
  const result = await askCourse({ courseId: 1, question: '利息税盾', searchOnly: true });
  expect(result.citations[0]?.unit).toBe(2);
  expect(result.answer).toBe('');
  expect(mocks.complete).not.toHaveBeenCalled();
});

it('rejects missing inline citations and resumes at the first incomplete group', async () => {
  const source = ['资本结构', '债务融资', '公司所得税', '净利润', '利息税盾'].join('\n\n');
  const hash = createHash('sha256').update(source).digest('hex');
  await writeFile(path, source);
  mocks.courses.mockReturnValue([
    {
      id: 1,
      directory: folder,
      projectId: 'project',
      sources: [{ sourceId: 'file:1', revision: hash, localPath: path, title: '讲义.md' }],
    },
  ]);
  mocks.complete
    .mockResolvedValueOnce(lecture([1, 2, 3, 4]))
    .mockResolvedValueOnce(review)
    .mockResolvedValueOnce(lecture([5], []))
    .mockResolvedValueOnce(lecture([5], [99]));
  expect(await compileCourseKnowledge(input)).toMatchObject({
    added: 1,
    reused: 0,
    published: 0,
    failures: [expect.stringContaining('未准确覆盖')],
  });
  expect(await listCourseConcepts(1)).toEqual([]);
  mocks.complete.mockResolvedValueOnce(lecture([5])).mockResolvedValueOnce(review);
  expect(await compileCourseKnowledge(input)).toMatchObject({
    added: 1,
    reused: 1,
    published: 1,
    failures: [],
  });
  expect(
    (await listCourseConcepts(1)).flatMap(({ citations }) => citations.map(({ unit }) => unit)),
  ).toEqual([1, 2, 3, 4, 5]);
  expect(await compileCourseKnowledge(input)).toMatchObject({
    added: 0,
    reused: 2,
    published: 1,
    failures: [],
  });
  expect(mocks.complete).toHaveBeenCalledTimes(6);
});

it('resumes verification without asking the model to regenerate an already checked draft', async () => {
  mocks.complete
    .mockResolvedValueOnce(lecture([1, 2]))
    .mockRejectedValueOnce(new Error('复核连接中断'));
  expect(await compileCourseKnowledge(input)).toMatchObject({
    published: 0,
    failures: [expect.stringContaining('复核连接中断')],
  });
  expect(await listCourseConcepts(1)).toEqual([]);
  mocks.complete.mockResolvedValueOnce(review);
  expect(await compileCourseKnowledge(input)).toMatchObject({
    added: 1,
    published: 1,
    failures: [],
  });
  expect(mocks.complete).toHaveBeenCalledTimes(3);
});
