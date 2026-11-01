import { execFile } from 'node:child_process';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { LearningNote } from '../../shared/learning';
import {
  learningScopeSchema,
  type LearningScopeOutline,
  type LearningScopeSection,
  type ResolvedLearningScopeItem,
} from '../../shared/learning-scope';
import { toolError, ToolError } from '../../shared/tool-errors';
import { localCanvasHash } from '../canvas/local-bindings';
import { prepareDocumentResource, releaseDocumentResource } from '../resources';

export const learningScopeItemTargetSchema = z.object({
  courseId: z.number().int().positive(),
  kind: z.enum(['source', 'note']),
  id: z.string().min(1).max(512),
});

const readerOutlineSchema = z.object({
  kind: z.enum(['pdf', 'pptx', 'docx', 'text']),
  unitCount: z.number().int().nonnegative(),
  units: z.array(
    z.object({
      number: z.number().int().positive(),
      titleCandidate: z.string(),
      sectionTitle: z.string().optional(),
      sectionStart: z.number().int().positive().optional(),
      startLine: z.number().int().positive().optional(),
      endLine: z.number().int().positive().optional(),
      blockStart: z.number().int().positive().optional(),
      blockEnd: z.number().int().positive().optional(),
    }),
  ),
});

const run = promisify(execFile);

