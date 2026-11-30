import { useEffect, useState } from 'react';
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

const lastAnswers = new Map<number, { question: string; result: CourseAnswer }>();

export function CourseKnowledge({ course }: { course: LearningCourse }) {
  const [question, setQuestion] = useState(() => lastAnswers.get(course.id)?.question ?? '');
  const [result, setResult] = useState(() => lastAnswers.get(course.id)?.result);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [progress, setProgress] = useState('');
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
  }, [api, course.id]);

  async function ask() {
    if (!api || asking || question.trim().length < 2) return;
    setAsking(true);
    setError('');
    setResult(undefined);
    try {
      const next = await api.askCourse({ courseId: course.id, question });
      lastAnswers.set(course.id, { question, result: next });
      setResult(next);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setAsking(false);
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
    if (!api || compiling || !selected.length) return;
    setCompiling(true);
    setProgress('');
    setError('');
    try {
      const { added, reused, failures } = await api.compileKnowledge({
        courseId: course.id,
        sourceIds: selected,
      });
      setProgress(`已整理 ${added} 组，复用 ${reused} 组`);
      if (failures.length) setError(failures.join('；'));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      try {
        setConcepts(await api.listConcepts(course.id));
      } catch (cause) {
        setError(errorText(cause));
      }
      setCompiling(false);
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
    <section className="space-y-4 rounded-card border border-line bg-surface p-4">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <BookOpen size={16} /> 问这门课
        </h2>
        <p className="mt-1 text-xs text-ink-3">
          从{course.name}的已下载资料检索正文，点击引用打开原文。
        </p>
      </div>
      <form
        className="flex flex-wrap items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void ask();
        }}
      >
        <textarea
          className="min-h-12 min-w-48 flex-1 rounded-control border border-line bg-field p-2 text-13"
          aria-label="课程问题"
          value={question}
          maxLength={1000}
          placeholder="例如：按公允价格回购，为什么每股价值不变？"
          onChange={(event) => setQuestion(event.target.value)}
        />
        <Button type="submit" disabled={asking || question.trim().length < 2}>
          {asking && <LoaderCircle className="animate-spin" />}{' '}
          {asking ? '正在检索及回答' : '查资料并回答'}
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-xs text-red">
          {error}
        </p>
      )}
      {result && (
        <div className="space-y-3">
          <p role="status" className="text-xs text-ink-3">
            已检索 {result.indexed} 份资料
            {result.unavailable > 0 && ` · ${result.unavailable} 份未下载或无法提取正文`}
          </p>
          {result.warning && <p className="text-xs text-orange">{result.warning}</p>}
          {result.answer && <LearningMarkdown evidenceOnly>{result.answer}</LearningMarkdown>}
          {result.citations.map((citation) => (
            <div key={citation.id} className="space-y-2 rounded-control border border-line p-2">
              {link(citation)}
              <details>
                <summary className="cursor-pointer text-xs">查看引用片段</summary>
                <p className="my-2 whitespace-pre-wrap text-13 text-ink-2">{citation.excerpt}</p>
              </details>
            </div>
          ))}
        </div>
      )}
      <details className="space-y-3 border-t border-line pt-3">
        <summary className="cursor-pointer text-sm font-medium">课程知识库</summary>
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
              {compiling ? '正在整理知识点' : '自动整理知识点'}
            </Button>
          </div>
          {progress && (
            <p role="status" className="text-xs text-ink-3">
              {progress}
            </p>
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
                  <span className="mr-2" key={citation.unit}>
                    {link(citation)}
                  </span>
                ))}
              </details>
            ))}
        </div>
      </details>
    </section>
  );
}
