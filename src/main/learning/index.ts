import { app } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import type {
  LearningCourse,
  LearningNote,
  LearningPracticeCard,
  LearningPage,
  LearningPracticeVersion,
  LearningPracticeSummary,
  LearningState,
  LearningTask,
} from '../../shared/learning';
import { learningScopeSchema, type LearningScope } from '../../shared/learning-scope';
import { emitLearningUpdate } from './events';
import { toolError } from '../../shared/tool-errors';
import { getDatabase } from '../database';
import { getSource } from '../canvas/api';
import { getLocalCanvasSyncState } from '../canvas/local-sync';
import { learningSyncHistory } from './sync-history';
import {
  findLocalCanvasBindingPath,
  localCanvasHash,
  localCanvasPath,
  localCanvasSignature,
  readLocalCanvasBindings,
  saveLocalCanvasBindings,
  type LocalCanvasBinding,
} from '../canvas/local-bindings';
import {
  getLocalLearningSources,
  refreshLocalLearningSources,
  registerLocalLearningSourceSchema,
  registerLocalSource,
  verifyLocalLearningSource,
} from './local-sources';

export { registerLocalLearningSourceSchema } from './local-sources';

const id = z.string().trim().min(1).max(200);
const title = z.string().trim().min(1).max(300);
const pathSchema = z.string().trim().min(1).max(4000);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const courseId = z.number().int().positive();
const sourceVersion = z.object({ sourceId: id, version: z.string().min(1).max(512) }).strict();
const artifactSchema = z
  .object({
    id,
    path: pathSchema,
    revision: revision.nullable().default(null),
    description: z.string().max(2000).default(''),
  })
  .strict();
const requirementSchema = z
  .object({
    id,
    text: title,
    status: z.enum(['open', 'met']),
    deliverableIds: z.array(id).max(30).default([]),
    evidenceIds: z.array(id).max(30).default([]),
  })
  .strict();
const findingSchema = z
  .object({ id, text: z.string().trim().min(1).max(2000), status: z.enum(['open', 'closed']) })
  .strict();
const checkSchema = z
  .object({
    kind: z.enum(['requirements', 'sources', 'calculations']),
    status: z.enum(['passed', 'not_applicable']),
    description: z.string().trim().min(1).max(2000),
  })
  .strict();

export const saveLearningTaskSchema = z
  .object({
    id: z.string().uuid().optional(),
    courseId,
    title,
    assignmentSourceId: id.optional(),
    assignmentSourceVersion: z.string().min(1).max(512).optional(),
    dueAt: z.string().datetime().nullable().default(null),
    status: z.enum(['draft', 'checked']).default('draft'),
    requirements: z.array(requirementSchema).min(1).max(100),
    deliverables: z.array(artifactSchema).max(100).default([]),
    evidence: z.array(artifactSchema).max(100).default([]),
    findings: z.array(findingSchema).max(100).default([]),
    checks: z.array(checkSchema).max(3).default([]),
  })
  .strict();
export const saveLearningNoteSchema = z
  .object({
    courseId,
    title,
    path: pathSchema,
    coveredSources: z.array(sourceVersion).min(1).max(200),
    coveredScopes: z.array(learningScopeSchema).max(200).optional(),
  })
  .strict();
const practiceContentSchema = z.object({
  prompt: z.string().trim().min(1).max(20000),
  answer: z.string().trim().min(1).max(50000),
  knowledge: z.string().max(50000).default(''),
  strategy: z.string().max(50000).default(''),
  pitfalls: z.string().max(50000).default(''),
  sourceIds: z.array(id).max(30),
  scope: learningScopeSchema.optional(),
  origin: z.enum(['teacher', 'generated', 'legacy']).default('legacy'),
  verification: z.enum(['supported', 'needs_check']).default('needs_check'),
  verificationEvidence: z.string().max(5000).default(''),
});
export const saveLearningPracticeSchema = practiceContentSchema
  .extend({
    id: z.string().uuid().optional(),
    courseId,
    groupId: id.optional(),
    itemKey: id.optional(),
    origin: z.enum(['teacher', 'generated', 'legacy']).default('generated'),
  })
  .strict();
export const learningQuerySchema = z
  .object({
    courseId,
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(100).default(50),
    query: z.string().max(500).default(''),
  })
  .strict();
export const learningPracticeQuerySchema = learningQuerySchema.extend({
  groupId: id.optional(),
  sourceId: id.optional(),
  scope: learningScopeSchema.optional(),
  favorite: z.boolean().optional(),
  difficult: z.boolean().optional(),
  hasHistory: z.boolean().optional(),
  dueBefore: z.string().datetime().optional(),
});
export const learningSelfReviewSchema = z
  .object({
    cardId: z.string().uuid(),
    expectedRevision: revision.optional(),
    rating: z.enum(['understood', 'question', 'retry']).optional(),
    response: z.string().trim().max(10000).default(''),
    errorCause: z.string().max(2000).default(''),
    favorite: z.boolean().optional(),
    difficult: z.boolean().optional(),
  })
  .strict();
export const learningPracticeFlagsSchema = z
  .object({
    cardId: z.string().uuid(),
    favorite: z.boolean().optional(),
    difficult: z.boolean().optional(),
  })
  .strict();
export const practiceAttemptSchema = z
  .object({
    cardId: z.string().uuid(),
    expectedUpdatedAt: z.string().datetime().optional(),
    response: z.string().trim().min(1).max(10000),
    outcome: z.enum(['again', 'hard', 'good']),
    errorCause: z.string().max(2000).default(''),
    scheduleNext: z.boolean().default(false),
  })
  .strict();
export const inspectLearningFilesSchema = z
  .object({ courseId, paths: z.array(pathSchema).min(1).max(20) })
  .strict();