export async function inspectLearningScopeItem(raw: unknown): Promise<LearningScopeOutline> {
  const input = learningScopeItemTargetSchema.parse(raw);
  const { getLearningCourses, queryLearningRecords } = await import('./index');
  const courses = getLearningCourses();
  const course = courses.find((candidate) => candidate.id === input.courseId);
  if (!course) throw toolError('NOT_FOUND', '课程尚未关联本地文件夹');
  let title: string;
  let path: string;
  let version: string;
  let expectedHash: string | undefined;
  if (input.kind === 'source') {
    const source = course.sources.find((candidate) => candidate.sourceId === input.id);
    if (!source) throw toolError('NOT_FOUND', '所选资料已不在这门课程中，请重新选择');
    if (!source.localPath) throw toolError('NOT_FOUND', `资料尚未下载：${source.title}`);
    title = source.title;
    path = source.localPath;
    version = source.revision;
    expectedHash = source.revision;
  } else {
    const note = (queryLearningRecords('notes', input.courseId, courses) as LearningNote[]).find(
      (candidate) => candidate.id === input.id,
    );
    if (!note) throw toolError('NOT_FOUND', '所选笔记已不在这门课程中，请重新选择');
    title = note.title;
    path = note.path;
    version = '';
  }
  const root = await realpath(course.directory);
  path = resolve(root, path);
  const rest = relative(root, path);
  if (!rest || rest === '..' || rest.startsWith(`..${sep}`) || isAbsolute(rest))
    throw toolError('INVALID_INPUT', '所选文件不在当前课程文件夹内');
  if ((await realpath(path)) !== path)
    throw toolError('INVALID_INPUT', '请选择课程文件的真实路径，不使用符号链接');
  const before = await stat(path);
  if (!before.isFile()) throw toolError('INVALID_INPUT', '请选择资料文件');
  const hash = await localCanvasHash(path);
  if (expectedHash && hash !== expectedHash)
    throw toolError('VERSION_CONFLICT', `资料内容已变化：${title}；请核对来源后重新选择范围`);
  if (input.kind === 'note') version = hash;
  const identity = { kind: input.kind, id: input.id, title, path, version };
  const wholeFile = (warning: string): LearningScopeOutline => ({
    ...identity,
    unitKind: 'file',
    unitCount: 0,
    sections: [],
    warning,
  });
  if (!['.pdf', '.pptx', '.docx', '.md', '.markdown', '.txt'].includes(extname(path).toLowerCase()))
    return wholeFile('该格式无法可靠识别页码或章节，仅支持整份文件');
  let document: Awaited<ReturnType<typeof prepareDocumentResource>> | undefined;
  try {
    const { ensureBuiltinSkills } = await import('../agent/skills');
    ensureBuiltinSkills();
    document = await prepareDocumentResource({ type: 'workspace', id: path });
    if ((await localCanvasHash(document.input)) !== hash)
      throw toolError('VERSION_CONFLICT', `文件正在变化：${title}；请重新选择范围`);
    const { stdout } = await run(
      document.python,
      [document.script, document.input, '--output', document.output, '--outline'],
      { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
    );
    const result = z.object({ outline: z.string() }).parse(JSON.parse(stdout));
    const outputRoot = await realpath(document.output);
    const outlinePath = await realpath(result.outline);
    if (relative(outputRoot, outlinePath) !== 'outline.json')
      throw toolError('OPERATION_FAILED', '文档目录返回了无效位置');
    const outline = readerOutlineSchema.parse(JSON.parse(await readFile(outlinePath, 'utf8')));
    const after = await stat(path);
    if (before.mtimeMs !== after.mtimeMs || before.size !== after.size || before.ino !== after.ino)
      throw toolError('VERSION_CONFLICT', `文件正在变化：${title}；请重新选择范围`);
    if (outline.kind === 'pdf' || outline.kind === 'pptx')
      return {
        ...identity,
        unitKind: outline.kind === 'pdf' ? 'pages' : 'slides',
        unitCount: outline.unitCount,
        sections: [],
      };
    const sections: LearningScopeSection[] = [];
    for (const unit of outline.units) {
      if (!unit.sectionTitle || !unit.sectionStart) continue;
      const id = `section:${unit.sectionStart}`;
      let section = sections.find((candidate) => candidate.id === id);
      if (!section) {
        section = {
          id,
          title: unit.sectionTitle,
          unitNumbers: [],
          ...(unit.startLine ? { startLine: unit.startLine } : {}),
          ...(unit.blockStart ? { blockStart: unit.blockStart } : {}),
        };
        sections.push(section);
      }
      section.unitNumbers.push(unit.number);
      if (unit.endLine) section.endLine = unit.endLine;
      if (unit.blockEnd) section.blockEnd = unit.blockEnd;
    }
    if (!sections.length) return wholeFile('未识别到明确章节，仅支持整份文件；不会猜测页码或章节');
    return { ...identity, unitKind: 'sections', unitCount: sections.length, sections };
  } catch (error) {
    if (error instanceof ToolError && error.code === 'VERSION_CONFLICT') throw error;
    const reason = error instanceof Error ? error.message : String(error);
    return wholeFile(`无法读取文档目录，仅支持整份文件：${reason.slice(0, 300)}`);
  } finally {
    if (document) await releaseDocumentResource(document.jobId);
  }
}

export async function validateLearningScope(raw: unknown) {
  const scope = learningScopeSchema.parse(raw);
  const items: ResolvedLearningScopeItem[] = [];
  for (const item of scope.items) {
    const outline = await inspectLearningScopeItem({
      courseId: scope.courseId,
      kind: item.kind,
      id: item.id,
    });
    if (outline.path !== item.path || outline.version !== item.version)
      throw toolError(
        'VERSION_CONFLICT',
        `所选资料或笔记已变化：${outline.title}；请返回范围选择器重新确认`,
      );
    const selection = item.selection;
    let selectedSections: LearningScopeSection[] = [];
    let selectionLabel = '整份文件';
    let readerSelection: ResolvedLearningScopeItem['readerSelection'] = null;
    if (selection.kind === 'pages') {
      if (!['pages', 'slides'].includes(outline.unitKind))
        throw toolError('INVALID_INPUT', `无法确认“${outline.title}”的实际页码，请重新选择范围`);
      if (selection.ranges.some((range) => range.end > outline.unitCount))
        throw toolError(
          'INVALID_INPUT',
          `“${outline.title}”只有 ${outline.unitCount} ${outline.unitKind === 'slides' ? '张幻灯片' : '页'}，所选范围超出文件`,
        );
      const value = selection.ranges
        .map((range) =>
          range.start === range.end ? String(range.start) : `${range.start}-${range.end}`,
        )
        .join(',');
      selectionLabel = `${outline.unitKind === 'slides' ? '幻灯片' : '文件实际页码'} ${value}`;
      readerSelection = { option: '--text-pages', value };
    } else if (selection.kind === 'sections') {
      if (outline.unitKind !== 'sections')
        throw toolError('VERSION_CONFLICT', `“${outline.title}”的章节无法确认，请重新选择范围`);
      selectedSections = outline.sections.filter((section) =>
        selection.sectionIds.includes(section.id),
      );
      if (selectedSections.length !== selection.sectionIds.length)
        throw toolError('VERSION_CONFLICT', `“${outline.title}”的所选章节已变化，请重新选择范围`);
      selectionLabel = selectedSections.map((section) => section.title).join('；');
      readerSelection = {
        option: '--sections',
        value: [...new Set(selectedSections.flatMap((section) => section.unitNumbers))]
          .sort((a, b) => a - b)
          .join(','),
      };
    } else selectedSections = outline.sections;
    items.push({
      ...item,
      title: outline.title,
      unitKind: outline.unitKind,
      unitCount: outline.unitCount,
      selectedSections,
      selectionLabel,
      readerSelection,
      ...(outline.warning ? { warning: outline.warning } : {}),
    });
  }
  return {
    scope: {
      ...scope,
      items: items.map(({ kind, id, title, path, version, selection }) => ({
        kind,
        id,
        title,
        path,
        version,
        selection,
      })),
    },
    items,
  };
}
