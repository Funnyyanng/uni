import { mkdtempSync, existsSync } from 'node:fs';
import { rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

const profile = vi.hoisted(() => ({ root: '' }));
profile.root = mkdtempSync(join(tmpdir(), 'dela-document-resource-'));
vi.mock('electron', () => ({ app: { getPath: () => profile.root } }));
vi.mock('../documents/runtime', () => ({
  DOCUMENT_SKILL: 'document-reading',
  assertDocumentDependency: vi.fn(),
  documentPython: () => 'component/python.exe',
}));
vi.mock('../canvas/api', () => ({
  canvasFilePath: vi.fn(),
  getSource: vi.fn(),
  cachedFile: vi.fn(),
  readCanvasPage: vi.fn(),
  readCanvasSource: vi.fn(() => {
    throw new Error('GUI preview must not be called');
  }),
}));
vi.mock('../workspace/api', () => ({
  workspaceFilePath: vi.fn(),
  importWorkspaceFiles: vi.fn(),
  entry: vi.fn(),
  readWorkspaceEntry: vi.fn(() => {
    throw new Error('GUI preview must not be called');
  }),
}));
vi.mock('../shuiyuan/api', () => ({ readShuiyuanSource: vi.fn() }));
vi.mock('../settings/prefs', () => ({ assertShuiyuanEnabled: vi.fn() }));
vi.mock('../mail/api', () => ({
  readMailMessage: vi.fn(async () => ({ attachments: [{ part: '1', filename: '报名.xlsx' }] })),
  saveMailAttachment: vi.fn(async (_id: number, _part: string, path: string) =>
    writeFile(path, 'attachment bytes'),
  ),
  mailAttachment: vi.fn(() => ({ attachment: { filename: '报名.xlsx' } })),
}));
import {
  prepareDocumentResource,
  readResourceContent,
  releaseDocumentResource,
} from '../resources';
import { entry, readWorkspaceEntry, workspaceFilePath } from '../workspace/api';
import { cachedFile, getSource, readCanvasPage, readCanvasSource } from '../canvas/api';
import { readShuiyuanSource } from '../shuiyuan/api';
import { readResourceTool } from '../agent/domain/read-resource';
import { assertDocumentDependency } from '../documents/runtime';

beforeEach(() => vi.clearAllMocks());
afterAll(() => rm(profile.root, { recursive: true, force: true }));

it('keeps an attachment copy alive until the skill explicitly releases its job', async () => {
  const job = await prepareDocumentResource({ type: 'attachment', messageId: 1, part: '1' });
  expect(await readFile(job.input, 'utf8')).toBe('attachment bytes');
  expect(job.output).toBe(join(dirname(job.input), 'output'));
  expect(
    JSON.parse(await readFile(join(dirname(job.input), 'document-cache.json'), 'utf8')),
  ).toEqual({
    directory: join(profile.root, 'document-reading-cache'),
  });
  expect(job.cache.enabled).toBe(true);
  await releaseDocumentResource(job.jobId);
  expect(existsSync(dirname(job.input))).toBe(false);
});

it('reads a snapshot and never removes the original workspace document', async () => {
  const source = join(profile.root, 'original.pdf');
  await writeFile(source, 'original document');
  vi.mocked(workspaceFilePath).mockResolvedValue(source);
  const job = await prepareDocumentResource({ type: 'workspace', id: source });
  await writeFile(source, 'edited after preparation');
  expect(await readFile(job.input, 'utf8')).toBe('original document');
  await releaseDocumentResource(job.jobId);
  expect(await readFile(source, 'utf8')).toBe('edited after preparation');
});

it('uses the active restored skill directory when preparing documents after a restore', async () => {
  const restored = join(profile.root, 'restored-skills');
  const marker = join(profile.root, 'restore-info.json');
  await mkdir(restored);
  await writeFile(marker, '{}');
  try {
    const job = await prepareDocumentResource({ type: 'attachment', messageId: 1, part: '1' });
    expect(job.script).toBe(join(restored, 'document-reading', 'scripts', 'read.py'));
    await releaseDocumentResource(job.jobId);
  } finally {
    await rm(marker);
    await rm(restored, { recursive: true });
  }
});

it('rejects cleanup traversal and checks the dependency before acquiring files', async () => {
  await expect(releaseDocumentResource('../original.pdf')).rejects.toThrow();
  vi.mocked(assertDocumentDependency).mockImplementationOnce(() => {
    throw new Error('missing component');
  });
  await expect(prepareDocumentResource({ type: 'workspace', id: 'missing.pdf' })).rejects.toThrow(
    'missing component',
  );
});

it.each(['slides.pptx', 'report.pdf'])(
  'returns a skill hint for %s without opening the file or querying GUI',
  async (name) => {
    const id = join(profile.root, name);
    vi.mocked(entry).mockReturnValue({
      id,
      name,
      kind: 'file',
      parentId: null,
      sourceId: null,
      updatedAt: '',
    });
    const result = await readResourceTool.execute({ ref: { type: 'workspace', id } });
    expect(result).toMatchObject({
      title: name,
      format: 'file',
      readable: false,
      hint: expect.stringContaining('document-reading'),
    });
    expect(workspaceFilePath).not.toHaveBeenCalled();
    expect(readWorkspaceEntry).not.toHaveBeenCalled();
  },
);

it('returns Canvas file metadata without downloading, identifying, or previewing it', async () => {
  vi.mocked(getSource).mockReturnValue({
    id: 'file:7',
    kind: 'file',
    courseId: 1,
    title: '课件.pptx',
    updatedAt: '2026-10-28T08:00:00Z',
  });
  const result = await readResourceTool.execute({ ref: { type: 'canvas', id: 'file:7' } });
  expect(result).toMatchObject({
    title: '课件.pptx',
    format: 'file',
    readable: false,
    revision: '2026-10-28T08:00:00Z',
    updatedAt: '2026-10-28T08:00:00Z',
  });
  expect(cachedFile).not.toHaveBeenCalled();
  expect(readCanvasSource).not.toHaveBeenCalled();
});

it('classifies extensionless and dotfiles by content: text is readable, binary gets the skill hint', async () => {
  const text = join(profile.root, '.env');
  const binary = join(profile.root, 'core');
  await writeFile(text, 'KEY=value\n');
  await writeFile(binary, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1, 2]));
  for (const [path, expected] of [
    [text, { format: 'text', text: 'KEY=value\n' }],
    [binary, { format: 'file', readable: false }],
  ] as const) {
    const name = basename(path);
    vi.mocked(entry).mockReturnValue({
      id: path,
      path,
      name,
      kind: 'file',
      parentId: null,
      sourceId: null,
      updatedAt: '',
    });
    vi.mocked(workspaceFilePath).mockResolvedValue(path);
    expect(await readResourceTool.execute({ ref: { type: 'workspace', id: path } })).toMatchObject(
      expected,
    );
  }
});

