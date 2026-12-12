import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CalendarDays,
  Circle,
  Clock3,
  FileCheck2,
  Inbox,
  ListChecks,
  Pin,
  Plus,
  RefreshCw,
  Activity,
} from 'lucide-react';
import type { TodoItem, TodoState } from '../../../shared/todo';
import { rankTodos, todoStatusLabels } from '../../../shared/todo';
import type { LifeState } from '../../../shared/life';
import { addDays, shanghaiDate } from '../../../shared/life';
import type { ScheduleResult } from '../../../shared/timetable';
import { cn } from '../../lib/utils';
import { Button } from '../../components/ui/button';
import { useNavigationStore } from '../../navigation/view';
import { errorText } from '../../workspace/store';
import { useJobs } from '../jobs/store';
import { JobCard } from '../jobs/JobCard';

const time = (value: string) =>
  new Date(value).toLocaleTimeString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
  });
const due = (value: string) =>
  new Date(value).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const panel = 'min-w-0 rounded-2xl border border-line bg-surface p-5 max-md:p-4';
const filters = ['全部', '三天内', '已逾期'] as const;

export function TodayView() {
  const [todos, setTodos] = useState<TodoState | null>(null);
  const [life, setLife] = useState<LifeState | null>(null);
  const [schedule, setSchedule] = useState<ScheduleResult | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now);
  const day = shanghaiDate(new Date(now));
  const [selectedDay, selectDay] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof filters)[number]>('全部');
  const [expanded, setExpanded] = useState(false);
  const revision = useRef(0);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const { jobs, error: jobsError, refresh: refreshJobs } = useJobs();
  const nav = useNavigationStore.getState();
  const load = useCallback(async () => {
    const timestamp = Date.now();
    const current = shanghaiDate(new Date(timestamp));
    const request = ++revision.current;
    const results = await Promise.allSettled([
      window.dela!.todo.getState(),
      window.dela!.life.getState({ startDate: addDays(current, -30), endDate: current }),
      window.dela!.timetable.querySchedule({
        startAt: `${current}T00:00:00+08:00`,
        endAt: `${addDays(current, 7)}T00:00:00+08:00`,
      }),
    ]);
    if (request !== revision.current) return;
    setNow(timestamp);
    const next: Record<string, string> = {};
    const [todoResult, lifeResult, scheduleResult] = results;
    if (todoResult.status === 'fulfilled') setTodos(todoResult.value);
    else next['事项'] = errorText(todoResult.reason);
    if (lifeResult.status === 'fulfilled') setLife(lifeResult.value);
    else next['生活记录'] = errorText(lifeResult.reason);
    if (scheduleResult.status === 'fulfilled') setSchedule(scheduleResult.value);
    else next['日程'] = errorText(scheduleResult.reason);
    setErrors(next);
    setLoading(false);
  }, []);
  useEffect(() => {
    if (!window.dela) {
      setErrors({ 连接: '请在 Uni 桌面应用中打开今天。' });
      setLoading(false);
      return;
    }
    void load();
    const todoOff = window.dela.todo.onUpdate(() => void load());
    const lifeOff = window.dela.life.onUpdate(() => void load());
    const scheduleOff = window.dela.timetable.onUpdate(() => void load());
    const timer = setInterval(() => void load(), 60_000);
    const focus = () => void load();
    window.addEventListener('focus', focus);
    return () => {
      revision.current++;
      todoOff();
      lifeOff();
      scheduleOff();
      clearInterval(timer);
      window.removeEventListener('focus', focus);
    };
  }, [load]);
  const mutate = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setActionError('');
    try {
      await action();
      await load();
    } catch (reason) {
      setActionError(errorText(reason));
    } finally {
      setBusy(null);
    }
  };
  const occurrences = life?.occurrences ?? [];
  const occurrenceMap = new Map(occurrences.map((item) => [item.id, item]));
  const recurringItems: TodoItem[] = occurrences
    .filter((item) => !item.completed)
    .map((item) => ({
      ...todos?.items.find((todo) => todo.id === item.todoId),
      id: item.id,
      title: item.title,
      dueAt: item.dueAt,
      source: 'personal',
      status: 'pending',
      recurrence: null,
      notes: '',
      readAt: null,
      createdAt: `${item.date}T00:00:00+08:00`,
    }));
  const priorities = rankTodos(
    [
      ...(todos?.items ?? []).filter(
        (item) =>
          item.source === 'personal' || ['pending', 'resubmit', 'unknown'].includes(item.status),
      ),
      ...recurringItems,
    ],
    new Date(now),
  );
  const active = jobs.filter((job) =>
    ['running', 'queued', 'needs_input', 'interrupted'].includes(job.status),
  );
  const seenResults = new Set<string>();
  const recent = jobs
    .filter((job) => (job.files.length || job.resultRefs?.length) && !active.includes(job))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((job) => {
      const key = JSON.stringify([
        job.projectId,
        job.files.map((file) => file.path).sort(),
        job.resultRefs?.map((ref) =>
          ref.kind === 'practice-group' ? [ref.courseId, ref.groupId] : [ref.courseId],
        ),
      ]);
      if (seenResults.has(key)) return false;
      seenResults.add(key);
      return true;
    })
    .slice(0, 4);
  const warnings = [
    ...Object.entries(errors).map(([label, message]) => `${label}：${message}`),
    ...(schedule?.coverage.warnings ?? []),
    ...(todos?.error &&
    !schedule?.coverage.warnings.some((warning) => warning.includes(todos.error!))
      ? [`Canvas：${todos.error}`]
      : []),
    ...(jobsError ? [`任务中心：${jobsError}`] : []),
  ];
  const visible = priorities.filter(({ item }) => {
    if (filter === '全部') return true;
    if (!item.dueAt) return false;
    const remaining = Date.parse(item.dueAt) - now;
    return filter === '三天内' ? remaining >= 0 && remaining <= 3 * 86400000 : remaining < 0;
  });
  const week = Array.from({ length: 7 }, (_, offset) => {
    const date = addDays(day, offset);
    const start = Date.parse(`${date}T00:00:00+08:00`);
    return {
      date,
      items: (schedule?.items ?? []).filter((item) => {
        const begins = Date.parse(item.startAt);
        return begins < start + 86400000 && (begins >= start || Date.parse(item.endAt) > start);
      }),
    };
  });
  const focus = week.find((entry) => entry.date === selectedDay) ?? week[0]!;
  const refresh = () => {
    void load();
    void refreshJobs();
  };
  return (
    <div className="h-full overflow-auto bg-inset">
      <div className="@container mx-auto max-w-6xl space-y-5 px-8 py-7 max-md:px-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-4">
            <h1 className="text-[1.75rem] font-semibold tracking-tight">今天</h1>
            <time dateTime={day} title="北京时间" className="text-sm font-medium text-ink-2">
              {new Date(`${day}T12:00:00+08:00`).toLocaleDateString('zh-CN', {
                timeZone: 'Asia/Shanghai',
                month: 'long',
                day: 'numeric',
                weekday: 'long',
              })}
            </time>
          </div>
          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="sm" onClick={() => nav.navigate('jobs')}>
              <Activity className={active.length ? 'text-bui-accent-ink' : ''} />
              {active.length ? `${active.length} 项待处理` : '任务中心'}
            </Button>
            <Button
              variant="outline"
              aria-label="刷新今天"
              title="刷新"
              size="icon"
              onClick={refresh}
            >
              <RefreshCw className={loading ? 'animate-spin' : ''} />
            </Button>
          </div>
        </header>
        <form
          className="flex items-center gap-3 rounded-xl border border-line bg-surface py-2 pr-2 pl-4 focus-within:border-bui-accent focus-within:ring-2 focus-within:ring-bui-accent/10"
          onSubmit={(event) => {
            event.preventDefault();
            if (!title.trim() || busy) return;
            void mutate('capture', async () => {
              await window.dela!.todo.save({ title: title.trim(), area: 'inbox' });
              setTitle('');
            });
          }}
        >
          <Inbox aria-hidden className="size-4 shrink-0 text-bui-accent-ink" />
          <input
            aria-label="快速记录事项"
            className="min-w-0 flex-1 border-none bg-transparent text-sm placeholder:text-ink-3 focus-visible:outline-none"
            placeholder="记录一件事，回车存入收集箱"
            value={title}
            maxLength={200}
            onChange={(event) => setTitle(event.target.value)}
          />
          <Button
            type="submit"
            variant={title.trim() ? 'default' : 'secondary'}
            disabled={!!busy || !title.trim()}
          >
            <Plus />
            记入收集箱
          </Button>
        </form>
        {actionError && (
          <p role="alert" className="text-sm text-red">
            {actionError}
          </p>
        )}
        {!!warnings.length && (
          <div
            role="status"
            className="flex items-start justify-between gap-3 rounded-control border border-line bg-surface px-4 py-2 text-xs text-ink-2"
          >
            <details className="min-w-0 break-words leading-7">
              <summary className="cursor-pointer">
                部分信息暂未核对 · 查看原因（{warnings.length}）
              </summary>
              {warnings.map((warning, index) => (
                <p key={index}>{warning}</p>
              ))}
            </details>
            <Button variant="ghost" size="sm" onClick={refresh}>
              重新读取
            </Button>
          </div>
        )}
        {loading && (
          <p role="status" className="py-6 text-ink-3">
            正在读取事项与日程…
          </p>
        )}
        <div className="grid items-start gap-5 @3xl:grid-cols-[minmax(0,1.45fr)_minmax(18rem,1fr)]">
          <section className={panel} aria-label="优先事项">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold">
                优先事项{' '}
                <span className="ml-1.5 text-13 font-normal tabular-nums text-ink-3">
                  {priorities.length}
                </span>
              </h2>
              <Button variant="ghost" size="sm" onClick={() => nav.navigate('learning')}>
                全部作业
                <ArrowRight />
              </Button>
            </div>
            <div
              className="mt-3 flex items-center gap-1 border-b border-line pb-3"
              role="group"
              aria-label="筛选优先事项"
            >
              {filters.map((label) => (
                <button
                  type="button"
                  key={label}
                  aria-pressed={filter === label}
                  onClick={() => {
                    setFilter(label);
                    setExpanded(false);
                  }}
                  className="rounded-lg px-3 py-1 text-13 font-medium text-ink-2 transition hover:bg-hover aria-pressed:bg-bui-accent-tint aria-pressed:text-bui-accent-ink"
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="divide-y divide-line">
              {visible.slice(0, expanded ? undefined : 6).map(({ item, reason }) => {
                const occurrence = occurrenceMap.get(item.id);
                const overdue = item.dueAt && Date.parse(item.dueAt) < now;
                return (
                  <article key={item.id} className="group flex items-start gap-3 py-3">
                    {item.source === 'personal' ? (
                      <button
                        type="button"
                        className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-ink-3 hover:text-green"
                        aria-label={`完成 ${item.title}`}
                        disabled={!!busy}
                        onClick={() =>
                          void mutate(item.id, () =>
                            occurrence
                              ? window.dela!.life.saveOccurrence({
                                  todoId: occurrence.todoId,
                                  date: occurrence.date,
                                  completed: true,
                                })
                              : window.dela!.todo.save({
                                  id: item.id,
                                  title: item.title,
                                  completed: true,
                                }),
                          )
                        }
                      >
                        <Circle className="size-[1.125rem]" />
                      </button>
                    ) : (
                      <FileCheck2
                        className="mt-1 size-4 shrink-0 text-bui-accent-ink"
                        aria-hidden
                      />
                    )}
                    <button
                      className="min-w-0 flex-1 text-left"
                      onClick={() =>
                        occurrence ? nav.openLife(occurrence.date) : nav.openTodo(item.id)
                      }
                    >
                      <span className="block break-words text-sm font-medium group-hover:text-bui-accent-ink">
                        {item.title}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
                        {item.courseName ||
                          (occurrence
                            ? `重复事项 · ${occurrence.date}`
                            : item.area === 'inbox'
                              ? '收集箱'
                              : '')}
                        {item.source === 'canvas' && (
                          <span className="text-ink-2">
                            Canvas{' '}
                            {item.status === 'pending' ? '未提交' : todoStatusLabels[item.status]}
                          </span>
                        )}
                        {item.estimateMinutes ? (
                          <span>预计 {item.estimateMinutes} 分钟</span>
                        ) : null}
                      </span>
                    </button>
                    <div className="flex shrink-0 flex-col items-end gap-1 pt-0.5 text-xs">
                      <span
                        className={cn(
                          'font-medium',
                          overdue
                            ? 'text-[var(--cal-rose-text)]'
                            : reason === '三天内截止' || item.pinned
                              ? 'text-bui-accent-ink'
                              : 'text-ink-2',
                        )}
                      >
                        {overdue && reason !== '已逾期'
                          ? `${reason} · 已逾期`
                          : reason === '待安排' && item.dueAt
                            ? '截止时间'
                            : reason}
                      </span>
                      {item.dueAt && (
                        <time
                          className="tabular-nums text-ink-3"
                          dateTime={item.dueAt}
                          title={due(item.dueAt)}
                        >
                          {shanghaiDate(item.dueAt) === day
                            ? '今天 ' + time(item.dueAt)
                            : due(item.dueAt)}
                        </time>
                      )}
                    </div>
                    {item.source === 'personal' && !occurrence && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`${item.pinned ? '取消置顶' : '置顶'} ${item.title}`}
                        disabled={!!busy}
                        onClick={() =>
                          void mutate(item.id, () =>
                            window.dela!.todo.save({
                              id: item.id,
                              title: item.title,
                              pinned: !item.pinned,
                            }),
                          )
                        }
                      >
                        <Pin className={item.pinned ? 'text-bui-accent' : 'text-ink-3'} />
                      </Button>
                    )}
                  </article>
                );
              })}
            </div>
            {!loading && !visible.length && (
              <p className="py-8 text-center text-13 text-ink-3">
                {errors['事项']
                  ? '暂时无法读取事项'
                  : filter === '三天内'
                    ? '未来三天没有即将截止的事项'
                    : filter === '已逾期'
                      ? '没有逾期事项'
                      : '暂无待处理事项'}
              </p>
            )}
            <div className="mt-1 flex items-center justify-between border-t border-line pt-3">
              <Button variant="ghost" size="sm" onClick={() => nav.navigate('life')}>
                管理事项
                <ArrowRight />
              </Button>
              {visible.length > 6 && (
                <Button variant="link" size="sm" onClick={() => setExpanded(!expanded)}>
                  {expanded ? '收起列表' : `展开其余 ${visible.length - 6} 项`}
                </Button>
              )}
            </div>
          </section>
          <div className="grid min-w-0 gap-5">
            <section className={panel} aria-label="一周日程">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold">一周日程</h2>
                <Button variant="ghost" size="sm" onClick={() => nav.navigate('timetable')}>
                  <CalendarDays />
                  日历
                </Button>
              </div>
              <div className="mt-3 grid grid-cols-7 gap-1 border-b border-line pb-4">
                {week.map(({ date, items }, i) => (
                  <button
                    type="button"
                    key={date}
                    aria-label={`${date}，${items.length} 项日程`}
                    aria-pressed={focus.date === date}
                    onClick={() => selectDay(date)}
                    className="flex flex-col items-center gap-1 rounded-lg pt-2 pb-1.5 text-xs text-ink-2 transition-colors hover:bg-hover aria-pressed:bg-bui-accent aria-pressed:text-white dark:aria-pressed:text-black"
                  >
                    <span>{i === 0 ? '今' : '日一二三四五六'[new Date(date).getUTCDay()]}</span>
                    <span className="text-sm font-semibold tabular-nums">
                      {Number(date.slice(-2))}
                    </span>
                    <span className={cn('size-1 rounded-full', items.length > 0 && 'bg-current')} />
                  </button>
                ))}
              </div>
              <h3 className="mt-4 mb-3 text-xs font-medium text-ink-2">
                {focus.date === day ? '今天' : focus.date.slice(5).replace('-', ' 月 ') + ' 日'} ·{' '}
                {focus.items.length} 项
              </h3>
              <div className="space-y-4">
                {focus.items.map((item) => (
                  <div key={`${item.source}:${item.id}`} className="flex gap-3">
                    <div className="w-11 shrink-0 text-13 font-medium tabular-nums">
                      {shanghaiDate(item.startAt) === focus.date ? time(item.startAt) : '跨日'}
                      {item.source !== 'deadline' && (
                        <div className="text-xs font-normal text-ink-3">{time(item.endAt)}</div>
                      )}
                    </div>
                    <div
                      className={cn(
                        'min-w-0 flex-1 border-l-[3px] pl-3',
                        item.source === 'deadline'
                          ? 'border-orange'
                          : item.source === 'course'
                            ? 'border-bui-accent'
                            : 'border-green',
                      )}
                    >
                      {item.source === 'deadline' && item.todoId ? (
                        <button
                          className="break-words text-left text-13 font-medium hover:underline"
                          onClick={() =>
                            String(item.id).startsWith('occurrence:')
                              ? nav.openLife(focus.date)
                              : nav.openTodo(item.todoId!)
                          }
                        >
                          {item.title}
                        </button>
                      ) : (
                        <p className="break-words text-13 font-medium">{item.title}</p>
                      )}
                      <p className="mt-0.5 text-xs text-ink-3">
                        {item.source === 'deadline'
                          ? '截止时间'
                          : item.source === 'course'
                            ? '课程'
                            : '事件'}
                        {item.location && ` · ${item.location}`}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              {!loading && !focus.items.length && (
                <div className="flex items-center justify-center gap-2 py-4 text-13 text-ink-3">
                  <Clock3 className="size-4" />
                  {errors['日程'] ? '暂时无法读取日程' : '这一天暂无日程'}
                </div>
              )}
            </section>
            <section className={panel}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-semibold">
                  <ListChecks className="size-4 text-bui-accent-ink" />
                  处理队列 <span className="text-xs font-normal text-ink-3">{active.length}</span>
                </h2>
                <Button variant="ghost" size="sm" onClick={() => nav.navigate('jobs')}>
                  任务中心
                  <ArrowRight />
                </Button>
              </div>
              <div className="mt-3 grid gap-3">
                {active.slice(0, 3).map((job) => (
                  <JobCard key={job.id} job={job} compact />
                ))}
              </div>
              {!active.length && <p className="text-13 text-ink-3">暂无进行中或待补充的任务</p>}
              {active.length > 3 && (
                <p className="mt-2 text-xs text-ink-3">任务中心还有 {active.length - 3} 项。</p>
              )}
            </section>
          </div>
        </div>
        <section className={panel}>
          <h2 className="font-semibold">最近成果</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {recent.map((job) => (
              <JobCard key={job.id} job={job} compact />
            ))}
          </div>
          {!recent.length && (
            <p className="py-5 text-sm text-ink-3">
              任务保存的成果会显示在这里。已有文件仍在原课程和项目目录中。
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
