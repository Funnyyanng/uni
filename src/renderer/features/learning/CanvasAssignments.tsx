import { useEffect, useRef, useState } from 'react';
import { FileText, RefreshCw } from 'lucide-react';
import type { LearningState } from '../../../shared/learning';
import type { TodoItem, TodoState } from '../../../shared/todo';
import { todoStatusLabels } from '../../../shared/todo';
import { Button } from '../../components/ui/button';
import { useNavigationStore } from '../../navigation/view';
import { errorText } from '../../workspace/store';
import { TodoDetail } from '../todo/TodoDetail';
import { TodoSheet } from '../todo/TodoSheet';
import { startLearning } from './start-learning';

function dateLabel(value: string | null | undefined) {
  return value
    ? new Date(value).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '未公布';
}

export function CanvasAssignments({
  state,
  reload,
  request,
}: {
  state: LearningState | null;
  reload: number;
  request?: { id: string };
}) {
  const [todos, setTodos] = useState<TodoState | null>(null);
  const [now, setNow] = useState(Date.now);
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [courseId, setCourseId] = useState('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [running, setRunning] = useState<string[]>([]);
  const runningRef = useRef(new Set<string>());

  useEffect(() => {
    const api = window.dela?.todo;
    if (!api) {
      setRefreshing(false);
      setError('暂时无法读取 Canvas 作业，请重新打开 Uni 后重试。');
      return;
    }
    let active = true;
    setRefreshing(true);
    setError(null);
    const accept = (next: TodoState) => {
      if (!active) return;
      setTodos(next);
      setNow(Date.now());
      setSelected((ids) =>
        ids.filter((id) =>
          next.items.some(
            (item) => item.id === id && ['pending', 'resubmit'].includes(item.status),
          ),
        ),
      );
    };
    const unsubscribe = api.onUpdate(accept);
    const timer = setInterval(() => setNow(Date.now()), 60000);
    void (async () => {
      try {
        accept(await api.getState());
        accept(await api.refresh());
      } catch (reason) {
        if (active) setError(errorText(reason));
      } finally {
        if (active) setRefreshing(false);
      }
    })();
    return () => {
      active = false;
      clearInterval(timer);
      unsubscribe();
    };
  }, [reload, revision]);

  const canvasItems = (todos?.items ?? []).filter((item) => item.source === 'canvas');
  const courseNames = new Map<number, string>();
  for (const course of todos?.canvasCourses ?? []) courseNames.set(course.id, course.name);
  for (const item of canvasItems)
    if (item.courseId) courseNames.set(item.courseId, item.courseName ?? `课程 ${item.courseId}`);
  const visible = canvasItems.filter(
    (item) => courseId === 'all' || String(item.courseId) === courseId,
  );
  const pending = visible.filter((item) => item.status === 'pending' || item.status === 'resubmit');
  const uncertain = visible.filter(
    (item) => item.status === 'unknown' || item.status === 'offline',
  );
  const courseFor = (item: TodoItem) =>
    state?.courses.find((course) => course.id === item.courseId);
  const taskFor = (item: TodoItem) =>
    state?.tasks.find(
      (task) =>
        task.courseId === item.courseId &&
        task.assignmentSourceId === `assignment:${item.assignmentId}`,
    );
  const courseFresh = (item: TodoItem) => {
    const coverage = todos?.canvasCourses?.find((course) => course.id === item.courseId);
    return Boolean(
      todos?.connected &&
      !refreshing &&
      !error &&
      (todos.canvasCourses
        ? coverage?.syncedAt && !coverage.error
        : todos.syncedAt && !todos.error),
    );
  };
  const eligible = pending.filter(
    (item) => courseFor(item) && courseFresh(item) && !running.includes(item.id),
  );
  const selectedItems = eligible.filter((item) => selected.includes(item.id));

  const start = (items: TodoItem[], action: 'assignment' | 'review') => {
    setActionError(null);
    for (const item of items) {
      const course = courseFor(item);
      if (!course || !courseFresh(item) || runningRef.current.has(item.id)) continue;
      runningRef.current.add(item.id);
      setRunning([...runningRef.current]);
      const source = course.sources.find(
        (source) => source.sourceId === `assignment:${item.assignmentId}`,
      );
      const task = taskFor(item);
      void startLearning(course, action, task, {
        sources: source ? [source] : [],
        assignment: item,
      })
        .catch((reason) => setActionError(errorText(reason)))
        .finally(() => {
          runningRef.current.delete(item.id);
          setRunning([...runningRef.current]);
        });
    }
    setSelected((ids) => ids.filter((id) => !items.some((item) => item.id === id)));
  };

  const openLink = (url: string) => {
    void window.dela?.canvas.openLink(url).catch((reason) => setActionError(errorText(reason)));
  };
  const openCanvas = (item: TodoItem) => {
    if (item.url) openLink(item.url);
  };
  const focused = request ? canvasItems.find((item) => item.id === request.id) : undefined;
  const focusedCourse = focused && courseFor(focused);
  const focusedTask = focused && taskFor(focused);
  const canRunFocused = Boolean(
    focused &&
    focusedCourse &&
    courseFresh(focused) &&
    !running.includes(focused.id) &&
    ['pending', 'resubmit'].includes(focused.status),
  );
  const close = () => useNavigationStore.getState().closeAssignment();

  return (
    <section aria-label="选择作业" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">
            Canvas 未提交作业{' '}
            <span className="ml-1 text-13 font-normal tabular-nums text-ink-3">
              {todos ? pending.length : ''}
            </span>
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-3">
            含逾期与需重新提交的作业。完成后请自行提交至 Canvas。
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={refreshing}
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCw className={refreshing ? 'size-3.5 animate-spin' : 'size-3.5'} />
          {refreshing ? '正在核对 Canvas…' : '刷新提交状态'}
        </Button>
      </div>
      {(error || todos?.error) && (
        <p
          role="alert"
          className="whitespace-pre-line rounded-control bg-orange-tint p-3 text-xs text-orange"
        >
          {error || todos?.error}
          {'\n'}未能核对的课程保留上次记录，不能据此认定已查全或已完成。
        </p>
      )}
      {actionError && (
        <p role="alert" className="text-xs text-red">
          {actionError}
        </p>
      )}
      {todos && !todos.connected && (
        <p className="text-13 text-orange">请先在设置中连接 Canvas，才能核对未提交作业。</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <select
          aria-label="筛选作业课程"
          value={courseId}
          onChange={(event) => {
            setCourseId(event.target.value);
            setSelected([]);
          }}
          className="h-8 max-w-full sm:max-w-80 rounded-control bg-field px-3 text-13 text-ink shadow-hairline"
        >
          <option value="all">所有课程（{courseNames.size} 门）</option>
          {[...courseNames].map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <p className="text-xs text-ink-3">
          {refreshing ? '正在读取最新提交状态' : `上次完整核对：${dateLabel(todos?.syncedAt)}`}
        </p>
      </div>
      {pending.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-inset p-3">
            <label className="flex items-center gap-2 text-13">
              <input
                type="checkbox"
                aria-label="全选可处理的未提交作业"
                checked={eligible.length > 0 && selectedItems.length === eligible.length}
                disabled={!eligible.length}
                onChange={(event) =>
                  setSelected(event.target.checked ? eligible.map((item) => item.id) : [])
                }
              />
              全选可处理作业 · 已选 {selectedItems.length} / {pending.length} 项
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={!selectedItems.length}
              onClick={() => start(selectedItems, 'assignment')}
            >
              完成所选作业
            </Button>
          </div>
          <ul className="divide-y divide-line">
            {pending.map((item) => {
              const course = courseFor(item);
              const task = taskFor(item);
              const fresh = courseFresh(item);
              const busy = running.includes(item.id);
              const remaining = item.dueAt ? Date.parse(item.dueAt) - now : Infinity;
              return (
                <li key={item.id} className="flex flex-wrap items-start gap-3 py-4">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 accent-bui-accent"
                    aria-label={`选择作业：${item.courseName} · ${item.title}`}
                    checked={selected.includes(item.id)}
                    disabled={!course || !fresh || busy}
                    onChange={(event) =>
                      setSelected((ids) =>
                        event.target.checked
                          ? [...ids, item.id]
                          : ids.filter((id) => id !== item.id),
                      )
                    }
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <h3 className="break-words text-sm font-medium">
                      <button
                        className="cursor-pointer text-left hover:underline"
                        onClick={() => useNavigationStore.getState().openTodo(item.id)}
                      >
                        {item.title}
                      </button>
                    </h3>
                    <p className="text-xs text-ink-3">
                      {item.courseName} {item.courseTerm ? `· ${item.courseTerm}` : ''}
                    </p>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-2">
                      <span>
                        {fresh ? 'Canvas ' : '上次记录（待核对）'}
                        {item.status === 'resubmit' ? '需重新提交' : '未提交'}
                      </span>
                      {item.dueAt ? (
                        <time
                          dateTime={item.dueAt}
                          className={
                            remaining < 0
                              ? 'font-medium text-[var(--cal-rose-text)]'
                              : remaining <= 3 * 86400000
                                ? 'font-medium text-bui-accent-ink'
                                : undefined
                          }
                        >
                          {remaining < 0
                            ? '已逾期 · '
                            : remaining <= 3 * 86400000
                              ? '三天内截止 · '
                              : '截止 '}
                          {dateLabel(item.dueAt)}
                        </time>
                      ) : (
                        <span>截止时间未公布</span>
                      )}
                    </div>
                    {item.assignmentRequirements?.lockedForUser && (
                      <p className="text-xs text-orange">
                        Canvas 当前未开放或已关闭；完成内容后需核对提交安排。
                      </p>
                    )}
                    {task && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
                        <span>
                          {task.deliverables.length
                            ? `本地成果 ${task.deliverables.length} 份`
                            : '本地尚无登记成果'}{' '}
                          · {task.status === 'checked' ? '已复核' : '待复核'}
                        </span>
                        {course &&
                          task.deliverables.map((file) => (
                            <button
                              type="button"
                              key={file.id}
                              title={file.path}
                              className="flex min-w-0 max-w-full items-center gap-1 text-bui-accent-ink hover:underline"
                              onClick={() => {
                                const navigation = useNavigationStore.getState();
                                if (navigation.openProject(course.projectId))
                                  navigation.openDocument(file.path, { keep: true });
                              }}
                            >
                              <FileText aria-hidden size={13} className="shrink-0" />
                              <span className="truncate">{file.path.split(/[\\/]/).at(-1)}</span>
                            </button>
                          ))}
                      </div>
                    )}
                    {!course && (
                      <p className="text-xs text-orange">
                        尚未关联本地课程文件夹，请先在课程资料中添加到项目。
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {item.url && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`查看 Canvas 原题：${item.title}`}
                        onClick={() => openCanvas(item)}
                      >
                        查看原题
                      </Button>
                    )}
                    {!course ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => useNavigationStore.getState().openProject('')}
                      >
                        关联课程资料
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!fresh || busy}
                          aria-label={`${task?.deliverables.length ? '更新答案' : '完成作业'}：${item.title}`}
                          onClick={() => start([item], 'assignment')}
                        >
                          {busy
                            ? '正在加入队列…'
                            : task?.deliverables.length
                              ? '更新答案'
                              : '完成作业'}
                        </Button>
                        {task && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!fresh || busy}
                            aria-label={`检查答案：${item.title}`}
                            onClick={() => start([item], 'review')}
                          >
                            检查答案
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {!pending.length && !refreshing && todos?.connected && (
        <p className="py-6 text-center text-13 text-ink-3">
          {error || todos.error
            ? '暂时无法确认完整的未提交作业清单。'
            : '当前筛选范围内没有 Canvas 明确标记为未提交的作业。'}
        </p>
      )}
      {uncertain.length > 0 && (
        <details className="rounded-control bg-inset p-3 text-xs text-ink-3">
          <summary className="cursor-pointer">
            另有 {uncertain.length} 项线下作业或提交状态待确认
          </summary>
          <ul className="mt-3 space-y-2">
            {uncertain.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3">
                <span>
                  {item.courseName} · {item.title} · {todoStatusLabels[item.status]} · 截止{' '}
                  {dateLabel(item.dueAt)}
                </span>
                {item.url && (
                  <Button size="sm" variant="ghost" onClick={() => openCanvas(item)}>
                    查看 Canvas
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {request &&
        (focused ? (
          <TodoDetail
            key={focused.id}
            item={focused}
            now={now}
            onClose={close}
            onOpenLink={openLink}
            statusNote={
              !courseFresh(focused)
                ? '正在使用上次的 Canvas 记录，核对后才能启动作业处理。'
                : undefined
            }
            extra={
              <div className="mt-4 space-y-2 text-13">
                <p className="font-medium">本地作业</p>
                <p className="text-xs text-ink-3">
                  {focusedTask?.status === 'checked'
                    ? '已有复核记录'
                    : focusedTask
                      ? '已有作业进度'
                      : '暂无本地作业成果'}
                </p>
                {!focusedCourse && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => useNavigationStore.getState().openProject('')}
                  >
                    关联课程资料
                  </Button>
                )}
                {focusedCourse &&
                  focusedTask?.deliverables.map((output) => (
                    <Button
                      size="sm"
                      variant="outline"
                      key={output.id}
                      title={output.path}
                      onClick={() => {
                        const nav = useNavigationStore.getState();
                        if (nav.openProject(focusedCourse.projectId))
                          nav.openDocument(output.path, { keep: true });
                      }}
                    >
                      {output.path.split(/[\\/]/).at(-1) || output.description}
                    </Button>
                  ))}
                {actionError && (
                  <p role="alert" className="text-xs text-red">
                    {actionError}
                  </p>
                )}
              </div>
            }
            actions={
              focused &&
              ['pending', 'resubmit'].includes(focused.status) && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canRunFocused}
                    onClick={() => start([focused], 'assignment')}
                  >
                    完成作业
                  </Button>
                  {focusedTask && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!canRunFocused}
                      onClick={() => start([focused], 'review')}
                    >
                      检查答案
                    </Button>
                  )}
                </>
              )
            }
          />
        ) : (
          <TodoSheet label="待办详情" title="Canvas 作业" onClose={close}>
            <p role="status" className="mt-3 text-13 text-ink-3">
              {refreshing ? '正在查找作业…' : '当前 Canvas 清单中找不到这项作业。'}
            </p>
            {!refreshing && (
              <Button
                className="mt-3 self-end"
                size="sm"
                variant="outline"
                onClick={() => setRevision((value) => value + 1)}
              >
                重新核对
              </Button>
            )}
          </TodoSheet>
        ))}
    </section>
  );
}
