import { statSync } from 'node:fs';
import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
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
  document: vi.fn(),
  parse: vi.fn(),
}));
vi.mock('../../mineru', () => ({ parseMineruDocument: mocks.parse }));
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
vi.mock('../../resources', () => ({
  prepareDocumentResource: mocks.document,
  releaseDocumentResource: vi.fn(),
}));
vi.mock('../../agent/skills', () => ({ ensureBuiltinSkills: vi.fn() }));
vi.mock('../../canvas/local-bindings', () => ({
  localCanvasSignature: (path: string) => {
    const info = statSync(path, { bigint: true });
    return `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
  },
  localCanvasHash: async (path: string) => {
    const { readFile } = await import('node:fs/promises');
    return createHash('sha256')
      .update(await readFile(path))
      .digest('hex');
  },
}));

import {
  askCourse,
  indexMineruPdf,
  explainPassage,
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

it('explains only the selected passage without reading the course or creating a session', async () => {
  const passage = { title: '公司金融学.pdf', pages: [3], text: '利息税盾' };
  mocks.complete.mockResolvedValue('  利息抵税降低税负。 ');
  expect(await explainPassage(passage)).toBe('利息抵税降低税负。');
  expect(mocks.complete).toHaveBeenCalledTimes(1);
  expect(JSON.parse(mocks.complete.mock.calls[0]![2])).toEqual(passage);
  expect(mocks.courses).not.toHaveBeenCalled();
  expect(mocks.database).not.toHaveBeenCalled();
  mocks.complete.mockClear();
  await expect(explainPassage({ ...passage, text: '字'.repeat(4001) })).rejects.toThrow();
  await expect(explainPassage({ ...passage, pages: [0] })).rejects.toThrow();
  await expect(explainPassage({ ...passage, path: '/private/file.pdf' })).rejects.toThrow();
  mocks.provider.mockReturnValue(null);
  await expect(explainPassage(passage)).rejects.toThrow('启用模型');
  expect(mocks.complete).not.toHaveBeenCalled();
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

it('reuses decoded source text on warm searches and discards it as soon as the file changes', async () => {
  const prepare = vi.spyOn(db, 'prepare');
  const query = { courseId: 1, question: '利息税盾', searchOnly: true };
  expect((await askCourse(query)).citations[0]?.unit).toBe(2);
  expect(prepare.mock.calls.some(([sql]) => sql.includes('SELECT revision, body'))).toBe(true);
  prepare.mockClear();
  expect((await askCourse(query)).citations[0]?.unit).toBe(2);
  expect(prepare.mock.calls.some(([sql]) => sql.includes('SELECT revision, body'))).toBe(false);

  await writeFile(path, '新的材料已经替换原始文件。');
  const changed = await askCourse(query);
  expect(changed.citations).toEqual([]);
  expect(changed.sourceIssues?.[0]?.reason).toContain('版本已变化');
  expect(mocks.complete).not.toHaveBeenCalled();
  prepare.mockRestore();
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

it('keeps native text separate and renders only the pages needing vision, with cached targeted rechecks', async () => {
  const script = join(folder, 'fake-reader.cjs');
  const inputPath = join(folder, 'lecture.pdf');
  const output = join(folder, 'extracted');
  await writeFile(inputPath, body);
  await writeFile(
    script,
    `
    const { mkdirSync, writeFileSync } = require('node:fs');
    const { join } = require('node:path');
    const output = process.argv[process.argv.indexOf('--output') + 1];
    mkdirSync(output, { recursive: true });
    if (process.argv.includes('--render-only')) {
      if (process.argv.at(-1) !== '2,3') throw new Error('Should render only pages 2 and 3');
      for (const page of [2, 3]) writeFileSync(join(output, 'page-' + page + '.png'), 'page image');
      console.log(JSON.stringify({ status: 'rendered' }));
    } else {
      writeFileSync(join(output, 'content.md'), '纯文字原文\\n图表标题\\n');
      console.log(JSON.stringify({
        status: 'extracted', visualPages: [2, 3], missingPages: [3],
        pageIndex: [1, 2, 3].map(page => ({ page, startLine: page, endLine: page })),
      }));
    }
  `,
  );
  mocks.document.mockResolvedValue({
    jobId: 'test',
    python: process.execPath,
    script,
    input: inputPath,
    output,
  });
  mocks.courses.mockReturnValue([
    {
      id: 1,
      directory: folder,
      projectId: 'project',
      sources: [{ sourceId: 'file:1', revision, localPath: inputPath, title: '讲义.pdf' }],
    },
  ]);
  const transcribe = (page: number, text: string, conflicts: string[] = []) =>
    JSON.stringify({ page, status: 'readable', text, uncertainties: [], conflicts });
  mocks.complete
    .mockResolvedValueOnce(transcribe(2, '图表读数存疑', ['图中 4 与文字层 9 不同']))
    .mockResolvedValueOnce(transcribe(2, '图表读数为 4'))
    .mockResolvedValueOnce(transcribe(3, '扫描页正文'))
    .mockResolvedValueOnce(lecture([1, 2, 3]))
    .mockResolvedValueOnce(review);
  const sourceOnly = await askCourse({ courseId: 1, question: '纯文字原文', searchOnly: true });
  expect(sourceOnly.citations[0]).toMatchObject({ unit: 1, excerpt: '纯文字原文' });
  expect(mocks.complete).not.toHaveBeenCalled();
  expect(await compileCourseKnowledge(input)).toMatchObject({
    published: 0,
    failures: [expect.stringContaining('请选择图文补读')],
  });

  expect(await compileCourseKnowledge({ ...input, visual: true })).toMatchObject({
    published: 1,
    failures: [],
  });
  expect(mocks.complete.mock.calls.filter(([, , , options]) => options?.image)).toHaveLength(3);
  expect((await listCourseConcepts(1))[0]?.citations).toEqual([
    expect.objectContaining({ unit: 1, excerpt: '纯文字原文' }),
    expect.objectContaining({
      unit: 2,
      excerpt: '图表标题',
      visual: { text: '图表读数为 4', uncertainties: [] },
    }),
    expect.objectContaining({
      unit: 3,
      excerpt: '',
      visual: { text: '扫描页正文', uncertainties: [] },
    }),
  ]);
  expect(await compileCourseKnowledge({ ...input, visual: true })).toMatchObject({
    published: 1,
    added: 0,
    reused: 1,
    failures: [],
  });
  expect(await compileCourseKnowledge(input)).toMatchObject({ reused: 1, failures: [] });
  expect(
    (await askCourse({ courseId: 1, question: '扫描页正文', searchOnly: true })).citations,
  ).toEqual([]);
  const searchable = await askCourse({
    courseId: 1,
    question: '扫描页正文',
    searchOnly: true,
    includeVisual: true,
  });
  expect(searchable.citations[0]).toMatchObject({
    unit: 3,
    excerpt: '[视觉补读] 扫描页正文',
    visual: { text: '扫描页正文' },
  });
  expect(mocks.complete).toHaveBeenCalledTimes(5);
});

async function pdfFixture() {
  const pdf = join(folder, '讲义.pdf');
  const content = '%PDF-1.5\nTest fixture only';
  const hash = createHash('sha256').update(content).digest('hex');
  await writeFile(pdf, content);
  const course = mocks.courses()[0];
  const source = course.sources[0];
  Object.assign(source, { localPath: pdf, title: '讲义.pdf', revision: hash });
  return { course, source, pdf, hash };
}

it('indexes only explicitly requested MinerU pages while keeping native citations and lecture sources', async () => {
  const { course, source, pdf, hash } = await pdfFixture();
  const script = join(folder, 'local.cjs');
  await writeFile(
    script,
    `
    const { writeFileSync } = require('node:fs');
    const { join } = require('node:path');
    const output = process.argv[process.argv.indexOf('--output') + 1];
    writeFileSync(join(output, 'content.md'), '利息税盾');
    console.log(JSON.stringify({status:'extracted',pageIndex:[{page:1,startLine:1,endLine:1}],missingPages:[2]}));
  `,
  );
  mocks.document.mockResolvedValue({
    jobId: 'fixture',
    python: process.execPath,
    script,
    input: pdf,
    output: folder,
  });
  const query = { courseId: 1, question: '无风险利率', searchOnly: true };
  expect((await askCourse(query)).citations).toEqual([]);
  expect(mocks.parse).not.toHaveBeenCalled();
  mocks.parse.mockResolvedValue({
    pages: [
      { page: 1, text: '现金流量' },
      { page: 2, text: '无风险利率' },
      { page: 3, text: ' ' },
    ],
  });
  expect(await indexMineruPdf(course, source.sourceId, hash)).toBe(2);
  expect(mocks.parse).toHaveBeenCalledWith(await realpath(pdf), folder, undefined, false, hash);
  const indexed = await askCourse(query);
  expect(indexed.citations).toEqual([
    expect.objectContaining({ unit: 2, mineru: true, revision: hash, excerpt: '无风险利率' }),
  ]);
  expect((await askCourse({ ...query, question: '现金流量' })).citations[0]).toMatchObject({
    unit: 1,
    mineru: true,
  });
  const native = await askCourse({ ...query, question: '利息税盾' });
  expect(native.citations[0]).toMatchObject({ unit: 1, excerpt: '利息税盾' });
  expect(native.citations[0]?.mineru).toBeUndefined();
  expect(mocks.document).toHaveBeenCalledTimes(1);
  expect(mocks.complete).not.toHaveBeenCalled();
  mocks.complete.mockResolvedValueOnce(lecture([1, 2])).mockResolvedValueOnce(review);
  expect(await compileCourseKnowledge(input)).toMatchObject({ published: 1, failures: [] });
  const payload = JSON.parse(mocks.complete.mock.calls[0]![2]);
  expect(payload.evidence[0].text).toContain('利息税盾');
  expect(payload.evidence[0].text).toContain('现金流量');
  expect(payload.evidence[1]).toMatchObject({
    unit: 2,
    mineru: true,
    text: expect.stringContaining('待核对'),
  });
  expect((await listCourseConcepts(1))[0]?.citations[1]?.mineru).toBe(true);
  expect(mocks.parse).toHaveBeenCalledTimes(1);
  await writeFile(pdf, 'changed');
  source.revision = createHash('sha256').update('changed').digest('hex');
  expect((await askCourse(query)).citations).toEqual([]);
  expect(mocks.parse).toHaveBeenCalledTimes(1);
});

it('rejects stale, non-PDF, outside, interrupted and unpaged uploads without publishing stale evidence', async () => {
  const orig = mocks.courses()[0];
  await expect(indexMineruPdf(orig, 'file:1', revision)).rejects.toThrow('PDF');
  const { course, source, pdf, hash } = await pdfFixture();
  await expect(indexMineruPdf(course, source.sourceId, 'stale')).rejects.toThrow('版本');
  await expect(
    indexMineruPdf(course, source.sourceId, hash, AbortSignal.abort()),
  ).rejects.toThrow();
  const alias = join(folder, 'alias.pdf');
  await symlink(process.execPath, alias);
  source.localPath = alias;
  await expect(indexMineruPdf(course, source.sourceId, hash)).rejects.toThrow('课程目录');
  source.localPath = pdf;
  expect(mocks.parse).not.toHaveBeenCalled();
  mocks.parse.mockResolvedValueOnce({ pages: [], markdown: 'unpaged' });
  await expect(indexMineruPdf(course, source.sourceId, hash)).rejects.toThrow('页码');
  mocks.parse.mockImplementationOnce(async () => {
    await writeFile(pdf, 'changed');
    return { pages: [{ page: 1, text: '现金流量' }] };
  });
  await expect(indexMineruPdf(course, source.sourceId, hash)).rejects.toThrow('变化');
  await expect(indexMineruPdf(course, source.sourceId, hash)).rejects.toThrow('版本');
  expect(mocks.parse).toHaveBeenCalledTimes(2);
  expect(
    (await askCourse({ courseId: 1, question: '现金流量', searchOnly: true })).citations,
  ).toEqual([]);
});
