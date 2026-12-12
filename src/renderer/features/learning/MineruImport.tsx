import { useState } from 'react';
import type { LearningCourse, LearningSource } from '../../../shared/learning';
import type { MineruState } from '../../../shared/mineru';
import { Button } from '../../components/ui/button';
import { errorText } from '../../workspace/store';
import { useNavigationStore } from '../../navigation/view';
import { useJobs } from '../jobs/store';

const keyOf = (source: LearningSource) =>
  JSON.stringify([source.sourceId, source.revision, source.localPath]);
export function MineruImport({ course }: { course: LearningCourse }) {
  const api = window.dela?.mineru;
  const [state, setState] = useState<MineruState>();
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [notice, setNotice] = useState('');
  const files = course.sources.filter(
    (source) => !source.warning && source.revision && /\.pdf$/i.test(source.localPath ?? ''),
  );
  const source = files.find((item) => keyOf(item) === selected);
  const busy = useJobs((store) =>
    store.jobs.some(
      (job) =>
        job.courseId === course.id &&
        job.action === 'mineru' &&
        ['running', 'queued'].includes(job.status),
    ),
  );
  if (!api) return null;
  async function check() {
    setError('');
    try {
      setState(await api!.getState());
    } catch (cause) {
      setError(errorText(cause));
    }
  }
  async function start() {
    if (!source || starting || busy || !state?.enabled || !window.dela) return;
    setStarting(true);
    setError('');
    setNotice('');
    try {
      const current = await window.dela.mineru.getState();
      setState(current);
      if (
        !current.enabled ||
        !current.configured ||
        (current.mode ?? 'pro') !== (state.mode ?? 'pro')
      ) {
        setSelected('');
        setNotice('MinerU 配置已变化，请核对解析方式并重新选择文件。');
        return;
      }
      const job = await window.dela.jobs.enqueue({
        domain: 'learning',
        action: 'mineru',
        projectId: course.projectId,
        courseId: course.id,
        title: '识别 PDF · ' + source.title,
        sourceIds: [source.sourceId],
        mineruRevision: source.revision,
      });
      setNotice(
        job.awaitingResume || job.status === 'interrupted'
          ? '该文件有中断任务，请在任务中心恢复。'
          : '任务已加入队列。完成后重新检索即可查看识别出的正文。',
      );
      setSelected('');
      await useJobs.getState().refresh();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setStarting(false);
    }
  }
  return (
    <details
      className="text-13"
      onToggle={(event) => {
        if (event.currentTarget.open) void check();
      }}
    >
      <summary className="cursor-pointer font-medium">扫描件查不到文字？用 MinerU 补充正文</summary>
      <p className="mt-2 text-xs leading-relaxed text-ink-3">
        仅对你有权共享的资料使用。点击「上传并解析」后，所选 PDF 的全部页面将发送至第三方
        MinerU。已有缓存时直接复用，识别结果按原页码保存在本地。
      </p>
      {state?.enabled && (
        <p className="mt-1 text-xs leading-relaxed text-ink-2">
          {state.mode === 'lite'
            ? '轻量版逐页解析，每份最多 10 MB、20 页。公式、表格和插图可能不完整，请核对原文。'
            : '精准版每份最多 200 MB、200 页。公式和数字请对照原文。'}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!files.length ? (
          <span>本课程暂无可解析的本地 PDF</span>
        ) : state?.configured && state.enabled ? (
          <>
            <select
              aria-label="要上传给 MinerU 的 PDF"
              className="h-9 min-w-0 flex-[1_1_12rem] rounded-control border border-line bg-surface px-2"
              value={source ? selected : ''}
              disabled={busy || starting}
              onChange={(e) => {
                setSelected(e.target.value);
                setNotice('');
              }}
            >
              <option value="">选择一份 PDF…</option>
              {files.map((file) => (
                <option key={keyOf(file)} value={keyOf(file)}>
                  {file.title} · {file.localPath?.split('/').slice(-2).join('/')}
                </option>
              ))}
            </select>
            <Button size="sm" disabled={!source || busy || starting} onClick={() => void start()}>
              {busy ? '任务处理中' : starting ? '正在核对…' : '上传并解析'}
            </Button>
            {state.mode === 'lite' && (
              <Button
                size="sm"
                variant="ghost"
                disabled={starting}
                onClick={() => useNavigationStore.getState().openSettings('capabilities')}
              >
                切换到精准版
              </Button>
            )}
          </>
        ) : (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => useNavigationStore.getState().openSettings('capabilities')}
            >
              {state?.configured ? '恢复 MinerU 解析' : '设置并启用 MinerU'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => void check()}>
              重新检查
            </Button>
          </>
        )}
      </div>
      {selected && !source && (
        <p role="status" className="mt-2 text-xs text-ink-2">
          所选资料已变化，请重新选择并核对版本。
        </p>
      )}
      {source && <p className="mt-2 break-all text-xs text-ink-3">{source.localPath}</p>}
      {notice && (
        <p className="mt-2 text-xs text-ink-2" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="mt-2 text-xs text-red" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}