const storedTaskSchema = saveLearningTaskSchema.extend({
  id: z.string().uuid(),
  root: z.string(),
  updatedAt: z.string(),
  checkedAt: z.string().nullable(),
  signatures: z.record(z.string(), z.string()),
  assignmentSourceVersion: z.string().nullable().default(null),
});
const storedNoteSchema = saveLearningNoteSchema.extend({
  id: z.string().uuid(),
  root: z.string(),
  revision,
  signature: z.string(),
  updatedAt: z.string(),
});
const attemptSchema = practiceAttemptSchema
  .omit({ cardId: true, expectedUpdatedAt: true, scheduleNext: true })
  .extend({
    outcome: z.enum(['again', 'hard', 'good']).optional(),
    id: z.string().uuid(),
    createdAt: z.string(),
    revision: revision.nullable().default(null),
    kind: z.literal('response').default('response'),
  });
const practiceVersionSchema = practiceContentSchema.extend({ revision, createdAt: z.string() });
const selfReviewSchema = z.object({
  id: z.string().uuid(),
  kind: z.literal('self_review'),
  revision: revision.nullable(),
  rating: z.enum(['understood', 'question', 'retry']).optional(),
  errorCause: z.string(),
  createdAt: z.string(),
});
const storedPracticeSchema = saveLearningPracticeSchema.extend({
  origin: z.enum(['teacher', 'generated', 'legacy']).default('legacy'),
  revision: revision.optional(),
  versions: z.array(practiceVersionSchema).default([]),
  selfReviews: z.array(selfReviewSchema).default([]),
  favorite: z.boolean().default(false),
  difficult: z.boolean().default(false),
  id: z.string().uuid(),
  root: z.string(),
  dueAt: z.string(),
  intervalDays: z.number(),
  successfulAttempts: z.number(),
  attempts: z.array(attemptSchema),
  updatedAt: z.string(),
});
type StoredTask = z.infer<typeof storedTaskSchema>;
type StoredNote = z.infer<typeof storedNoteSchema>;
type StoredPractice = z.infer<typeof storedPracticeSchema>;

function records<T extends z.ZodType>(kind: string, schema: T): z.output<T>[] {
  const root = getLocalCanvasSyncState()?.root;
  const rows = getDatabase()
    .prepare('SELECT value FROM workspace_settings WHERE key LIKE ?')
    .all(`learning:${kind}:%`) as { value: string }[];
  return rows
    .map((row) => schema.parse(JSON.parse(row.value)))
    .filter((item) => (item as { root: string }).root === root);
}

function persist(kind: string, value: { id: string }) {
  getDatabase()
    .prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)')
    .run(`learning:${kind}:${value.id}`, JSON.stringify(value));
  if (kind === 'note' || kind === 'practice' || kind === 'task')
    emitLearningUpdate({ kind, id: value.id });
}

const sourceChecks = new Map<string, { identity: string; warning: string }>();
const sourceRefreshes = new Map<string, Promise<void>>();

function bindingIdentity(binding: LocalCanvasBinding, signature: string) {
  return `${binding.version}\0${binding.hash}\0${binding.path}\0${signature}`;
}

function excludedLearningSourcePaths(courses: LearningCourse[]): Set<string> {
  return new Set([
    ...courses.flatMap((course) =>
      course.sources.flatMap((source) => (source.localPath ? [source.localPath] : [])),
    ),
    ...records('note', storedNoteSchema).map((note) => note.path),
    ...records('task', storedTaskSchema).flatMap((task) =>
      task.deliverables.map((item) => item.path),
    ),
  ]);
}

export function getLearningCourses(): LearningCourse[] {
  const state = getLocalCanvasSyncState();
  if (!state) return [];
  const bindings = readLocalCanvasBindings(state.root);
  const rootKey = createHash('sha256').update(state.root).digest('hex').slice(0, 16);
  return state.courses.map((course) => {
    const workingDirectory = join(
      app.getPath('userData'),
      'learning',
      'work',
      rootKey,
      String(course.id),
    );
    mkdirSync(workingDirectory, { recursive: true });
    const result: LearningCourse = {
      id: course.id,
      name: course.name,
      projectId: state.projectId,
      directory: localCanvasPath(state.root, course.directory),
      workingDirectory,
      sources: [],
    };
    for (const binding of Object.values(bindings)) {
      const isQuiz = binding.sourceId.startsWith(`quiz:${course.id}:`);
      let source: ReturnType<typeof getSource> | undefined;
      if (!isQuiz) {
        try {
          source = getSource(binding.sourceId);
        } catch {}
      }
      const localRelative = relative(result.directory, resolve(state.root, binding.path));
      const retainedHere =
        localRelative &&
        localRelative !== '..' &&
        !localRelative.startsWith(`..${sep}`) &&
        !isAbsolute(localRelative);
      if (source ? source.courseId !== course.id : !isQuiz && !retainedHere) continue;
      let localPath: string | null = null;
      let warning = '';
      let notice = !source && !isQuiz ? '已保留 Canvas 下载记录，当前缓存未提供上游状态' : '';
      try {
        localPath = findLocalCanvasBindingPath(state.root, binding);
        if (!localPath) warning = '本地来源文件缺失';
        else {
          const signature = localCanvasSignature(localPath);
          const check = sourceChecks.get(`${state.root}\0${binding.sourceId}`);
          if (check?.identity === bindingIdentity(binding, signature)) warning = check.warning;
          else if (!binding.signature) notice = '正在核对既有下载记录';
          else if (signature !== binding.signature)
            warning = '本地来源文件已变化，请重新核对来源版本';
        }
      } catch (error) {
        warning = error instanceof Error ? error.message : String(error);
      }
      const upstreamChanged =
        source?.updatedAt &&
        binding.version !== source.updatedAt &&
        !(binding.mime === 'text/html' && binding.version.startsWith(`${source.updatedAt}:`));
      if (binding.incoming || upstreamChanged)
        warning = '来源已有新版本，请核对 Canvas 同步冲突或重新同步';
      result.sources.push({
        sourceId: binding.sourceId,
        title: source?.title ?? basename(binding.path),
        kind:
          source?.kind ??
          (isQuiz ? 'quiz' : binding.sourceId.startsWith('assignment:') ? 'assignment' : 'file'),
        localPath,
        version: binding.version,
        revision: binding.hash,
        origin: 'canvas',
        provenance: '已有 Canvas 同步记录，包含下载版本与文件内容校验值',
        ...(notice ? { notice } : {}),
        ...(warning ? { warning } : {}),
      });
    }
    const excluded = excludedLearningSourcePaths([result]);
    for (const binding of Object.values(bindings)) {
      excluded.add(resolve(state.root, binding.path));
      if (binding.incoming) excluded.add(resolve(state.root, binding.incoming.path));
    }
    result.sources.push(...getLocalLearningSources(state.root, result, excluded));
    return result;
  });
}