it('reads and paginates a note with its revision without querying GUI', async () => {
  const id = join(profile.root, 'note.md');
  await writeFile(id, 'abcdef');
  vi.mocked(entry).mockReturnValue({
    id,
    path: id,
    name: 'note.md',
    kind: 'file',
    parentId: null,
    sourceId: null,
    updatedAt: '',
  });
  vi.mocked(workspaceFilePath).mockResolvedValue(id);
  const result = await readResourceTool.execute({
    ref: { type: 'workspace', id },
    offset: 2,
    limit: 2,
  });
  expect(result).toMatchObject({
    format: 'markdown',
    text: 'cd',
    totalCharacters: 6,
    nextOffset: 4,
    revision: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(readWorkspaceEntry).not.toHaveBeenCalled();
});

it('preserves inline images for workspace and Canvas files', async () => {
  const id = join(profile.root, 'picture.jpg');
  await writeFile(id, Buffer.from([1, 2, 3]));
  vi.mocked(entry).mockReturnValue({
    id,
    path: id,
    name: 'picture.jpg',
    kind: 'file',
    parentId: null,
    sourceId: null,
    updatedAt: '',
  });
  vi.mocked(workspaceFilePath).mockResolvedValue(id);
  vi.mocked(getSource).mockReturnValue({
    id: 'file:8',
    courseId: 1,
    kind: 'file',
    title: 'picture.jpg',
    mime: 'image/jpeg',
  });
  vi.mocked(cachedFile).mockResolvedValue({ path: id, mime: 'image/jpeg' });
  for (const ref of [
    { type: 'workspace', id },
    { type: 'canvas', id: 'file:8' },
  ] as const) {
    expect(await readResourceTool.execute({ ref })).toMatchObject({
      format: 'image',
      images: [{ dataUrl: 'data:image/jpeg;base64,AQID', page: 1 }],
    });
  }
  expect(readWorkspaceEntry).not.toHaveBeenCalled();
  expect(readCanvasSource).not.toHaveBeenCalled();
});

it('reads linked Canvas pages and Shuiyuan sources through their body APIs', async () => {
  const id = join(profile.root, 'linked');
  const item = { id, name: 'linked', kind: 'source' as const, parentId: null, updatedAt: '' };
  vi.mocked(entry).mockReturnValue({ ...item, sourceId: 'page:1' });
  vi.mocked(getSource).mockReturnValue({
    id: 'page:1',
    courseId: 1,
    kind: 'page',
    title: '课程页面',
  });
  vi.mocked(readCanvasPage).mockResolvedValue({
    title: '课程页面',
    format: 'html',
    text: '<p>正文</p>',
    url: 'https://oc.sjtu.edu.cn/page',
    dueAt: undefined,
    updatedAt: undefined,
    assignmentRequirements: undefined,
  });
  expect(await readResourceContent({ type: 'workspace', id })).toMatchObject({
    title: '课程页面',
    text: '<p>正文</p>',
  });
  vi.mocked(entry).mockReturnValue({ ...item, sourceId: 'shuiyuan-topic:7' });
  vi.mocked(readShuiyuanSource).mockResolvedValue({
    title: '帖子',
    format: 'text',
    text: '缓存摘要',
  });
  expect(await readResourceContent({ type: 'workspace', id })).toMatchObject({
    title: '帖子',
    format: 'text',
    text: '缓存摘要',
  });
  expect(readWorkspaceEntry).not.toHaveBeenCalled();
  expect(readCanvasSource).not.toHaveBeenCalled();
});

it('returns attachment metadata without downloading it', async () => {
  const result = await readResourceTool.execute({
    ref: { type: 'attachment', messageId: 1, part: '1' },
  });
  expect(result).toMatchObject({ title: '报名.xlsx', format: 'file', readable: false });
  const { saveMailAttachment } = await import('../mail/api');
  expect(saveMailAttachment).not.toHaveBeenCalled();
});

it('returns Canvas assignment versions and explicit requirements with paginated description', async () => {
  vi.mocked(getSource).mockReturnValue({
    id: 'assignment:4',
    courseId: 1,
    kind: 'assignment',
    title: '实验报告',
  });
  const requirements = {
    submissionTypes: ['online_upload'],
    allowedExtensions: ['pdf'],
    allowedAttempts: 2,
    pointsPossible: 20,
    gradingType: 'points',
    rubric: [{ description: '推导', points: 10 }],
    rubricSettings: null,
    useRubricForGrading: true,
    peerReviews: false,
    unlockAt: null,
    lockAt: null,
    lockedForUser: false,
  };
  vi.mocked(readCanvasPage).mockResolvedValue({
    title: '实验报告',
    format: 'html',
    text: '<p>报告要求</p>',
    url: 'https://oc.sjtu.edu.cn/assignment/4',
    dueAt: null,
    updatedAt: '2026-10-28T10:00:00Z',
    assignmentRequirements: requirements,
  });
  expect(
    await readResourceTool.execute({ ref: { type: 'canvas', id: 'assignment:4' }, limit: 3 }),
  ).toMatchObject({
    revision: '2026-10-28T10:00:00Z',
    updatedAt: '2026-10-28T10:00:00Z',
    dueAt: null,
    text: '<p>',
    nextOffset: 3,
    assignmentRequirements: requirements,
  });
  vi.mocked(readCanvasPage).mockResolvedValue({
    title: '实验报告',
    format: 'html',
    text: '第一版',
    url: undefined,
    dueAt: undefined,
    updatedAt: null,
    assignmentRequirements: undefined,
  });
  const first = (await readResourceTool.execute({
    ref: { type: 'canvas', id: 'assignment:4' },
  })) as { revision: string };
  vi.mocked(readCanvasPage).mockResolvedValue({
    title: '实验报告',
    format: 'html',
    text: '第二版',
    url: undefined,
    dueAt: undefined,
    updatedAt: null,
    assignmentRequirements: undefined,
  });
  const second = (await readResourceTool.execute({
    ref: { type: 'canvas', id: 'assignment:4' },
  })) as { revision: string };
  expect(first.revision).toMatch(/^[a-f0-9]{64}$/);
  expect(first.revision).not.toBe(second.revision);
});
