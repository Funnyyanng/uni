import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, RefreshCw } from 'lucide-react';
import type {
  LearningCourse,
  LearningNote,
  LearningPage,
  LearningPracticeCard,
  LearningPracticeSummary,
} from '../../../shared/learning';
import type { LearningScope } from '../../../shared/learning-scope';
import { Button } from '../../components/ui/button';
import { showToast } from '../../app/toasts';
import { errorText } from '../../workspace/store';
import { LearningScopePicker, scopeItemLabel } from './LearningScopePicker';
import { PracticeItem } from './PracticeItem';
import { NoteHistory } from './NoteHistory';
import type { LearningAction, LearningSelection } from './learning-prompt';

const fieldClass =
  'rounded-control bg-field px-3 py-2 text-13 text-ink shadow-hairline outline-none focus-visible:outline-2 focus-visible:outline-bui-accent';

export function LearningStudyPanel({
  course,
  tab,
  onTabChange,
  start,
  starting,
  refresh,
  groupId,
  onClearGroup,
  openFile,
}: {
  course: LearningCourse;
  tab: '笔记' | '练习';
  onTabChange: (tab: '笔记' | '练习') => void;
  start: (
    action: LearningAction,
    target?: LearningNote,
    selection?: LearningSelection,
  ) => Promise<void>;
  starting: boolean;
  refresh: number;
  groupId?: string;
  onClearGroup: () => void;
  openFile: (course: LearningCourse, path: string) => void;
}) {
  const [scope, setScope] = useState<LearningScope>({ courseId: course.id, items: [] });
  const [valid, setValid] = useState(false);
  const [practiceCount, setPracticeCount] = useState('5');
  const [preset, setPreset] = useState<{ id: string; seq: number } | null>(null);
  const presetSeq = useRef(0);
  const [localRefresh, setLocalRefresh] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [sourceId, setSourceId] = useState('');
  const [onlyScope, setOnlyScope] = useState(false);
  const [offset, setOffset] = useState(0);
  const [notesOffset, setNotesOffset] = useState(0);
  const [notesPage, setNotesPage] = useState<LearningPage<LearningNote> | null>(null);
  const [practicePage, setPracticePage] = useState<LearningPage<LearningPracticeSummary> | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const loadKey = JSON.stringify([
    course.id,
    groupId,
    query,
    filter,
    sourceId,
    onlyScope ? scope : null,
  ]);
  useEffect(() => setOffset(0), [loadKey]);
  useEffect(() => {
    if (tab === '练习' && onlyScope && !valid) {
      setError('请先完成上方范围设置，再查看该范围的练习。');
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    const api = window.dela!.learning;
    const request =
      tab === '笔记'
        ? api.queryNotes({ courseId: course.id, offset: notesOffset, limit: 50 })
        : api.queryPractice({
            courseId: course.id,
            offset,
            limit: 50,
            query,
            groupId,
            sourceId: sourceId || undefined,
            ...(onlyScope && valid ? { scope } : {}),
            ...(filter === 'favorite'
              ? { favorite: true }
              : filter === 'difficult'
                ? { difficult: true }
                : filter === 'history'
                  ? { hasHistory: true }
                  : filter === 'due'
                    ? { dueBefore: new Date().toISOString() }
                    : {}),
          });
    void request
      .then((page) => {
        if (active) {
          if (tab === '笔记') setNotesPage(page as LearningPage<LearningNote>);
          else setPracticePage(page as LearningPage<LearningPracticeSummary>);
          setError('');
        }
      })
      .catch((reason) => {
        if (active) setError(errorText(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [course.id, tab, offset, notesOffset, refresh, localRefresh, loadKey, valid]);
  const count = Number(practiceCount);
  const countValid = Number.isInteger(count) && count >= 1 && count <= 20;
  const selectedSources = course.sources.filter((source) =>
    scope.items.some((item) => item.kind === 'source' && item.id === source.sourceId),
  );
  const selection: LearningSelection = {
    scope,
    sources: selectedSources,
    paths: scope.items.map((item) => item.path),
    practiceCount: count,
  };
  const notes = notesPage?.items ?? [];
  const practice = onlyScope && !valid ? [] : (practicePage?.items ?? []);
  const setCard = (card: LearningPracticeCard) =>
    setPracticePage((previous) =>
      previous
        ? {
            ...previous,
            items: previous.items.map((item) =>
              item.id === card.id
                ? {
                    ...card,
                    attemptCount: card.attempts.length,
                    selfReviewCount: card.selfReviews?.length ?? 0,
                    versionCount: card.versions?.length ?? 0,
                  }
                : item,
            ),
          }
        : previous,
    );
  return (
    <div className="space-y-4">
      <LearningScopePicker
        course={course}
        value={scope}
        onChange={setScope}
        onValidChange={setValid}
        preset={preset}
        refresh={refresh + localRefresh}
      />
      <div className="flex flex-wrap items-center gap-3 rounded-card border border-line p-4">
        <Button
          disabled={starting || !valid}
          onClick={() => void start('notes', undefined, selection)}
          variant={tab === '笔记' ? 'default' : 'outline'}
        >
          整理／更新所选笔记
        </Button>
        <label className="flex items-center gap-2 text-xs text-ink-3">
          练习题数
          <input
            aria-label="练习题数"
            className={`${fieldClass} w-20`}
            type="number"
            min={1}
            max={20}
            value={practiceCount}
            onChange={(event) => setPracticeCount(event.target.value)}
          />
        </label>
        <Button
          disabled={starting || !valid || !countValid}
          onClick={() => void start('practice', undefined, selection)}
          variant={tab === '练习' ? 'default' : 'outline'}
        >
          生成所选范围练习
        </Button>
        {!countValid && (
          <p className="text-xs text-red" role="alert">
            题数请填写 1–20 的整数。
          </p>
        )}
        <p className="w-full text-xs text-ink-3">
          仅点击生成或更新才会调用 AI；任务进度与成果入口显示在本页。复习范围和节奏由你决定。
        </p>
      </div>
      {error && (
        <p role="alert" className="rounded-control bg-red-tint p-3 text-13 text-red">
          {error}
          <button className="ml-2 underline" onClick={() => setLocalRefresh((n) => n + 1)}>
            重试
          </button>
        </p>
      )}
      {tab === '笔记' ? (
        <section aria-label="课程笔记" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-15 font-medium">已有笔记 · {notesPage?.total ?? '…'} 份</h2>
            {loading && (
              <span role="status" className="text-xs text-ink-3">
                正在读取笔记…
              </span>
            )}
          </div>
          {!notes.length && !loading && !error && (
            <p className="rounded-card border border-dashed border-line p-8 text-center text-13 text-ink-3">
              还没有课程笔记。选择上方范围，再点击「整理／更新所选笔记」。
            </p>
          )}
          {notes.map((note) => (
            <article className="space-y-3 rounded-card border border-line p-5" key={note.id}>
              <div className="flex items-start gap-3">
                <BookOpen className="mt-0.5 size-5 text-ink-3" />
                <div className="min-w-0">
                  <h3 className="text-15 font-medium">{note.title}</h3>
                  <p className="mt-1 text-xs text-ink-3">
                    更新于 {new Date(note.updatedAt).toLocaleString('zh-CN')}
                  </p>
                </div>
              </div>
              {note.coveredScopes?.length ? (
                <details className="text-xs text-ink-3">
                  <summary className="cursor-pointer">
                    已记录覆盖范围 ·{' '}
                    {note.coveredScopes.reduce((n, item) => n + item.items.length, 0)} 项
                  </summary>
                  <div className="mt-2 space-y-1">
                    {note.coveredScopes.flatMap((coverage, index) =>
                      coverage.items.map((item) => (
                        <p key={`${index}:${item.kind}:${item.id}`}>
                          {item.title}：{scopeItemLabel(item)}
                        </p>
                      )),
                    )}
                  </div>
                </details>
              ) : (
                <p className="text-xs text-ink-3">
                  关联 {note.coveredSources.length} 份资料 · 未记录具体范围
                </p>
              )}
              {note.warnings.map((warning) => (
                <p className="text-xs text-orange" key={warning}>
                  {warning}
                </p>
              ))}
              <NoteHistory
                note={note}
                onRestored={() => {
                  setLocalRefresh((n) => n + 1);
                  showToast({ variant: 'success', title: '笔记已恢复，恢复前版本已保留' });
                }}
              />
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setPreset({ id: note.id, seq: ++presetSeq.current });
                    onTabChange('笔记');
                  }}
                >
                  选择这份笔记范围
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPreset({ id: note.id, seq: ++presetSeq.current });
                    onTabChange('练习');
                  }}
                >
                  按这份笔记练习
                </Button>
                <Button size="sm" variant="outline" onClick={() => openFile(course, note.path)}>
                  打开笔记
                  <ArrowUpRight className="size-3.5" />
                </Button>
              </div>
            </article>
          ))}
          {notesPage && (
            <Pagination
              page={notesPage}
              disabled={loading}
              onChange={setNotesOffset}
              label="笔记"
            />
          )}
        </section>
      ) : (
        <section aria-label="课程练习" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-15 font-medium">
              {groupId ? '本次生成的练习' : '自主回顾'} · {practicePage?.total ?? '…'} 题
            </h2>
            <div className="flex items-center gap-2">
              {groupId && (
                <Button size="sm" variant="outline" onClick={onClearGroup}>
                  查看全部练习
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                aria-label="刷新练习"
                onClick={() => setLocalRefresh((n) => n + 1)}
                disabled={loading}
              >
                <RefreshCw className="size-4" />
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              aria-label="搜索练习"
              className={`${fieldClass} min-w-44 flex-1`}
              placeholder="搜索题目与答案…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <select
              aria-label="筛选练习记录"
              className={fieldClass}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            >
              <option value="all">全部练习</option>
              <option value="favorite">收藏</option>
              <option value="difficult">疑难题</option>
              <option value="history">有历史记录</option>
              <option value="due">旧到期记录</option>
            </select>
            <select
              aria-label="按来源资料筛选"
              className={`${fieldClass} max-w-64`}
              value={sourceId}
              onChange={(event) => setSourceId(event.target.value)}
            >
              <option value="">所有来源资料</option>
              {course.sources.map((source) => (
                <option key={source.sourceId} value={source.sourceId}>
                  {source.title}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-xs text-ink-3">
            <input
              type="checkbox"
              checked={onlyScope}
              disabled={!valid && !onlyScope}
              onChange={(event) => setOnlyScope(event.target.checked)}
            />
            仅查看与上方所选范围相关的练习
          </label>
          {filter === 'due' && (
            <p className="text-xs text-ink-3">
              仅展示过去保存的到期安排，不会为你安排今天必须完成的任务。
            </p>
          )}
          {loading && (
            <p role="status" className="text-xs text-ink-3">
              正在读取练习…
            </p>
          )}
          {!practice.length && !loading && !error && (
            <p className="rounded-card border border-dashed border-line p-8 text-center text-13 text-ink-3">
              {groupId
                ? '这组练习尚未保存。生成结束后可刷新，失败时到任务进度重试。'
                : '当前筛选下还没有练习。选择上方范围即可生成，也可以调整筛选。'}
            </p>
          )}
          {practice.map((card) => (
            <PracticeItem item={card} course={course} key={card.id} onUpdated={setCard} />
          ))}
          {practicePage && (
            <Pagination page={practicePage} disabled={loading} onChange={setOffset} label="练习" />
          )}
        </section>
      )}
    </div>
  );
}

function Pagination({
  page,
  disabled,
  onChange,
  label,
}: {
  page: LearningPage<unknown>;
  disabled: boolean;
  onChange: (offset: number) => void;
  label: string;
}) {
  if (page.total <= page.limit) return null;
  return (
    <nav
      aria-label={`${label}分页`}
      className="flex items-center justify-center gap-4 text-xs text-ink-3"
    >
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || page.offset === 0}
        onClick={() => onChange(Math.max(0, page.offset - page.limit))}
      >
        上一页
      </Button>
      <span>
        {page.offset + 1}–{Math.min(page.offset + page.limit, page.total)} / {page.total}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || page.offset + page.limit >= page.total}
        onClick={() => onChange(page.offset + page.limit)}
      >
        下一页
      </Button>
    </nav>
  );
}