export async function refreshLearningSources(selectedCourseId?: number): Promise<void> {
  const state = getLocalCanvasSyncState();
  if (!state) return;
  const refreshKey = `${state.root}\0${selectedCourseId ?? 'all'}`;
  const running = sourceRefreshes.get(refreshKey);
  if (running) return running;
  const refresh = (async () => {
    const courses = getLearningCourses().filter(
      (course) => selectedCourseId === undefined || course.id === selectedCourseId,
    );
    const selected = new Set(
      courses.flatMap((course) => course.sources.map((source) => source.sourceId)),
    );
    const bindings = readLocalCanvasBindings(state.root);
    const pending = Object.entries(bindings).filter(([, binding]) =>
      selected.has(binding.sourceId),
    );
    const verified: { key: string; binding: LocalCanvasBinding; signature: string }[] = [];
    await Promise.all(
      Array.from({ length: Math.min(4, pending.length) }, async () => {
        while (pending.length) {
          const [key, binding] = pending.pop()!;
          let before: string | undefined;
          try {
            const path = findLocalCanvasBindingPath(state.root, binding);
            if (!path) continue;
            before = localCanvasSignature(path);
            if (binding.signature === before) continue;
            const hash = await localCanvasHash(path);
            if (localCanvasSignature(path) !== before) continue;
            sourceChecks.set(`${state.root}\0${binding.sourceId}`, {
              identity: bindingIdentity(binding, before),
              warning:
                hash === binding.hash
                  ? ''
                  : '本地来源内容与 Canvas 下载记录不一致，请核对本地修改或同步冲突',
            });
            if (hash === binding.hash) verified.push({ key, binding, signature: before });
          } catch {
            if (before)
              sourceChecks.set(`${state.root}\0${binding.sourceId}`, {
                identity: bindingIdentity(binding, before),
                warning: '无法读取本地资料，未完成内容核对；请检查文件访问权限后重试',
              });
          }
        }
      }),
    );
    if (verified.length) {
      const current = readLocalCanvasBindings(state.root);
      let changed = false;
      for (const { key, binding, signature } of verified) {
        const latest = current[key];
        if (
          latest &&
          latest.version === binding.version &&
          latest.hash === binding.hash &&
          latest.path === binding.path
        ) {
          latest.signature = signature;
          changed = true;
        }
      }
      if (changed) saveLocalCanvasBindings(state.root, current);
    }
    const excluded = excludedLearningSourcePaths(
      courses.map((course) => ({
        ...course,
        sources: course.sources.filter((source) => !source.sourceId.startsWith('local:')),
      })),
    );
    for (const binding of Object.values(readLocalCanvasBindings(state.root))) {
      excluded.add(resolve(state.root, binding.path));
      if (binding.incoming) excluded.add(resolve(state.root, binding.incoming.path));
    }
    for (const course of courses) await refreshLocalLearningSources(state.root, course, excluded);
  })();
  sourceRefreshes.set(refreshKey, refresh);
  try {
    await refresh;
  } finally {
    sourceRefreshes.delete(refreshKey);
  }
}

export async function registerLocalLearningSource(input: unknown) {
  const value = registerLocalLearningSourceSchema.parse(input);
  const { course, root } = currentCourse(value.courseId);
  const excluded = excludedLearningSourcePaths([
    {
      ...course,
      sources: course.sources.filter((source) => !source.sourceId.startsWith('local:')),
    },
  ]);
  return registerLocalSource(root, course, value, excluded);
}

function currentCourse(value: number): { course: LearningCourse; root: string } {
  const state = getLocalCanvasSyncState();
  const course = getLearningCourses().find((item) => item.id === value);
  if (!state || !course) throw toolError('NOT_FOUND', '课程尚未关联本地文件夹');
  return { course, root: state.root };
}

