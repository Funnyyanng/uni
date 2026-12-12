import { BrowserWindow, ipcMain } from 'electron';
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { z } from 'zod';
import { progressSchema } from './schema';
export { progressSchema } from './schema';
import { getDatabase } from '../database';
import { checkWorkspaceSender } from '../ipc';
import { projectDirectory, projectLocation } from '../workspace/api';
import { checkedRemoteFiles, remoteJobIdentity } from '../remotes/job-files';
import { workspacePathAffected } from '../../shared/workspace';
import { getLearningState, queryLearningRecords, refreshLearningSources } from '../learning';
import { compileCourseKnowledge, indexMineruPdf } from '../learning/knowledge';
import type { ContextUsageView } from '../../shared/session';
import type { LearningPracticeCard } from '../../shared/learning';
import { learningScopesCover } from '../../shared/learning-coverage';
import { refreshTodos } from '../todo';
import { syncLocalCanvas } from '../canvas/local-sync';
import { contextFor } from '../context';
import { learningPrompt, type LearningAction } from '../../shared/learning-prompt';
import { learningScopeSchema } from '../../shared/learning-scope';
import { validateLearningScope } from '../learning/scope';
import type { ExecutionJob, JobInput, JobState } from '../../shared/jobs';
import {
  askSession,
  cancelRun,
  locateSessionFile,
  markManagedSession,
  newSession,
  openSession,
  subscribeRunEvents,
} from '../agent/session';

const inputSchema = z
  .object({
    domain: z.enum(['learning', 'project']),
    projectId: z.string().uuid(),
    title: z.string().trim().min(1).max(500),
    action: z.string().min(1).max(100),
    objectKey: z.string().max(2000).optional(),
    prompt: z.string().max(30000).optional(),
    courseId: z.number().int().positive().optional(),
    targetId: z.string().max(200).optional(),
    sourceIds: z.array(z.string().max(512)).max(200).optional(),
    paths: z.array(z.string().max(32767)).max(200).optional(),
    assignmentId: z.number().int().positive().optional(),
    scope: learningScopeSchema.optional(),
    practiceCount: z.number().int().min(1).max(20).optional(),
    knowledgeVisual: z.boolean().optional(),
    mineruRevision: z.string().min(1).max(512).optional(),
  })
  .strict();
interface StoredJob extends ExecutionJob {
  remoteDigest?: string;
  input: JobInput;
  key: string;
  response?: string;
}
let activeId: string | null = null;
let activeController: AbortController | null = null;
let stopping = false;
let initialized = false;
let callbacks: { onChange?: (state: JobState) => void; onTerminal?: (job: ExecutionJob) => void } =
  {};

