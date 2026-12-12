import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Cloud,
  CloudDownload,
  CloudUpload,
  Folder,
  LoaderCircle,
  RefreshCw,
} from 'lucide-react';
import type { PanState } from '../../shared/pan';
import { Button } from '../components/ui/button';
import { Switch } from '../components/ui/beautifului/atoms/Switch';
import { errorText } from '../workspace/store';
import { useNavigationStore } from '../navigation/view';

const timestamp = (value: string) =>
  new Date(value).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Shanghai',
  });
const panel = 'rounded-2xl border border-line bg-surface p-5';
export function CloudDriveView() {
  const [state, setState] = useState<PanState>();
  const [opening, setOpening] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const revision = useRef(0);
  const api = window.dela?.pan;
  const reload = useCallback(async () => {
    const request = ++revision.current;
    setError('');
    try {
      if (!api) throw new Error('请使用最新版 Uni 桌面应用打开云盘同步。');
      const snapshot = await api.getState();
      if (revision.current === request) setState(snapshot);
    } catch (cause) {
      if (revision.current === request) setError(errorText(cause));
    }
  }, [api]);
  useEffect(() => {
    const off = api?.onUpdate((next) => {
      revision.current++;
      setState(next);
    });
    void reload();
    return () => {
      revision.current++;
      off?.();
    };
  }, [api, reload]);
  const open = async () => {
    if (opening) return;
    setOpening(true);
    setError('');
    try {
      if (!window.dela?.learning) throw new Error('请在 Uni 桌面版打开交大云盘');
      await window.dela.learning.openCloudDrive();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setOpening(false);
    }
  };
  const perform = async (action: () => Promise<unknown>) => {
    if (pending || state?.busy) return;
    setPending(true);
    setError('');
    try {
      await action();
      await reload();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending(false);
    }
  };
  const busy = pending || state?.busy;
  const result = state?.result;
  const automaticCount = state?.projects.filter((project) => project.autoPull).length ?? 0;
  const retryProject =
    result?.projectId && state?.projects.find((project) => project.id === result.projectId);
  const retry =
    api &&
    result?.direction &&
    (!result.automatic || retryProject) &&
    (result.cancelled || result.issues.length > 0) &&
    (retryProject || (!result.projectId && result.direction === 'pull'))
      ? () =>
          perform(() =>
            result.direction === 'initialize'
              ? api.initializeAutoPull(result.projectId!)
              : result.direction === 'upload'
                ? api.upload(result.projectId!)
                : api.pull(result.projectId),
          )
      : undefined;
  return (
    <div className="h-full overflow-auto bg-inset">
      <section className="mx-auto max-w-5xl space-y-5 px-8 py-7 max-md:px-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-[1.625rem] font-semibold tracking-tight">
            <Cloud className="text-bui-accent-ink" size={24} />
            交大云盘
          </h1>
          <div className="flex gap-2">
            <Button disabled={opening} onClick={() => void open()} variant="outline">
              <ArrowUpRight />
              {opening ? '正在打开…' : '打开交大云盘'}
            </Button>
            <Button
              size="icon"
              variant="outline"
              aria-label="刷新项目"
              title="刷新项目"
              onClick={() => void reload()}
              disabled={busy}
            >
              <RefreshCw />
            </Button>
          </div>
        </header>
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-xl bg-red-tint p-3 text-13 text-red"
          >
            <span>{error}</span>
            <Button size="sm" variant="outline" onClick={() => void reload()}>
              重新读取
            </Button>
          </div>
        )}
        {state?.busy && api ? (
          <div className="flex items-center gap-3 rounded-xl bg-bui-accent-tint p-4 text-13 text-bui-accent-ink">
            <LoaderCircle aria-hidden size={16} className="shrink-0 animate-spin" />
            <p role="status" className="min-w-0 flex-1 break-all">
              {state.message || '正在同步'}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void api.cancel().catch((cause) => setError(errorText(cause)))}
            >
              停止同步
            </Button>
          </div>
        ) : (
          result && (
            <div className={panel}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <h2
                  role="status"
                  className={
                    result.issues.length
                      ? 'font-medium text-[var(--cal-peach-text)]'
                      : 'font-medium'
                  }
                >
                  {result.direction === 'initialize'
                    ? '设置自动拉取'
                    : result.periodic
                      ? '定时拉取'
                      : result.automatic
                        ? '启动自动拉取'
                        : '上次同步'}{' '}
                  ·{' '}
                  {result.cancelled
                    ? '已停止'
                    : result.issues.length
                      ? result.uploaded || result.downloaded
                        ? '部分完成'
                        : '未完成'
                      : '已完成'}
                </h2>
                <time className="text-xs text-ink-3" dateTime={result.finishedAt}>
                  {timestamp(result.finishedAt)}
                </time>
              </div>
              <p className="mt-1 text-13 text-ink-2">
                上传 {result.uploaded} 份 · 拉取 {result.downloaded} 份 · 跳过 {result.skipped} 项
                {result.imported > 0 && ` · 新增 ${result.imported} 个项目`}
              </p>
              {result.direction === 'initialize' && result.registration && (
                <p className="mt-2 text-13 leading-relaxed text-ink-2">
                  {result.registration === 'created'
                    ? '已创建空云端项目，登记文件上传、下载和哈希校验均已通过。'
                    : '已连接已有项目并核对登记文件。'}
                  未上传本机项目文件。
                  {!result.cancelled && !result.issues.length ? '已开启启动时自动拉取。' : ''}
                </p>
              )}
              {retry && (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  disabled={busy}
                  onClick={() => void retry()}
                >
                  <RefreshCw />
                  重试
                  {result.direction === 'initialize'
                    ? '设置自动拉取'
                    : result.direction === 'upload'
                      ? '上传'
                      : '拉取'}
                  {retryProject ? ' · ' + retryProject.name : '全部项目'}
                </Button>
              )}
              {result.issues.length > 0 && (
                <div role="alert" className="mt-3 space-y-2 break-words text-13 text-ink-2">
                  <p>{result.issues[0]}</p>
                  {result.issues.length > 1 && (
                    <details>
                      <summary className="cursor-pointer text-bui-accent-ink">
                        另有 {result.issues.length - 1} 项需要处理
                      </summary>
                      <ul className="max-h-44 space-y-2 overflow-auto pt-2">
                        {result.issues.slice(1).map((issue, i) => (
                          <li key={i}>{issue}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              )}
            </div>
          )
        )}
        <div className={panel}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-semibold">项目同步</h2>
              <p className="mt-1 text-13 leading-relaxed text-ink-2">
                云盘位置 <span className="font-mono">Dela/projects</span>，与原版 Dela
                共用。同步使用 Uni 校园登录，云盘网页单独登录。
              </p>
            </div>
            {api && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void perform(() => api.pull())}
              >
                <CloudDownload />
                拉取全部云端项目
              </Button>
            )}
          </div>
          <div className="my-4 space-y-3 rounded-xl bg-inset px-4 py-3 text-13 leading-relaxed text-ink-2">
            <p>
              「仅开启自动拉取」会连接同名项目并拉取云端文件。若云端没有这个项目，Uni
              会创建空目录和登记文件，不上传本机项目文件。核验成功后，每次启动都会自动拉取。
            </p>
            <p>上传本机文件需另行确认。两端都有修改时保留原件，同步不会删除文件。</p>
            {state && api && (
              <div className="flex items-center justify-between gap-4 border-t border-line pt-3">
                <div>
                  <p className="font-medium text-ink">每 30 分钟自动拉取</p>
                  <p className="text-xs text-ink-3">
                    {automaticCount
                      ? `Uni 运行期间生效 · 已选 ${automaticCount} 个项目 · 忙时跳过`
                      : state.periodicPull
                        ? '暂无已选项目，定时拉取已暂停'
                        : '请先为下方项目开启自动拉取'}
                  </p>
                </div>
                <Switch
                  label="每 30 分钟自动拉取"
                  checked={state.periodicPull}
                  disabled={!!busy || (!state.periodicPull && !automaticCount)}
                  onChange={(enabled) => void perform(() => api.setPeriodicPull(enabled))}
                />
              </div>
            )}
          </div>
          {!state && !error && (
            <p role="status" className="py-4 text-center text-sm text-ink-3">
              正在读取本地项目…
            </p>
          )}
          {state &&
            api &&
            (state.projects.length ? (
              <ul className="divide-y divide-line">
                {state.projects.map((project) => (
                  <li
                    key={project.id}
                    className="flex flex-wrap items-center justify-between gap-4 py-4"
                  >
                    <div className="min-w-0 flex-1 basis-48 space-y-1">
                      <button
                        className="flex max-w-full items-center gap-2 text-sm font-medium hover:underline"
                        onClick={() => useNavigationStore.getState().openProject(project.id)}
                      >
                        <Folder aria-hidden size={16} className="shrink-0 text-ink-3" />
                        <span className="truncate">{project.name}</span>
                      </button>
                      <p title={project.path} className="truncate text-xs text-ink-3">
                        {project.path}
                      </p>
                      <p className="text-xs text-ink-2">
                        {project.lastSyncedAt
                          ? `上次同步成功 · ${timestamp(project.lastSyncedAt)}`
                          : '尚未同步'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!project.lastSyncedAt ? (
                        <Button
                          size="sm"
                          disabled={busy}
                          aria-label={`仅开启自动拉取 ${project.name}`}
                          onClick={() => void perform(() => api.initializeAutoPull(project.id))}
                        >
                          仅开启自动拉取
                        </Button>
                      ) : (
                        <div className="mr-2 flex items-center gap-2 text-13 text-ink-2">
                          自动拉取
                          <Switch
                            checked={project.autoPull}
                            label={`自动拉取 ${project.name}`}
                            disabled={busy}
                            onChange={(enabled) =>
                              void perform(() => api.setAutoPull(project.id, enabled))
                            }
                          />
                        </div>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        aria-label={`拉取 ${project.name}`}
                        onClick={() => void perform(() => api.pull(project.id))}
                      >
                        <CloudDownload />
                        拉取
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        aria-label={`上传 ${project.name}`}
                        onClick={() => void perform(() => api.upload(project.id))}
                      >
                        <CloudUpload />
                        上传
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="space-y-3 py-8 text-center text-sm text-ink-3">
                <p>还没有本地项目。可以从云盘拉取，或在项目页关联本地文件夹。</p>
                <Button
                  variant="outline"
                  onClick={() => useNavigationStore.getState().navigate('projects')}
                >
                  打开项目总览
                </Button>
              </div>
            ))}
          <details className="border-t border-line pt-3 text-xs leading-relaxed text-ink-3">
            <summary className="cursor-pointer font-medium">哪些文件会同步？</summary>
            <p className="mt-2">
              同步所选本地项目的文件，跳过隐藏文件、私钥、常见依赖和构建目录、符号链接。聊天记录、应用设置和远程项目不参与。请先检查文件正文中是否有私人信息。
            </p>
            <p className="mt-1">
              拉取全部会导入未登记的云端项目。同名文件首次同步时内容不同，会提示冲突。请在本机改名保留自己的版本，再拉取云端文件进行比对。
            </p>
          </details>
        </div>
      </section>
    </div>
  );
}
