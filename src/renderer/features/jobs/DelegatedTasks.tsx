import { useEffect, useState } from 'react';
import type { DelegatedTask } from '../../../shared/delegations';
import { Button } from '../../components/ui/button';
import { useNavigationStore } from '../../navigation/view';
import { errorText } from '../../workspace/store';

const labels = {
  running: '运行中',
  completed: '已完成',
  stopped: '已停止',
  interrupted: '已中断',
  failed: '失败',
};
export function DelegatedTasks({ parentId }: { parentId?: string }) {
  const api = window.dela?.delegations;
  const [tasks, setTasks] = useState<DelegatedTask[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!api) return;
    let active = true;
    const latest = new Map<string, DelegatedTask>();
    let loaded = false;
    function ordered(rows: DelegatedTask[]) {
      return rows
        .sort(
          (a, b) =>
            Number(b.status === 'running') - Number(a.status === 'running') ||
            b.started - a.started,
        )
        .slice(0, 100);
    }
    const unsubscribe = api.onUpdate((item) => {
      if (!active || (parentId && item.parentId !== parentId)) return;
      if (!loaded) latest.set(item.id, item);
      setTasks((rows) => ordered([item, ...rows.filter((row) => row.id !== item.id)]));
    });
    void api.list(parentId).then(
      (rows) => {
        if (!active) return;
        loaded = true;
        setTasks(ordered([...latest.values(), ...rows.filter((row) => !latest.has(row.id))]));
        latest.clear();
        setError('');
      },
      (cause) => {
        loaded = true;
        if (active) setError(errorText(cause));
      },
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [api, parentId]);
  if (!tasks.length && !error) return null;
  const running = tasks.filter((item) => item.status === 'running').length;
  return (
    <details
      className={
        parentId
          ? 'mx-3 mb-2 shrink-0 rounded-control bg-inset px-3 text-13'
          : 'rounded-card border border-line bg-inset px-4 text-13'
      }
    >
      <summary className="cursor-pointer py-2 font-medium">
        协作子任务{' '}
        <span className="ml-1 text-xs font-normal text-ink-3">
          {running ? running + ' 项运行中' : '最近 ' + tasks.length + ' 项'}
        </span>
      </summary>
      <div className="max-h-56 divide-y divide-line overflow-auto">
        {error && (
          <p role="alert" className="py-2 text-danger">
            {error}
          </p>
        )}
        {tasks.map((item) => (
          <div key={item.id} className="py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-32 flex-1 break-words">{item.title}</span>
              <span className="text-xs text-ink-3">
                {item.remote ? '远程 · ' : ''}
                {item.background ? '后台 · ' : ''}
                {labels[item.status]}
              </span>
              {!parentId && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    useNavigationStore.getState().openChat(item.parentId, item.projectId)
                  }
                >
                  原会话
                </Button>
              )}
              {item.status === 'running' && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void api?.stop(item.id).catch((cause) => setError(errorText(cause)))
                  }
                >
                  停止
                </Button>
              )}
            </div>
            <details className="mt-1 text-xs leading-relaxed text-ink-3">
              <summary className="cursor-pointer">
                {new Date(item.started).toLocaleString()} ·{' '}
                {item.result ? '查看结果' : (item.steps.at(-1) ?? '正在准备')}
                {item.tokens ? ' · ' + item.tokens.toLocaleString() + ' tokens' : ''}
              </summary>
              {item.steps.length > 0 && (
                <p className="break-all">最近操作　{item.steps.join(' → ')}</p>
              )}
              {item.result && (
                <p className="mt-1 whitespace-pre-wrap break-words text-ink-2">{item.result}</p>
              )}
            </details>
          </div>
        ))}
      </div>
    </details>
  );
}