function schema() {
  getDatabase().exec(
    'CREATE TABLE IF NOT EXISTS execution_jobs (id TEXT PRIMARY KEY, data TEXT NOT NULL)',
  );
}
function all(): StoredJob[] {
  schema();
  return (getDatabase().prepare('SELECT data FROM execution_jobs').all() as { data: string }[])
    .map((row) => JSON.parse(row.data) as StoredJob)
    .sort((a, b) => a.order - b.order);
}
function read(id: string): StoredJob {
  const job = all().find((job) => job.id === id);
  if (!job) throw new Error('任务不存在');
  return job;
}
function save(job: StoredJob) {
  getDatabase()
    .prepare('INSERT OR REPLACE INTO execution_jobs (id,data) VALUES (?,?)')
    .run(job.id, JSON.stringify(job));
}
function publicJob({
  remoteDigest: _remoteDigest,
  input: _input,
  key: _key,
  response: _response,
  ...job
}: StoredJob): ExecutionJob {
  // 万一断线，原始登记留在队列供恢复复查，不向用户展示未核验的旧成果。
  if (job.remoteId && job.status === 'failed') return { ...job, files: [] };
  return job;
}
export function getJobState(): JobState {
  return { jobs: all().map(publicJob) };
}
function publish() {
  const state = getJobState();
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue;
    const url = window.webContents.getURL();
    if (
      url.startsWith('http://127.0.0.1:5173/') ||
      (url.startsWith('file:') && /\/renderer\/index\.html(?:\?|$)/.test(url))
    )
      window.webContents.send('jobs:state', state);
  }
  try {
    callbacks.onChange?.(state);
  } catch (error) {
    console.error('Task status notification failed', error);
  }
  return state;
}
function update(id: string, patch: Partial<StoredJob>) {
  const job = { ...read(id), ...patch, updatedAt: Date.now() };
  save(job);
  publish();
  return job;
}
function notifyTerminal(job: StoredJob) {
  if (['completed', 'failed', 'needs_input'].includes(job.status)) {
    try {
      callbacks.onTerminal?.(publicJob(job));
    } catch (error) {
      console.error('Task completion notification failed', error);
    }
  }
}
function collectPracticeResults(job: StoredJob): LearningPracticeCard[] {
  if (job.action !== 'practice' || job.domain !== 'learning') return [];
  const cards = (queryLearningRecords('practice', job.courseId) as LearningPracticeCard[]).filter(
    (card) => card.groupId === job.id,
  );
  if (cards.length) {
    const resultRefs: NonNullable<ExecutionJob['resultRefs']> = [
      {
        kind: 'practice-group',
        courseId: job.courseId!,
        groupId: job.id,
        title: `打开练习（${cards.length} 题）`,
      },
    ];
    if (JSON.stringify(resultRefs) !== JSON.stringify(job.resultRefs)) save({ ...job, resultRefs });
  }
  return cards;
}
function finish(id: string, patch: Partial<StoredJob>) {
  const job = update(id, { ...patch, finishedAt: Date.now() });
  notifyTerminal(job);
}
export function initializeJobs(hooks: typeof callbacks = {}) {
  if (initialized) {
    callbacks = hooks;
    return;
  }
  initialized = true;
  stopping = false;
  callbacks = hooks;
  for (const job of all()) {
    collectPracticeResults(job);
    const current = read(job.id);
    if (job.status === 'running')
      save({
        ...current,
        status: 'interrupted',
        stage: '应用已退出，等待检查进度后继续',
        awaitingResume: true,
        finishedAt: Date.now(),
        updatedAt: Date.now(),
      });
    else if (job.status === 'queued') save({ ...current, awaitingResume: true });
    else notifyTerminal(current);
  }
  publish();
}
export function shutdownJobs() {
  stopping = true;
  if (!initialized) return;
  for (const job of all()) {
    if (job.status === 'queued') save({ ...job, awaitingResume: true, updatedAt: Date.now() });
  }
  if (activeId) {
    const job = update(activeId, {
      status: 'interrupted',
      stage: '已保存进度，重新打开后可继续',
      awaitingResume: true,
      finishedAt: Date.now(),
    });
    activeController?.abort();
    if (job.sessionId) cancelRun(job.sessionId);
  }
  publish();
}
export function cancelJobsShutdown() {
  stopping = false;
}
function checkProjectLocation(job: StoredJob) {
  if (job.domain !== 'project') return;
  const location = projectLocation(job.projectId);
  if (
    (job.outputDirectory && location.path !== job.outputDirectory) ||
    (location.kind === 'remote'
      ? location.remoteId !== job.remoteId ||
        remoteJobIdentity(location.remoteId).remoteDigest !== job.remoteDigest
      : job.remoteId)
  )
    throw new Error('项目位置或远程连接已变化。请核对目标后，从项目页重新发起任务。');
}
export function enqueueJob(raw: unknown): ExecutionJob {
  const input = inputSchema.parse(raw);
  const location = input.domain === 'project' ? projectLocation(input.projectId) : undefined;
  const outputDirectory = location?.path ?? projectDirectory(input.projectId);
  const remote = location?.kind === 'remote' ? remoteJobIdentity(location.remoteId) : undefined;
  if (input.action === 'remote' && !remote) throw new Error('请先选择远程项目');
  if (input.domain === 'project' && !input.prompt?.trim()) throw new Error('项目任务缺少具体要求');
  if (
    input.domain === 'learning' &&
    (!input.courseId ||
      !['assignment', 'notes', 'review', 'study', 'practice', 'knowledge', 'mineru'].includes(
        input.action,
      ))
  )
    throw new Error('学习任务缺少课程或操作');
  if (input.scope && input.scope.courseId !== input.courseId)
    throw new Error('所选范围必须属于当前课程');
  if (input.action === 'practice' && !input.scope) throw new Error('请先选择练习使用的文件及范围');
  if (input.domain === 'learning' && input.action === 'knowledge') {
    if (
      !input.sourceIds?.length ||
      input.sourceIds.length > 50 ||
      input.sourceIds.some((id) => !id)
    )
      throw new Error('请选择 1 至 50 份本课程资料');
    input.sourceIds = [...new Set(input.sourceIds)].sort();
  }
  if (
    input.domain === 'learning' &&
    input.action === 'mineru' &&
    (input.sourceIds?.length !== 1 || !input.sourceIds[0] || !input.mineruRevision)
  )
    throw new Error('请重新选择要上传的 PDF 及版本');
  const identity =
    input.domain === 'learning' && input.action === 'mineru'
      ? JSON.stringify([input.sourceIds, input.mineruRevision])
      : input.domain === 'learning' && input.action === 'knowledge'
        ? JSON.stringify([input.sourceIds, input.knowledgeVisual === true])
        : input.assignmentId
          ? `assignment:${input.assignmentId}`
          : input.objectKey ||
            JSON.stringify([
              input.domain === 'project' ? input.prompt : undefined,
              input.targetId,
              [...(input.sourceIds ?? [])].sort(),
              [...(input.paths ?? [])].sort(),
            ]);
  const key = JSON.stringify([
    input.projectId,
    ...(remote ? [remote.remoteId, remote.remoteDigest, outputDirectory] : []),
    input.domain,
    input.courseId,
    input.action,
    identity,
    input.scope?.items.map(({ kind, id, version, selection }) => ({
      kind,
      id,
      version,
      selection,
    })),
    input.action === 'practice' ? (input.practiceCount ?? 5) : undefined,
  ]);
  const previous = all().find(
    (job) =>
      job.key === key && ['queued', 'running', 'needs_input', 'interrupted'].includes(job.status),
  );
  if (previous) return publicJob(previous);
  const now = Date.now();
  const job: StoredJob = {
    id: randomUUID(),
    ...remote,
    input,
    key,
    domain: input.domain,
    projectId: input.projectId,
    courseId: input.courseId,
    title: input.title,
    action: input.action,
    status: 'queued',
    stage: '等待处理',
    sessionId: null,
    result: '',
    error: null,
    question: null,
    files: [],
    usage: null,
    sourceVersions: [],
    outputDirectory:
      ['knowledge', 'mineru'].includes(input.action) && input.domain === 'learning'
        ? undefined
        : outputDirectory,
    createdAt: now,
    startedAt: null,
    finishedAt: null,
    updatedAt: now,
    order: Math.max(0, ...all().map((job) => job.order)) + 1,
    awaitingResume: false,
  };
  save(job);
  publish();
  void drain();
  return publicJob(job);
}
export function cancelJob(raw: unknown) {
  const id = z.string().uuid().parse(raw),
    job = read(id);
  if (!['queued', 'running', 'needs_input', 'interrupted'].includes(job.status))
    return getJobState();
  update(id, {
    status: 'stopped',
    stage: '已停止，已有文件保留',
    finishedAt: Date.now(),
    awaitingResume: false,
  });
  if (activeId === id) {
    activeController?.abort();
    if (job.sessionId) cancelRun(job.sessionId);
  }
  return publish();
}
export function resumeJob(raw: unknown, answer?: unknown) {
  const id = z.string().uuid().parse(raw),
    job = read(id);
  if (activeId === id) throw new Error('正在结束当前处理，请稍后再继续');
  if (!['queued', 'failed', 'stopped', 'interrupted', 'needs_input'].includes(job.status))
    throw new Error('此任务无需恢复');
  const response = z.string().trim().max(10000).optional().parse(answer);
  if (job.status === 'needs_input' && !response) throw new Error('请先补充所需信息');
  checkProjectLocation(job);
  update(id, {
    status: 'queued',
    stage: '等待检查已有进度并继续',
    response,
    error: null,
    question: null,
    finishedAt: null,
    awaitingResume: false,
  });
  void drain();
  return getJobState();
}
export function reorderJobs(raw: unknown) {
  const ids = z.array(z.string().uuid()).parse(raw),
    jobs = all().filter((job) => job.status === 'queued');
  if (
    new Set(ids).size !== ids.length ||
    ids.length !== jobs.length ||
    jobs.some((job) => !ids.includes(job.id))
  )
    throw new Error('队列已变化，请刷新后重试');
  const orders = jobs.map((job) => job.order).sort((a, b) => a - b);
  ids.forEach((id, index) => save({ ...read(id), order: orders[index]!, updatedAt: Date.now() }));
  return publish();
}
async function drain() {
  if (activeId || stopping) return;
  const job = all().find((job) => job.status === 'queued' && !job.awaitingResume);
  if (!job) return;
  activeId = job.id;
  try {
    await run(job.id);
  } catch (error) {
    if (!stopping && !['stopped', 'interrupted'].includes(read(job.id).status))
      finish(job.id, {
        status: 'failed',
        stage: '处理遇到问题',
        error: error instanceof Error ? error.message : String(error),
      });
  } finally {
    if (!stopping) {
      collectPracticeResults(read(job.id));
      publish();
    }
    activeId = null;
    activeController = null;
    if (!stopping) void drain();
  }
}
async function run(id: string) {
  let job = update(id, { status: 'running', stage: '核对任务与已有进度', startedAt: Date.now() });
  checkProjectLocation(job);
  let prompt = job.input.prompt ?? '';
  if (job.remoteId && job.action === 'remote')
    prompt = [
      `只在当前远程项目目录 ${job.outputDirectory} 内执行任务和保存成果。先核对现有文件，保留用户修改。不要自行发送、提交或发布内容。使用 report_job_progress 登记阶段、问题和经验证的远端成果。`,
      prompt,
    ].join('\n\n');
  if (job.domain === 'learning') {
    await refreshLearningSources(job.courseId);
    let state = getLearningState({ includePractice: false });
    const initialCourse = state.courses.find(
      (course) => course.id === job.courseId && course.projectId === job.projectId,
    );
    if (!initialCourse) throw new Error('课程尚未关联本地项目，请先同步课程资料');
    if (job.action === 'mineru') {
      if (read(id).status !== 'running' || stopping) return;
      const controller = new AbortController();
      activeController = controller;
      const sourceId = job.input.sourceIds?.[0];
      const version = job.input.mineruRevision;
      if (!sourceId || !version) throw new Error('请重新选择要上传的 PDF');
      update(id, { courseName: initialCourse.name, stage: '核对文件版本并通过 MinerU 识别正文' });
      const pages = await indexMineruPdf(initialCourse, sourceId, version, controller.signal);
      if (controller.signal.aborted || stopping || read(id).status !== 'running') return;
      finish(id, {
        status: 'completed',
        stage: '已补充可检索正文',
        result:
          '已识别 ' + pages + ' 页，可在「问这门课」中检索并打开原页。公式和数字请对照原文核实。',
        error: null,
        sourceVersions: [{ sourceId, version }],
        resultRefs: [
          { kind: 'course-knowledge', courseId: initialCourse.id, title: '打开课程知识库' },
        ],
      });
      return;
    }
    if (job.action === 'knowledge') {
      if (read(id).status !== 'running' || stopping) return;
      const controller = new AbortController();
      activeController = controller;
      update(id, { courseName: initialCourse.name });
      let usage = job.usage;
      const { added, reused, published, failures, revisions } = await compileCourseKnowledge(
        {
          courseId: initialCourse.id,
          sourceIds: job.input.sourceIds,
          visual: job.input.knowledgeVisual,
        },
        {
          signal: controller.signal,
          onStage: (stage, result) => update(id, { stage, result }),
          onPublish: () =>
            update(id, {
              resultRefs: [
                { kind: 'course-knowledge', courseId: initialCourse.id, title: '打开课程知识库' },
              ],
            }),
          onUsage: (latest) => {
            const sum = (key: 'inputTokens' | 'outputTokens' | 'cachedTokens') =>
              latest[key] === undefined ? usage?.[key] : (usage?.[key] ?? 0) + latest[key];
            usage = {
              ...latest,
              inputTokens: sum('inputTokens'),
              outputTokens: sum('outputTokens'),
              cachedTokens: sum('cachedTokens'),
            } satisfies ContextUsageView;
            update(id, { usage });
          },
        },
      );
      if (controller.signal.aborted || stopping) return;
      finish(id, {
        status: failures.length ? 'failed' : 'completed',
        stage: failures.length ? '部分或全部资料待继续' : '课程知识库已更新',
        result: `已发布 ${published} 份讲义，新增 ${added} 组，复用 ${reused} 组`,
        error: failures.length ? failures.join('\n') : null,
        sourceVersions: revisions,
        resultRefs: published
          ? [{ kind: 'course-knowledge', courseId: initialCourse.id, title: '打开课程知识库' }]
          : job.resultRefs,
      });
      return;
    }
    let course = initialCourse;
    for (const path of job.input.paths ?? [])
      if (!workspacePathAffected(path, course.directory)) throw new Error('所选文件不属于这门课');
    const selection: Parameters<typeof learningPrompt>[3] = {
      paths: job.input.paths,
      scope: job.input.scope,
      practiceCount: job.input.practiceCount,
      groupId: job.id,
    };
    if (job.input.scope) {
      try {
        selection.scopeDetails = await validateLearningScope(job.input.scope);
      } catch (error) {
        finish(id, {
          status: 'needs_input',
          stage: '请重新确认资料范围',
          requiresScopeConfirmation: true,
          question: `所选范围暂时无法使用：${error instanceof Error ? error.message : String(error)}。请返回学习中心检查资料并重新选择范围；旧任务和已有成果会保留。`,
        });
        return;
      }
    }
    if (job.action === 'assignment') {
      if (!job.input.assignmentId) throw new Error('请选择具体的 Canvas 未提交作业');
      const todos = await refreshTodos({ courseId: course.id }),
        coverage = todos.canvasCourses?.find((item) => item.id === course.id);
      if (
        !todos.connected ||
        (todos.canvasCourses
          ? !coverage?.syncedAt || coverage.error
          : todos.error || !todos.syncedAt)
      )
        throw new Error(coverage?.error || todos.error || '无法确认当前课程的提交状态');
      const assignment = todos.items.find(
        (item) =>
          item.source === 'canvas' &&
          item.courseId === course.id &&
          item.assignmentId === job.input.assignmentId,
      );
      if (!assignment) throw new Error('Canvas 中未找到该作业，请刷新列表');
      if (['submitted', 'graded', 'excused'].includes(assignment.status)) {
        finish(id, {
          status: 'skipped',
          stage: '已跳过',
          result: 'Canvas 已显示提交、批改或豁免，本次不再处理。',
        });
        return;
      }
      if (!['pending', 'resubmit'].includes(assignment.status))
        throw new Error('提交状态尚未确认，未开始处理');
      selection.assignment = assignment;
      update(id, { stage: '核对原题与附件版本' });
      const synced = await syncLocalCanvas({
        courseId: course.id,
        assignmentIds: [job.input.assignmentId],
      });
      if (synced.failed.length)
        throw new Error(`本次作业资料未能完整更新：${synced.failed.join('；')}`);
      await refreshLearningSources(course.id);
      state = getLearningState({ includePractice: false });
      const refreshed = state.courses.find(
        (item) => item.id === job.courseId && item.projectId === job.projectId,
      );
      if (!refreshed) throw new Error('课程关联已变化，请重新选择作业');
      course = refreshed;
    }
    const sources = course.sources.filter(
      (source) =>
        job.input.sourceIds?.includes(source.sourceId) ||
        job.input.scope?.items.some(
          (item) => item.kind === 'source' && item.id === source.sourceId,
        ) ||
        source.sourceId === `assignment:${job.input.assignmentId}` ||
        (source.localPath &&
          job.input.paths?.some((path) => workspacePathAffected(source.localPath!, path))),
    );
    const missingSourceIds = (job.input.sourceIds ?? []).filter(
      (sourceId) => !sources.some((source) => source.sourceId === sourceId),
    );
    if (missingSourceIds.length)
      throw new Error('所选资料已移除或关联发生变化，请在课程页面重新选择，未扩大处理范围');
    selection.sources = sources;
    const target = [...state.tasks, ...state.notes].find(
      (item) =>
        (item.id === job.input.targetId ||
          (job.action === 'notes' &&
            job.input.scope?.items.some(
              (selected) => selected.kind === 'note' && selected.id === item.id,
            ))) &&
        item.courseId === course.id,
    );
    prompt = [
      learningPrompt(course, job.action as LearningAction, target, selection),
      contextFor({ courseId: course.id, personal: false }),
    ]
      .filter(Boolean)
      .join('\n\n');
    job = update(id, {
      courseName: course.name,
      outputDirectory: course.directory,
      sourceVersions: sources.map(({ sourceId, version }) => ({ sourceId, version })),
    });
  }
  if (stopping || ['stopped', 'interrupted'].includes(read(id).status)) return;
  const chat = job.sessionId ? openSession(job.sessionId) : newSession(job.projectId, 'library');
  if (!chat.sessionId || !chat.configured) throw new Error('请先配置可用模型，再恢复任务');
  const sessionId = chat.sessionId;
  if (chat.running) throw new Error('关联对话仍在处理，请等待它结束后恢复');
  markManagedSession(sessionId);
  update(id, { sessionId, stage: '正在处理' });
  const instructions = `任务中心 jobId=${id}。阶段变化时调用 report_job_progress，提供 stage 和简短 summary。需要关键信息时调用该工具设置 question，说明缺什么，然后结束本轮等待用户补充。完成后用该工具登记实际存在的成果 files（path 和 title），再给出简洁结果；生成内容不等于已复核或已提交。`;
  const resume = job.sessionId
    ? `这是同一任务的继续处理。先检查已经生成的文件和前轮进度，保护用户修改，避免重复工作。\n${job.response ? `用户补充：${job.response}` : ''}\n当前任务与来源：\n`
    : '';
  let terminal = 'completed';
  const off = subscribeRunEvents((event) => {
    if (event.sessionId !== sessionId) return;
    if (['failed', 'stopped', 'interrupted'].includes(event.status)) terminal = event.status;
    try {
      if (
        event.status === 'running' &&
        event.activeTool &&
        !stopping &&
        read(id).status === 'running'
      )
        update(id, { stage: '正在读取、生成或核验资料' });
    } catch (error) {
      console.error('Task progress could not be saved', error);
    }
  });
  try {
    const next = await askSession(sessionId, {
      text: [resume, prompt, instructions].filter(Boolean).join('\n\n'),
      attachments: [],
      context: [],
    });
    if (stopping || ['stopped', 'interrupted'].includes(read(id).status)) return;
    const reply = next.messages.findLast((message) => message.role === 'assistant');
    const patch = { result: reply?.content ?? '', usage: next.contextUsage ?? null };
    const practiceCards = collectPracticeResults(read(id));
    if (terminal === 'failed') {
      finish(id, {
        ...patch,
        status: 'failed',
        error: reply?.content || '模型处理失败',
        stage: '处理失败',
      });
      return;
    }
    if (
      terminal === 'stopped' ||
      terminal === 'interrupted' ||
      reply?.stopped ||
      reply?.interrupted
    ) {
      finish(id, { ...patch, status: 'stopped', stage: '已停止' });
      return;
    }
    const current = read(id);
    if (current.question) {
      finish(id, { ...patch, status: 'needs_input', stage: '需要你补充' });
      return;
    }
    let files = current.files;
    let resultRefs = current.resultRefs;
    if (job.domain === 'learning') {
      const state = getLearningState({ includePractice: false });
      const sourceIds = new Set(job.input.sourceIds ?? []);
      for (const item of job.input.scope?.items ?? [])
        if (item.kind === 'source') sourceIds.add(item.id);
      for (const source of state.courses.find((course) => course.id === job.courseId)?.sources ??
        [])
        if (
          source.localPath &&
          job.input.paths?.some((path) => workspacePathAffected(source.localPath!, path))
        )
          sourceIds.add(source.sourceId);
      const found =
        job.action === 'notes'
          ? state.notes
              .filter(
                (note) =>
                  note.courseId === job.courseId &&
                  (note.id === job.input.targetId ||
                    job.input.scope?.items.some(
                      (item) => item.kind === 'note' && item.id === note.id,
                    ) ||
                    note.coveredSources.some((source) => sourceIds.has(source.sourceId))),
              )
              .map((note) => ({ path: note.path, title: basename(note.path) }))
          : job.action === 'practice'
            ? []
            : state.tasks
                .filter(
                  (task) =>
                    task.courseId === job.courseId &&
                    (task.id === job.input.targetId ||
                      task.assignmentSourceId === `assignment:${job.input.assignmentId}` ||
                      (task.assignmentSourceId && sourceIds.has(task.assignmentSourceId))),
                )
                .flatMap((task) =>
                  task.deliverables.map((file) => ({
                    path: file.path,
                    title: basename(file.path),
                  })),
                );
      files = [...new Map([...files, ...found].map((file) => [file.path, file])).values()];
      if (job.action === 'notes' && job.input.scope) {
        const sourceSelection = {
          ...job.input.scope,
          items: job.input.scope.items.filter((item) => item.kind === 'source'),
        };
        const noteSelection = job.input.scope.items.filter((item) => item.kind === 'note');
        const notes = state.notes.filter(
          (note) => note.courseId === job.courseId && found.some((file) => file.path === note.path),
        );
        const covered = learningScopesCover(
          notes.flatMap((note) => note.coveredScopes ?? []),
          sourceSelection,
        );
        if (
          !covered ||
          !notes.length ||
          noteSelection.some((item) => !notes.some((note) => note.id === item.id))
        ) {
          finish(id, {
            ...patch,
            files,
            status: 'failed',
            stage: '笔记覆盖范围尚未确认',
            error: '已有文件已保留，但尚未登记本次全部页段或章节的实际笔记覆盖。可检查进度并继续。',
          });
          return;
        }
      }
      if (job.action === 'practice') {
        const cards = practiceCards;
        resultRefs = cards.length
          ? [
              {
                kind: 'practice-group',
                courseId: job.courseId!,
                groupId: job.id,
                title: `打开练习（${cards.length} 题）`,
              },
            ]
          : [];
        const expectedCount = job.input.practiceCount ?? 5;
        const incomplete = cards.filter(
          (card) =>
            !card.knowledge?.trim() ||
            !card.strategy?.trim() ||
            !card.pitfalls?.trim() ||
            !card.scope ||
            !learningScopesCover([job.input.scope!], card.scope),
        );
        if (cards.length !== expectedCount || incomplete.length) {
          finish(id, {
            ...patch,
            files,
            resultRefs,
            status: 'failed',
            stage: '练习尚未完整保存',
            error: `已保存 ${cards.length} / ${expectedCount} 题${incomplete.length ? `，其中 ${incomplete.length} 题缺少完整解析、范围记录或超出所选范围` : ''}；可检查进度并继续，已保存题目会保留。`,
          });
          return;
        }
      }
    }
    if (job.remoteId) {
      checkProjectLocation(job);
      // 同一会话恢复后会保留先前登记的文件，不能据此假定文件仍在。
      if (files.length) {
        const controller = new AbortController();
        activeController = controller;
        update(id, { stage: '确认远程成果' });
        files = await checkedRemoteFiles(
          job.remoteId,
          job.outputDirectory!,
          files,
          controller.signal,
        );
        if (stopping || controller.signal.aborted || read(id).status !== 'running') return;
        checkProjectLocation(job);
      }
    } else
      files = files.flatMap((file) => {
        try {
          return [{ ...file, path: locateSessionFile(sessionId, file.path) }];
        } catch {
          return [];
        }
      });
    finish(id, {
      ...patch,
      files,
      resultRefs,
      status: 'completed',
      stage: '本轮处理结束',
      response: undefined,
    });
  } finally {
    off();
    markManagedSession(sessionId, false);
  }
}
export function reportJobProgress(raw: unknown) {
  const value = progressSchema.parse(raw),
    job = read(value.jobId);
  if (activeId !== job.id || job.status !== 'running')
    throw new Error('只有当前运行任务能更新进度');
  if (job.remoteId) throw new Error('请通过当前远端会话更新任务进度');
  const files = value.files?.map((file) => ({
    path: locateSessionFile(job.sessionId!, file.path),
    title: file.title,
  }));
  return saveProgress(job, value, files);
}

