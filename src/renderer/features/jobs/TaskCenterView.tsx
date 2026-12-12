import { DelegatedTasks } from './DelegatedTasks';
import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ExecutionJob } from '../../../shared/jobs';
import { Button } from '../../components/ui/button';
import { useInitializeJobs, useJobs } from './store';
import { matchingJobs } from './search';
import { JobCard } from './JobCard';
import { errorText } from '../../workspace/store';
const groups = [
  ['all', '全部'],
  ['active', '运行与等待'],
  ['attention', '需要处理'],
  ['ended', '已结束'],
] as const;
const groupOf = (job: ExecutionJob) =>
  job.awaitingResume || ['needs_input', 'interrupted', 'failed'].includes(job.status)
    ? 'attention'
    : ['queued', 'running'].includes(job.status)
      ? 'active'
      : 'ended';
export function TaskCenterView({ requestId }: { requestId?: string | null }) {
  useInitializeJobs();
  const { jobs, loading, error, refresh } = useJobs();
  const [filter, setFilter] = useState<(typeof groups)[number][0]>('all');
  const [actionError, setActionError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (!requestId) return;
    setFilter('all');
    setQuery('');
  }, [requestId]);
  const found = jobs.some((job) => job.id === requestId);
  useEffect(() => {
    if (requestId && found) {
      const frame = requestAnimationFrame(() =>
        document.getElementById(`job-${requestId}`)?.scrollIntoView({ block: 'center' }),
      );
      return () => cancelAnimationFrame(frame);
    }
  }, [requestId, found]);
  const term = query.trim().toLocaleLowerCase();
  const matching = matchingJobs(jobs, term);
  const filtered = matching.filter((job) => filter === 'all' || groupOf(job) === filter);
  const queued = jobs.filter((job) => job.status === 'queued').sort((a, b) => a.order - b.order);
  const move = async (id: string, direction: number) => {
    const ids = queued.map((job) => job.id);
    const i = ids.indexOf(id),
      j = i + direction;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    try {
      await window.dela!.jobs.reorder(ids);
      setActionError(null);
    } catch (reason) {
      setActionError(errorText(reason));
    }
  };
  return (
    <div className="h-full overflow-auto bg-surface">
      <div className="mx-auto max-w-5xl space-y-5 px-8 py-7 max-md:px-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[1.625rem] font-semibold tracking-tight">任务中心</h1>
          <div className="flex min-w-0 items-center gap-2">
            <input
              className="h-9 min-w-0 rounded-control border border-line bg-inset px-3 text-13"
              aria-label="搜索任务与成果"
              placeholder="搜索任务、课程或成果…"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Button
              variant="outline"
              size="icon"
              aria-label="刷新任务"
              onClick={() => void refresh()}
            >
              <RefreshCw className={loading ? 'animate-spin' : ''} />
            </Button>
          </div>
        </header>
        <DelegatedTasks />

        <div className="flex flex-wrap gap-1 border-b border-line pb-3">
          {groups.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              className="rounded-lg px-3 py-1.5 text-13 font-medium text-ink-2 transition-colors hover:bg-hover aria-pressed:bg-bui-accent-tint aria-pressed:text-bui-accent-ink"
              onClick={() => setFilter(value)}
            >
              {label}{' '}
              <span className="ml-1 text-xs tabular-nums">
                {value === 'all'
                  ? matching.length
                  : matching.filter((job) => groupOf(job) === value).length}
              </span>
            </button>
          ))}
        </div>
        {(error || actionError) && (
          <p role="alert" className="rounded-control bg-red-tint p-3 text-red">
            {error || actionError}
          </p>
        )}
        {loading && <p className="py-8 text-center text-ink-3">正在读取任务记录…</p>}
        {!loading && !filtered.length && (
          <p className="rounded-card border border-line p-8 text-center text-ink-3">
            {jobs.length
              ? '当前筛选下没有任务'
              : '暂无任务。在学习或项目页面选中对象，点击操作后会出现在这里。'}
          </p>
        )}
        {[...filtered]
          .sort((a, b) => {
            const activeA = ['queued', 'running', 'needs_input', 'interrupted'].includes(a.status),
              activeB = ['queued', 'running', 'needs_input', 'interrupted'].includes(b.status);
            return (
              Number(activeB) - Number(activeA) ||
              (activeA ? a.order - b.order : b.updatedAt - a.updatedAt)
            );
          })
          .map((job) => (
            <div
              key={job.id}
              className={job.id === requestId ? 'rounded-card ring-2 ring-bui-accent' : ''}
            >
              <JobCard job={job} />
              {job.status === 'queued' && queued.length > 1 && !term && filter === 'all' && (
                <div className="mt-1 flex justify-end gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={queued[0]?.id === job.id}
                    onClick={() => void move(job.id, -1)}
                  >
                    提前
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={queued.at(-1)?.id === job.id}
                    onClick={() => void move(job.id, 1)}
                  >
                    延后
                  </Button>
                </div>
              )}
            </div>
          ))}
      </div>
    </div>
  );
}
