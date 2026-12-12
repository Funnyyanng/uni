import { useEffect, useState } from 'react';
import { errorText } from '../../../workspace/store';
import { SettingsGroup } from '../SettingsGroup';

export function DelegationSettings() {
  const api = window.dela?.delegations;
  const [limit, setLimit] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!api) return;
    let active = true;
    void api.limit().then(
      (value) => {
        if (active) setLimit(value);
      },
      (cause) => {
        if (active) setError(errorText(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [api]);
  if (!api) return null;
  async function change(n: number) {
    if (!api || busy) return;
    setBusy(true);
    setError('');
    try {
      setLimit(await api.setLimit(n));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsGroup
      title="子 Agent 协作"
      description="主会话可以分派相互独立的工作，子任务共用项目与模型，各自使用独立上下文并计入用量。"
    >
      <div className="flex items-center justify-between gap-4 py-3">
        <div>
          <label htmlFor="parallel-agents" className="text-13 font-medium">
            同时运行上限
          </label>
          <p className="mt-1 text-xs leading-relaxed text-ink-3">
            本机和远程项目共用。降低上限或关闭后，已运行的任务仍可在任务中心停止。
          </p>
        </div>
        <select
          id="parallel-agents"
          className="h-8 shrink-0 rounded-control border border-line bg-surface px-2 text-13"
          disabled={busy || limit === undefined}
          value={limit ?? ''}
          onChange={(e) => void change(Number(e.target.value))}
        >
          {limit === undefined && <option value="">读取中</option>}
          {Array.from({ length: 17 }, (_, n) => (
            <option value={n} key={n}>
              {n === 0 ? '关闭' : n + ' 个'}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <p role="alert" className="pb-3 text-xs text-danger">
          {error}
        </p>
      )}
    </SettingsGroup>
  );
}
