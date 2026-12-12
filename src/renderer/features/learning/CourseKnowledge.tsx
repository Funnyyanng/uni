import { MineruImport } from './MineruImport';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, LoaderCircle } from 'lucide-react';
import type { LearningCourse } from '../../../shared/learning';
import {
  citationLabel,
  type CourseAnswer,
  type CourseCitation,
  type CourseConcept,
} from '../../../shared/course-knowledge';
import { Button } from '../../components/ui/button';
import { useNavigationStore } from '../../navigation/view';
import { errorText } from '../../workspace/store';
import { LearningMarkdown } from './LearningMarkdown';
import { jobLabels } from '../jobs/JobCard';
import { useInitializeJobs, useJobs } from '../jobs/store';

const lastAnswers = new Map<number, { question: string; result: CourseAnswer }>();

export function CourseKnowledge({
  course,
  reveal: show,
}: {
  course: LearningCourse;
  reveal?: number;
}) {
  const [question, setQuestion] = useState(() => lastAnswers.get(course.id)?.question ?? '');
  const [result, setResult] = useState(() => lastAnswers.get(course.id)?.result);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState<'answer' | 'search' | null>(null);
  const [starting, setStarting] = useState(false);
  const [visual, setVisual] = useState(false);
  const [includeVisual, setIncludeVisual] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  useInitializeJobs();
  const job = useJobs((state) =>
    state.jobs.findLast(
      (item) =>
        item.action === 'knowledge' && item.courseId === course.id && item.domain === 'learning',
    ),
  );
  const compiling = starting || job?.status === 'queued' || job?.status === 'running';
  const finishedAt = job?.finishedAt;
  useEffect(() => {
    if (show === undefined || !details.current) return;
    details.current.open = true;
    details.current.scrollIntoView?.({ block: 'nearest' });
  }, [show]);
  const [selected, setSelected] = useState<string[]>([]);
  const [concepts, setConcepts] = useState<CourseConcept[]>([]);
  const [filter, setFilter] = useState('');
  const api = window.dela?.learning;
  useEffect(() => {
    let mounted = true;
    void api
      ?.listConcepts?.(course.id)
      .then((items) => {
        if (mounted) setConcepts(items);
      })
      .catch((cause) => {
        if (mounted) setError(errorText(cause));
      });
    return () => {
      mounted = false;
    };
  }, [api, course.id, finishedAt]);

  async function ask(searchOnly = false) {
    if (!api || asking || question.trim().length < 2) return;
    setAsking(searchOnly ? 'search' : 'answer');
    setError('');
    setResult(undefined);
    try {
      const next = await api.askCourse({
        courseId: course.id,
        question,
        searchOnly,
        includeVisual,
      });
      lastAnswers.set(course.id, { question, result: next });
      setResult(next);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setAsking(null);
    }
  }

  async function reveal(citation: CourseCitation) {
    if (!api) return;
    try {
      const { path, projectId } = await api.resolveCitation({
        courseId: course.id,
        sourceId: citation.sourceId,
        revision: citation.revision,
      });
      const navigation = useNavigationStore.getState();
      if (navigation.openProject(projectId))
        navigation.openDocument(path, {
          keep: true,
          page: citation.kind === 'text' ? undefined : citation.unit,
        });
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function compile() {
    const jobs = window.dela?.jobs;
    if (!jobs || compiling || !selected.length) return;
    setStarting(true);
    setError('');
    try {
      await jobs.enqueue({
        domain: 'learning',
        action: 'knowledge',
        projectId: course.projectId,
        courseId: course.id,
        sourceIds: selected,
        knowledgeVisual: visual,
        title: `整理课程知识库 · ${course.name}`,
      });
      await useJobs.getState().refresh();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setStarting(false);
    }
  }

  const sources = course.sources.filter((source) =>
    /\.(pdf|pptx|docx|md|markdown|txt)$/i.test(source.localPath ?? ''),
  );
  const link = (citation: CourseCitation) => (
    <Button
      size="sm"
      variant="outline"
      className="max-w-full whitespace-normal text-left"
      onClick={() => void reveal(citation)}
    >
      <ArrowUpRight aria-hidden /> [{citation.id}] {citation.title} · {citationLabel(citation)}
    </Button>
  );
  return (
    <section className="space-y-4 rounded-2xl border border-line bg-inset p-5">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <BookOpen size={16} className="text-bui-accent-ink" /> {course.name}
        </h2>
        <p className="mt-1 text-xs text-ink-3">
          从已下载的课程资料中查找依据，点击引用可回到原文。
        </p>
      </div>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void ask();
        }}
      >
        <textarea
          className="min-h-20 w-full rounded-xl border border-line-strong bg-surface p-3 text-sm"
          aria-label="课程问题"
          value={question}
          maxLength={1000}
          placeholder="输入问题，或输入关键词查找原文…"
          onChange={(event) => setQuestion(event.target.value)}
        />
        <Button type="submit" disabled={asking !== null || question.trim().length < 2}>
          {asking === 'answer' && <LoaderCircle className="animate-spin" />}
          {asking === 'answer' ? '正在检索及回答' : '查资料并回答'}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={asking !== null || question.trim().length < 2}
          onClick={() => void ask(true)}
        >
          {asking === 'search' ? '正在检索' : includeVisual ? '只检索图文' : '只查原文'}
        </Button>
      </form>
      <MineruImport key={course.id} course={course} />
      {concepts.some(({ citations }) => citations.some(({ visual }) => !!visual)) && (
        <label className="flex items-center gap-2 text-xs text-ink-3">
          <input
            type="checkbox"
            checked={includeVisual}
            onChange={(event) => setIncludeVisual(event.target.checked)}
          />
          检索时包含已补读的页面
        </label>
      )}
      {error && (
        <p role="alert" className="text-xs text-red">
          {error}
        </p>
      )}
      {result && (
        <div className="space-y-3">
          <p role="status" className="text-xs text-ink-3">
            已检索 {result.indexed} 份资料
            {result.unavailable > 0 && ` · ${result.unavailable} 份未下载或缺少可提取正文`}
          </p>
          {!!result.sourceIssues?.length && (
            <details className="text-xs text-ink-3">
              <summary className="cursor-pointer">查看正文提取提示</summary>
              <ul className="mt-1 space-y-1">
                {result.sourceIssues.map(({ sourceId, title, reason }) => (
                  <li key={sourceId}>
                    {title} · {reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {result.warning && <p className="text-xs text-orange">{result.warning}</p>}
          {result.answer && <LearningMarkdown evidenceOnly>{result.answer}</LearningMarkdown>}
          {result.citations.map((citation) => (
            <div key={citation.id} className="space-y-2 rounded-control border border-line p-2">
              {link(citation)}
              {citation.visual && <span className="ml-2 text-xs text-ink-3">含视觉补读</span>}
              <details>
                <summary className="cursor-pointer text-xs">查看引用片段</summary>
                <p className="my-2 whitespace-pre-wrap text-13 text-ink-2">{citation.excerpt}</p>
              </details>
            </div>
          ))}
        </div>
      )}
      <details ref={details} className="space-y-3 border-t border-line pt-3">
        <summary className="cursor-pointer text-sm font-medium">
          课程知识库{' '}
          <span className="ml-2 text-xs font-normal text-ink-3">{concepts.length} 个知识点</span>
        </summary>
        <div className="space-y-3 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <fieldset className="max-h-40 min-w-64 flex-1 space-y-1 overflow-auto rounded-control border border-line p-2">
              <legend className="px-1 text-xs text-ink-3">选择要整理的课件</legend>
              {sources.length === 0 && <p className="text-xs text-ink-3">暂无已下载的可读课件</p>}
              {sources.map((source) => (
                <label key={source.sourceId} className="flex items-start gap-2 text-13">
                  <input
                    type="checkbox"
                    checked={selected.includes(source.sourceId)}
                    disabled={
                      compiling || (selected.length >= 50 && !selected.includes(source.sourceId))
                    }
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelected((prior) =>
                        checked
                          ? [...prior, source.sourceId]
                          : prior.filter((id) => id !== source.sourceId),
                      );
                    }}
                  />
                  {source.title}
                </label>
              ))}
            </fieldset>
            <Button
              size="sm"
              disabled={compiling || selected.length === 0}
              onClick={() => void compile()}
            >
              {compiling ? '任务处理中' : '整理所选课件'}
            </Button>
          </div>
          <label className="flex flex-wrap items-start gap-2 text-13">
            <input
              type="checkbox"
              checked={visual}
              disabled={compiling}
              onChange={(event) => setVisual(event.target.checked)}
            />
            <span>
              图文补读
              <span className="ml-2 text-xs text-ink-3">
                将缺正文或含图形的 PDF／PPTX 页图发送给当前模型，纯文字页优先使用本地正文。
              </span>
            </span>
          </label>
          {job && (
            <div className="space-y-1" role="status">
              <p className="text-xs text-ink-3">
                {jobLabels[job.status]} · {job.stage}
              </p>
              {job.result && <p className="text-xs text-ink-3">{job.result}</p>}
              {job.error && <p className="whitespace-pre-wrap text-xs text-red">{job.error}</p>}
              <Button
                size="sm"
                variant="outline"
                onClick={() => useNavigationStore.getState().openJob(job.id)}
              >
                查看任务
              </Button>
            </div>
          )}
          {concepts.length > 0 && (
            <input
              className="rounded-control border border-line bg-field p-2 text-13"
              aria-label="筛选知识点"
              placeholder="筛选知识点"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          )}
          {concepts
            .filter((entry) =>
              `${entry.title} ${entry.explanation}`.toLowerCase().includes(filter.toLowerCase()),
            )
            .map((entry) => (
              <details
                key={`${entry.citations[0]!.sourceId}:${entry.citations[0]!.unit}`}
                className="rounded-control border border-line p-2"
              >
                <summary className="cursor-pointer text-sm">{entry.title}</summary>
                <div className="my-2">
                  <LearningMarkdown evidenceOnly>{entry.explanation}</LearningMarkdown>
                </div>
                {entry.keyPoints.length > 0 && (
                  <ul className="my-2 list-disc pl-5 text-13">
                    {entry.keyPoints.map((point, index) => (
                      <li key={index}>
                        <LearningMarkdown evidenceOnly>{point}</LearningMarkdown>
                      </li>
                    ))}
                  </ul>
                )}
                {entry.citations.map((citation) => (
                  <div className="mb-2" key={citation.unit}>
                    {link(citation)}
                    {citation.visual && (
                      <details className="mt-1 text-xs text-ink-3">
                        <summary className="cursor-pointer">查看原文节选与视觉补读</summary>
                        {citation.excerpt && (
                          <p className="my-2 whitespace-pre-wrap">原文节选 · {citation.excerpt}</p>
                        )}
                        <LearningMarkdown evidenceOnly>{citation.visual.text}</LearningMarkdown>
                        {citation.visual.uncertainties.map((item) => (
                          <p className="text-orange" key={item}>
                            待核对 · {item}
                          </p>
                        ))}
                      </details>
                    )}
                  </div>
                ))}
              </details>
            ))}
        </div>
      </details>
    </section>
  );
}