function signature(path: string): string {
  const stat = statSync(path, { bigint: true });
  if (!stat.isFile()) throw toolError('INVALID_INPUT', `需要文件路径：${path}`);
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function learningFilePath(
  course: LearningCourse,
  path: string,
  allowWorkingDirectory = false,
): string {
  const target = resolve(course.directory, path);
  const rel = relative(course.workingDirectory, target);
  if (
    allowWorkingDirectory &&
    rel &&
    rel !== '..' &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  )
    return localCanvasPath(course.workingDirectory, target);
  return localCanvasPath(course.directory, target);
}

function taskWarnings(task: StoredTask, courses: LearningCourse[]): string[] {
  const warnings: string[] = [];
  if (task.assignmentSourceId) {
    const source = courses
      .find((course) => course.id === task.courseId)
      ?.sources.find((item) => item.sourceId === task.assignmentSourceId);
    if (
      !source ||
      source.warning ||
      !task.assignmentSourceVersion ||
      source.version !== task.assignmentSourceVersion
    )
      warnings.push('作业来源已变化或不可用，需重新核对要求');
  }
  if (task.requirements.some((item) => item.status !== 'met')) warnings.push('仍有未满足的要求');
  if (task.findings.some((item) => item.status === 'open')) warnings.push('仍有未关闭的审阅问题');
  for (const kind of ['requirements', 'sources', 'calculations'] as const) {
    const check = task.checks.find((item) => item.kind === kind);
    if (!check || (kind !== 'calculations' && check.status !== 'passed'))
      warnings.push(`尚未明确复核：${kind}`);
  }
  for (const requirement of task.requirements) {
    if (!requirement.deliverableIds.length || !requirement.evidenceIds.length)
      warnings.push(`要求“${requirement.text}”尚未关联成果和证据`);
  }
  if (!task.deliverables.length) warnings.push('尚未登记成果');
  for (const artifact of [...task.deliverables, ...task.evidence]) {
    if (!artifact.revision) warnings.push(`尚未核对文件版本：${artifact.path}`);
    try {
      if (signature(artifact.path) !== task.signatures[artifact.id])
        warnings.push(`文件已变化，需重新核对：${artifact.path}`);
    } catch {
      warnings.push(`文件不可用：${artifact.path}`);
    }
  }
  return [...new Set(warnings)];
}

function taskView(task: StoredTask, courses: LearningCourse[]): LearningTask {
  const { root: _root, signatures: _signatures, ...item } = task;
  const warnings = taskWarnings(task, courses);
  return {
    ...item,
    status: item.status === 'checked' && warnings.length ? 'draft' : item.status,
    warnings,
  };
}

function noteView(note: StoredNote, courses: LearningCourse[]): LearningNote {
  const { root: _root, signature: savedSignature, ...item } = note;
  const sources = courses.find((course) => course.id === note.courseId)?.sources ?? [];
  const warnings: string[] = [];
  try {
    if (signature(note.path) !== savedSignature)
      warnings.push('笔记文件已修改，覆盖登记需重新核对');
  } catch {
    warnings.push('笔记文件不可用');
  }
  for (const covered of note.coveredSources) {
    const source = sources.find((candidate) => candidate.sourceId === covered.sourceId);
    if (!source) warnings.push(`覆盖来源已不在当前课程映射中：${covered.sourceId}`);
    else if (source.version !== covered.version || source.warning)
      warnings.push(`来源有变化或不可用：${source.title}`);
  }
  for (const scope of note.coveredScopes ?? []) {
    try {
      checkScopeIdentity(scope, note.courseId, courses);
    } catch {
      warnings.push('部分笔记范围的来源已变化，请自行决定是否更新');
    }
  }
  return { ...item, coverageStatus: item.coveredScopes?.length ? 'recorded' : 'unknown', warnings };
}

function contentVersion(
  card: z.infer<typeof practiceContentSchema>,
  createdAt: string,
): LearningPracticeVersion {
  const content = practiceContentSchema.parse(card);
  return {
    ...content,
    revision: createHash('sha256').update(JSON.stringify(content)).digest('hex'),
    createdAt,
  };
}

function normalizePractice(card: StoredPractice): StoredPractice {
  const current = contentVersion(card, card.updatedAt);
  return {
    ...card,
    revision: current.revision,
    versions: card.versions.some((item) => item.revision === current.revision)
      ? card.versions
      : [...card.versions, current],
  };
}

function practiceView(card: StoredPractice, courses = getLearningCourses()): LearningPracticeCard {
  const { root: _root, ...item } = normalizePractice(card);
  const warnings: string[] = [];
  const course = courses.find((entry) => entry.id === item.courseId);
  if (item.scope) {
    try {
      checkScopeIdentity(item.scope, item.courseId, courses);
    } catch {
      warnings.push('来源已变化或不可用；保留原练习，请自行决定是否更新');
    }
  } else if (
    item.sourceIds.some(
      (id) => !course?.sources.some((source) => source.sourceId === id && !source.warning),
    )
  ) {
    warnings.push('来源已变化或不可用；保留原练习，请自行决定是否更新');
  }
  if (item.verification === 'needs_check') warnings.push('解析待核对');
  if (item.attempts.some((attempt) => !attempt.revision))
    warnings.push('部分旧作答未保存当时的题目与答案版本');
  return { ...item, warnings };
}

function checkScopeIdentity(
  scope: LearningScope,
  selectedCourseId: number,
  courses = getLearningCourses(),
) {
  if (scope.courseId !== selectedCourseId)
    throw toolError('INVALID_INPUT', '范围必须属于同一门课程');
  const course = courses.find((item) => item.id === selectedCourseId);
  const notes = records('note', storedNoteSchema);
  for (const item of scope.items) {
    const current =
      item.kind === 'source'
        ? course?.sources.find((source) => source.sourceId === item.id)
        : notes.find((note) => note.id === item.id && note.courseId === selectedCourseId);
    const version =
      current &&
      ('sourceId' in current
        ? current.revision
        : createHash('sha256').update(readFileSync(current.path)).digest('hex'));
    const path = current && ('sourceId' in current ? current.localPath : current.path);
    if (
      !current ||
      version !== item.version ||
      path !== item.path ||
      ('warning' in current && current.warning)
    )
      throw toolError('VERSION_CONFLICT', `所选范围已变化，请重新确认：${item.title}`);
  }
}

export function queryLearningRecords(
  kind: 'tasks' | 'notes' | 'practice',
  course?: number,
  courses = getLearningCourses(),
) {
  const mapped = new Set(courses.map((item) => item.id));
  if (kind === 'tasks')
    return records('task', storedTaskSchema)
      .filter((item) => mapped.has(item.courseId) && (!course || item.courseId === course))
      .map((item) => taskView(item, courses));
  if (kind === 'notes')
    return records('note', storedNoteSchema)
      .filter((item) => mapped.has(item.courseId) && (!course || item.courseId === course))
      .map((item) => noteView(item, courses));
  return records('practice', storedPracticeSchema)
    .filter((item) => mapped.has(item.courseId) && (!course || item.courseId === course))
    .map((item) => practiceView(item, courses));
}

export function getLearningState(options: { includePractice?: boolean } = {}): LearningState {
  const state = getLocalCanvasSyncState();
  const courses = getLearningCourses();
  const tasks = queryLearningRecords('tasks', undefined, courses) as LearningTask[];
  const notes = queryLearningRecords('notes', undefined, courses) as LearningNote[];
  const practice =
    options.includePractice === false
      ? []
      : (queryLearningRecords('practice', undefined, courses) as LearningPracticeCard[]);
  const warnings = state ? [] : ['请先在 Canvas 关联本地课程文件夹'];
  return {
    root: state?.root ?? null,
    syncedAt: state?.syncedAt ?? null,
    courses,
    tasks: tasks.sort((a, b) => (a.dueAt ?? 'z').localeCompare(b.dueAt ?? 'z')),
    notes: notes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    practice: practice.sort((a, b) => a.dueAt.localeCompare(b.dueAt)),
    warnings,
    syncHistory: learningSyncHistory(state),
  };
}

export function getLearningOverview(selectedCourseId?: number) {
  const state = getLocalCanvasSyncState();
  const tasks = records('task', storedTaskSchema);
  const notes = records('note', storedNoteSchema);
  const practice = records('practice', storedPracticeSchema);
  const history = learningSyncHistory(state);
  return {
    root: state?.root ?? null,
    syncedAt: state?.syncedAt ?? null,
    warnings: state ? [] : ['请先在 Canvas 关联本地课程文件夹'],
    syncHistory: history && {
      syncedAt: history.syncedAt,
      unavailable: history.unavailable.length,
      conflicts: history.conflicts.length,
      failed: history.failed.length,
    },
    courses: getLearningCourses()
      .filter((course) => selectedCourseId === undefined || course.id === selectedCourseId)
      .map(({ sources, ...course }) => ({
        ...course,
        sourceCount: sources.length,
        tasks: tasks.filter((item) => item.courseId === course.id).length,
        notes: notes.filter((item) => item.courseId === course.id).length,
        practice: practice.filter((item) => item.courseId === course.id).length,
      })),
  };
}

export async function inspectLearningFiles(input: unknown) {
  const value = inspectLearningFilesSchema.parse(input);
  const { course } = currentCourse(value.courseId);
  return Promise.all(
    value.paths.map(async (path) => {
      const target = learningFilePath(course, path, true);
      const before = signature(target);
      const revision = await localCanvasHash(target);
      if (signature(target) !== before)
        throw toolError('VERSION_CONFLICT', '文件正在变化，请重试核对');
      return { path: target, revision, bytes: statSync(target).size };
    }),
  );
}

async function verifyLearningSources(root: string, course: LearningCourse, sourceIds: string[]) {
  const bindings = readLocalCanvasBindings(root);
  const verified: string[] = [];
  for (const sourceId of new Set(sourceIds)) {
    const source = course.sources.find((source) => source.sourceId === sourceId);
    if (!source) throw toolError('NOT_FOUND', `来源不在当前课程映射中：${sourceId}`);
    if (sourceId.startsWith('local:')) {
      await verifyLocalLearningSource(root, course.id, source);
      continue;
    }
    const binding = Object.values(bindings).find((item) => item.sourceId === sourceId);
    const path = binding && findLocalCanvasBindingPath(root, binding);
    if (!binding || !path) throw toolError('VERSION_CONFLICT', `本地来源文件不可用：${sourceId}`);
    const before = signature(path);
    if (binding.signature === before) continue;
    if ((await localCanvasHash(path)) !== binding.hash || signature(path) !== before)
      throw toolError('VERSION_CONFLICT', `本地来源内容与同步版本不一致：${sourceId}`);
    binding.signature = before;
    verified.push(sourceId);
  }
  if (!verified.length) return;
  const current = readLocalCanvasBindings(root);
  for (const sourceId of verified) {
    const original = Object.values(bindings).find((item) => item.sourceId === sourceId)!;
    const binding = Object.values(current).find((item) => item.sourceId === sourceId);
    if (
      !binding ||
      binding.version !== original.version ||
      binding.hash !== original.hash ||
      binding.path !== original.path
    )
      throw toolError('VERSION_CONFLICT', `核对期间来源已同步，请重试：${sourceId}`);
    binding.signature = original.signature;
  }
  saveLocalCanvasBindings(root, current);
}

export async function saveLearningTask(input: unknown): Promise<LearningTask> {
  const value = saveLearningTaskSchema.parse(input);
  const { course, root } = currentCourse(value.courseId);
  const old = value.id
    ? records('task', storedTaskSchema).find(
        (item) => item.id === value.id && item.courseId === value.courseId,
      )
    : undefined;
  if (value.id && !old) throw toolError('NOT_FOUND', '学习任务记录不存在');
  if (value.assignmentSourceVersion && !value.assignmentSourceId)
    throw toolError('INVALID_INPUT', '登记已审阅来源版本时必须提供作业来源');
  if (
    value.assignmentSourceId &&
    !course.sources.some((source) => source.sourceId === value.assignmentSourceId)
  )
    throw toolError('INVALID_INPUT', '作业来源不在当前课程映射中');
  const assignmentSource = course.sources.find(
    (source) => source.sourceId === value.assignmentSourceId,
  );
  const reviewedVersion =
    value.assignmentSourceVersion ??
    (old?.assignmentSourceId === value.assignmentSourceId
      ? old?.assignmentSourceVersion
      : undefined);
  if (
    value.assignmentSourceId &&
    value.status === 'checked' &&
    (!reviewedVersion || reviewedVersion !== assignmentSource?.version)
  )
    throw toolError(
      'VERSION_CONFLICT',
      '作业来源版本与已审阅版本不一致，请重新核对要求并提供 assignmentSourceVersion',
    );
  if (value.assignmentSourceId && value.status === 'checked')
    await verifyLearningSources(root, course, [value.assignmentSourceId]);
  const identifiers = [
    ...value.requirements.map((item) => item.id),
    ...value.deliverables.map((item) => item.id),
    ...value.evidence.map((item) => item.id),
    ...value.findings.map((item) => item.id),
  ];
  if (new Set(identifiers).size !== identifiers.length)
    throw toolError('INVALID_INPUT', '要求、成果、证据与问题的 id 必须各自唯一');
  if (new Set(value.checks.map((item) => item.kind)).size !== value.checks.length)
    throw toolError('INVALID_INPUT', '每类复核只能登记一次');
  for (const requirement of value.requirements) {
    if (
      requirement.deliverableIds.some(
        (key) => !value.deliverables.some((item) => item.id === key),
      ) ||
      requirement.evidenceIds.some((key) => !value.evidence.some((item) => item.id === key))
    )
      throw toolError('INVALID_INPUT', `要求引用了不存在的成果或证据：${requirement.text}`);
  }
  const signatures: Record<string, string> = {};
  for (const artifact of [...value.deliverables, ...value.evidence]) {
    artifact.path = learningFilePath(course, artifact.path, value.evidence.includes(artifact));
    if (!existsSync(artifact.path)) continue;
    const before = signature(artifact.path);
    if (artifact.revision && (await localCanvasHash(artifact.path)) !== artifact.revision)
      throw toolError('VERSION_CONFLICT', `文件版本已变化：${artifact.path}`);
    if (signature(artifact.path) !== before)
      throw toolError('VERSION_CONFLICT', `核对期间文件已变化：${artifact.path}`);
    signatures[artifact.id] = before;
  }
  const now = new Date().toISOString();
  const task: StoredTask = {
    ...value,
    id: old?.id ?? randomUUID(),
    root,
    updatedAt: now,
    checkedAt: value.status === 'checked' ? now : null,
    signatures,
    assignmentSourceVersion: value.assignmentSourceId
      ? (reviewedVersion ?? assignmentSource!.version)
      : null,
  };
  const currentCourses = getLearningCourses();
  const warnings = taskWarnings(task, currentCourses);
  if (value.status === 'checked') {
    if (value.evidence.some((item) => !item.description.trim()))
      warnings.push('证据必须说明定位方式或验证结果');
    if (warnings.length)
      throw toolError('INVALID_INPUT', `尚不能标记为已核对：${warnings.join('；')}`);
  }
  persist('task', task);
  return taskView(task, currentCourses);
}

function mergeCoverage(scopes: LearningScope[]): LearningScope[] {
  const byItemVersion = new Map<string, LearningScope>();
  for (const scope of scopes)
    for (const item of scope.items) {
      const key = `${scope.courseId}:${item.kind}:${item.id}:${item.version}`;
      const previous = byItemVersion.get(key);
      byItemVersion.set(
        key,
        learningScopeSchema.parse({
          courseId: scope.courseId,
          items: [...(previous?.items ?? []), item],
        }),
      );
    }
  return [...byItemVersion.values()];
}

export async function saveLearningNote(input: unknown): Promise<LearningNote> {
  const value = saveLearningNoteSchema.parse(input);
  const { course, root } = currentCourse(value.courseId);
  const path = localCanvasPath(
    join(course.directory, '学习笔记'),
    resolve(course.directory, value.path),
  );
  if (extname(path).toLowerCase() !== '.md')
    throw toolError('INVALID_INPUT', '规范笔记须为课程“学习笔记”中的 Markdown 文件');
  const old = records('note', storedNoteSchema).find(
    (item) => item.courseId === value.courseId && item.path === path,
  );
  const coveredScopes = value.coveredScopes?.flatMap((scope) => {
    if (scope.courseId !== value.courseId)
      throw toolError('INVALID_INPUT', '范围必须属于同一门课程');
    const items = scope.items.filter(
      (item) => !(item.kind === 'note' && item.id === old?.id && item.path === path),
    );
    return items.length ? [{ ...scope, items }] : [];
  });
  await verifyLearningSources(
    root,
    course,
    value.coveredSources.map((item) => item.sourceId),
  );
  const verifiedCourse = currentCourse(value.courseId).course;
  for (const covered of value.coveredSources) {
    const source = verifiedCourse.sources.find((item) => item.sourceId === covered.sourceId);
    if (!source || source.version !== covered.version || source.warning)
      throw toolError('VERSION_CONFLICT', `来源版本尚未核对：${covered.sourceId}`);
  }
  for (const scope of coveredScopes ?? [])
    checkScopeIdentity(scope, value.courseId, [verifiedCourse]);
  const before = signature(path);
  const revision = await localCanvasHash(path);
  if (signature(path) !== before) throw toolError('VERSION_CONFLICT', '登记期间笔记发生变化');
  const note: StoredNote = {
    ...value,
    id: old?.id ?? randomUUID(),
    path,
    root,
    revision,
    signature: before,
    coveredSources: value.coveredScopes
      ? [
          ...new Map(
            [...(old?.coveredSources ?? []), ...value.coveredSources].map((item) => [
              item.sourceId,
              item,
            ]),
          ).values(),
        ]
      : value.coveredSources,
    coveredScopes: value.coveredScopes
      ? mergeCoverage([...(old?.coveredScopes ?? []), ...(coveredScopes ?? [])])
      : old?.coveredScopes,
    updatedAt: new Date().toISOString(),
  };
  persist('note', note);
  return noteView(note, [verifiedCourse]);
}

export function saveLearningPractice(input: unknown): LearningPracticeCard {
  const value = saveLearningPracticeSchema.parse(input);
  const { course, root } = currentCourse(value.courseId);
  if (
    value.sourceIds.some((sourceId) => !course.sources.some((item) => item.sourceId === sourceId))
  )
    throw toolError('INVALID_INPUT', '练习来源不在当前课程映射中');
  if (!value.sourceIds.length && !value.scope?.items.length)
    throw toolError('INVALID_INPUT', '练习必须关联课程资料或笔记范围');
  if (value.scope) checkScopeIdentity(value.scope, value.courseId, [course]);
  if (Boolean(value.groupId) !== Boolean(value.itemKey))
    throw toolError('INVALID_INPUT', '练习组与题号必须一起提供');
  if (
    value.verification === 'supported' &&
    value.sourceIds.some((id) =>
      course.sources.some((source) => source.sourceId === id && source.warning),
    )
  )
    throw toolError('VERSION_CONFLICT', '来源仍有待核对问题，解析不能标记为已核对');
  if (value.verification === 'supported' && !value.verificationEvidence.trim())
    throw toolError('INVALID_INPUT', '已核对解析必须保存实际依据；证据不足请选择待核对');
  const all = records('practice', storedPracticeSchema);
  const existing = value.id
    ? all.find((item) => item.id === value.id && item.courseId === value.courseId)
    : value.groupId && value.itemKey
      ? all.find(
          (item) =>
            item.courseId === value.courseId &&
            item.groupId === value.groupId &&
            item.itemKey === value.itemKey,
        )
      : undefined;
  if (value.id && !existing) throw toolError('NOT_FOUND', '练习卡不存在');
  if (
    value.groupId &&
    all.some(
      (item) =>
        item.courseId === value.courseId &&
        item.groupId === value.groupId &&
        item.itemKey === value.itemKey &&
        item.id !== existing?.id,
    )
  )
    throw toolError('INVALID_INPUT', '该练习组题号已存在');
  const old = existing && normalizePractice(existing);
  const now = new Date(Math.max(Date.now(), old ? Date.parse(old.updatedAt) + 1 : 0)).toISOString();
  const snapshot = contentVersion(value, now);
  const changed = old && old.revision !== snapshot.revision;
  if (old && !changed && old.groupId === value.groupId && old.itemKey === value.itemKey)
    return practiceView(old, [course]);
  const card: StoredPractice = {
    ...value,
    id: old?.id ?? randomUUID(),
    root,
    groupId: value.groupId ?? old?.groupId,
    itemKey: value.itemKey ?? old?.itemKey,
    revision: snapshot.revision,
    versions: old?.versions.some((item) => item.revision === snapshot.revision)
      ? old.versions
      : [...(old?.versions ?? []), snapshot],
    dueAt: changed ? now : (old?.dueAt ?? now),
    intervalDays: changed ? 0 : (old?.intervalDays ?? 0),
    successfulAttempts: changed ? 0 : (old?.successfulAttempts ?? 0),
    attempts: old?.attempts ?? [],
    selfReviews: old?.selfReviews ?? [],
    favorite: old?.favorite ?? false,
    difficult: old?.difficult ?? false,
    updatedAt: now,
  };
  persist('practice', card);
  return practiceView(card, [course]);
}

export function submitLearningPracticeAttempt(input: unknown): LearningPracticeCard {
  const value = practiceAttemptSchema.parse(input);
  const record = records('practice', storedPracticeSchema).find((item) => item.id === value.cardId);
  if (!record) throw toolError('NOT_FOUND', '练习卡不存在');
  const card = normalizePractice(record);
  if (value.expectedUpdatedAt && value.expectedUpdatedAt !== card.updatedAt)
    throw toolError('VERSION_CONFLICT', '练习题已更新，请重新打开题目后作答');
  currentCourse(card.courseId);
  const now = new Date();
  if (value.scheduleNext) {
    card.successfulAttempts = value.outcome === 'good' ? card.successfulAttempts + 1 : 0;
    card.intervalDays =
      value.outcome === 'again'
        ? 0
        : value.outcome === 'hard'
          ? 1
          : Math.min(30, card.intervalDays < 1 ? 1 : card.intervalDays * 2 + 1);
    card.dueAt = new Date(
      now.valueOf() + (value.outcome === 'again' ? 10 * 60_000 : card.intervalDays * 86_400_000),
    ).toISOString();
  }
  card.updatedAt = new Date(Math.max(now.valueOf(), Date.parse(card.updatedAt) + 1)).toISOString();
  const {
    cardId: _cardId,
    expectedUpdatedAt: _expectedUpdatedAt,
    scheduleNext: _scheduleNext,
    ...attempt
  } = value;
  card.attempts.push({
    ...attempt,
    kind: 'response',
    revision: card.revision!,
    id: randomUUID(),
    createdAt: card.updatedAt,
  });
  persist('practice', card);
  return practiceView(card);
}

function resultPage<T>(items: T[], offset: number, limit: number): LearningPage<T> {
  return { items: items.slice(offset, offset + limit), total: items.length, offset, limit };
}

export function queryLearningNotes(input: unknown): LearningPage<LearningNote> {
  const value = learningQuerySchema.parse(input);
  currentCourse(value.courseId);
  const items = (queryLearningRecords('notes', value.courseId) as LearningNote[])
    .filter((item) =>
      `${item.title} ${item.path}`.toLocaleLowerCase().includes(value.query.toLocaleLowerCase()),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  return resultPage(items, value.offset, value.limit);
}

function scopesOverlap(first: LearningScope, second: LearningScope) {
  if (first.courseId !== second.courseId) return false;
  return first.items.some((a) =>
    second.items.some((b) => {
      if (a.kind !== b.kind || a.id !== b.id) return false;
      if (a.selection.kind === 'all' || b.selection.kind === 'all') return true;
      const left = a.selection,
        right = b.selection;
      if (left.kind === 'pages' && right.kind === 'pages')
        return left.ranges.some((x) =>
          right.ranges.some((y) => x.start <= y.end && y.start <= x.end),
        );
      if (left.kind === 'sections' && right.kind === 'sections')
        return left.sectionIds.some((id) => right.sectionIds.includes(id));
      return false;
    }),
  );
}

export function queryLearningPractice(input: unknown): LearningPage<LearningPracticeSummary> {
  const value = learningPracticeQuerySchema.parse(input);
  currentCourse(value.courseId);
  if (value.scope && value.scope.courseId !== value.courseId)
    throw toolError('INVALID_INPUT', '范围必须属于当前课程');
  const items = (queryLearningRecords('practice', value.courseId) as LearningPracticeCard[])
    .filter(
      (item) =>
        (!value.groupId || item.groupId === value.groupId) &&
        (!value.dueBefore || item.dueAt <= value.dueBefore) &&
        (!value.sourceId ||
          item.sourceIds.includes(value.sourceId) ||
          item.scope?.items.some((source) => source.id === value.sourceId)) &&
        (value.favorite === undefined || item.favorite === value.favorite) &&
        (value.difficult === undefined || item.difficult === value.difficult) &&
        (value.hasHistory === undefined ||
          Boolean(item.attempts.length || item.selfReviews?.length) === value.hasHistory) &&
        (!value.scope || Boolean(item.scope && scopesOverlap(item.scope, value.scope))) &&
        `${item.prompt} ${item.knowledge ?? ''}`
          .toLocaleLowerCase()
          .includes(value.query.toLocaleLowerCase()),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  const page = resultPage(items, value.offset, value.limit);
  return {
    ...page,
    items: page.items.map((item) => {
      const {
        answer: _answer,
        knowledge: _knowledge,
        strategy: _strategy,
        pitfalls: _pitfalls,
        attempts,
        selfReviews,
        versions,
        verificationEvidence: _evidence,
        intervalDays: _interval,
        successfulAttempts: _successful,
        ...summary
      } = item;
      return {
        ...summary,
        attemptCount: attempts.length,
        selfReviewCount: selfReviews?.length ?? 0,
        versionCount: versions?.length ?? 0,
      };
    }),
  };
}

export function getLearningPractice(input: unknown): LearningPracticeCard {
  const cardId = z.string().uuid().parse(input);
  const record = records('practice', storedPracticeSchema).find((item) => item.id === cardId);
  if (!record) throw toolError('NOT_FOUND', '练习卡不存在');
  currentCourse(record.courseId);
  return practiceView(record);
}

export function saveLearningSelfReview(input: unknown): LearningPracticeCard {
  const value = learningSelfReviewSchema.parse(input);
  const record = records('practice', storedPracticeSchema).find((item) => item.id === value.cardId);
  if (!record) throw toolError('NOT_FOUND', '练习卡不存在');
  currentCourse(record.courseId);
  const card = normalizePractice(record);
  const selectedRevision = value.expectedRevision ?? card.revision!;
  if (!card.versions.some((version) => version.revision === selectedRevision))
    throw toolError('VERSION_CONFLICT', '未找到开始作答时的题目版本，请保留作答并重新确认');
  if (!value.response && !value.rating && !value.errorCause.trim())
    throw toolError('INVALID_INPUT', '请填写作答、自评或疑问后保存；查看解析不会登记作答');
  const now = new Date(Math.max(Date.now(), Date.parse(card.updatedAt) + 1)).toISOString();
  if (value.response)
    card.attempts.push({
      id: randomUUID(),
      kind: 'response',
      revision: selectedRevision,
      response: value.response,
      errorCause: value.errorCause,
      createdAt: now,
    });
  if (value.rating || value.errorCause.trim())
    card.selfReviews.push({
      id: randomUUID(),
      kind: 'self_review',
      revision: selectedRevision,
      rating: value.rating,
      errorCause: value.errorCause,
      createdAt: now,
    });
  card.favorite = value.favorite ?? card.favorite;
  card.difficult = value.difficult ?? card.difficult;
  card.updatedAt = now;
  persist('practice', card);
  return practiceView(card);
}

export function setLearningPracticeFlags(input: unknown): LearningPracticeCard {
  const value = learningPracticeFlagsSchema.parse(input);
  const record = records('practice', storedPracticeSchema).find((item) => item.id === value.cardId);
  if (!record) throw toolError('NOT_FOUND', '练习卡不存在');
  currentCourse(record.courseId);
  const card = normalizePractice(record);
  card.favorite = value.favorite ?? card.favorite;
  card.difficult = value.difficult ?? card.difficult;
  card.updatedAt = new Date(Math.max(Date.now(), Date.parse(card.updatedAt) + 1)).toISOString();
  persist('practice', card);
  return practiceView(card);
}