export async function reportRemoteJobProgress(
  sessionId: string,
  raw: unknown,
  signal?: AbortSignal,
) {
  const value = progressSchema.parse(raw);
  function currentJob() {
    signal?.throwIfAborted();
    const job = read(value.jobId);
    if (
      activeId !== job.id ||
      job.status !== 'running' ||
      job.sessionId !== sessionId ||
      job.domain !== 'project' ||
      !job.remoteId ||
      !job.outputDirectory
    )
      throw new Error('只能更新当前远端会话正在执行的项目任务');
    checkProjectLocation(job);
    return job;
  }
  const job = currentJob();
  const files = value.files
    ? await checkedRemoteFiles(job.remoteId!, job.outputDirectory!, value.files, signal)
    : undefined;
  // 核验期间用户可能已停止任务，或切换了项目连接。
  return saveProgress(currentJob(), value, files);
}

function saveProgress(
  job: StoredJob,
  value: z.output<typeof progressSchema>,
  files: ExecutionJob['files'] | undefined,
) {
  update(job.id, {
    stage: value.stage,
    ...(value.summary ? { result: value.summary } : {}),
    ...(value.question ? { question: value.question } : {}),
    ...(files ? { files } : {}),
  });
  return { saved: true };
}

/** 点击历史结果时，核对项目、当前连接和实际文件，不接受任意远端路径。 */
export async function locateRemoteJobFile(rawId: unknown, rawPath: unknown) {
  const id = z.string().uuid().parse(rawId);
  const path = z.string().min(1).max(32767).parse(rawPath);
  function lookup() {
    const job = read(id);
    const file = job.files.find((item) => item.path === path);
    if (job.domain !== 'project' || !job.remoteId || !job.outputDirectory || !file)
      throw new Error('当前任务未登记此远程成果');
    checkProjectLocation(job);
    return { remoteId: job.remoteId, directory: job.outputDirectory, file };
  }
  const { remoteId, directory, file } = lookup();
  const [verified] = await checkedRemoteFiles(remoteId, directory, [file]);
  lookup();
  return verified!.path;
}
export function registerJobsIpc() {
  const handlers = {
    'get-state': getJobState,
    enqueue: enqueueJob,
    cancel: cancelJob,
    resume: resumeJob,
    reorder: reorderJobs,
    'locate-remote-file': locateRemoteJobFile,
  };
  for (const [name, fn] of Object.entries(handlers))
    ipcMain.handle(`jobs:${name}`, (event, ...args) => {
      checkWorkspaceSender(event);
      return (fn as (...args: unknown[]) => unknown)(...args);
    });
}
