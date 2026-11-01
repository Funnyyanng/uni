import { useEffect, useState } from 'react';
import { diffLines } from 'diff';
import type { LearningApi, LearningNote } from '../../../shared/learning';
import { Button } from '../../components/ui/button';
import { errorText } from '../../workspace/store';
import { LearningMarkdown } from './LearningMarkdown';

export function NoteHistory({ note, onRestored }: { note: LearningNote; onRestored: () => void }) {
  const [open, setOpen] = useState(false);
  const [inspection, setInspection] = useState<Awaited<
    ReturnType<LearningApi['inspectNote']>
  > | null>(null);
  const [selected, setSelected] = useState('');
  const [comparison, setComparison] = useState<{ before: string; after: string } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    void window
      .dela!.learning.inspectNote({ courseId: note.courseId, path: note.path })
      .then((result) => {
        if (active) {
          setInspection(result);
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
  }, [open, note.courseId, note.path, note.revision, refresh]);
  useEffect(() => {
    setComparison(null);
    if (!selected || !inspection?.revision) return;
    let active = true;
    setLoading(true);
    void Promise.all([
      window.dela!.learning.readNoteVersion({
        courseId: note.courseId,
        path: note.path,
        revision: selected,
      }),
      window.dela!.learning.readNoteVersion({ courseId: note.courseId, path: note.path }),
    ])
      .then(([before, after]) => {
        if (active) {
          setComparison({ before: before.text, after: after.text });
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
  }, [selected, inspection?.revision, note.courseId, note.path, refresh]);
  return (
    <details
      className="text-xs text-ink-3"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer">修改摘要与历史版本</summary>
      <div className="mt-3 space-y-3">
        {loading && <p role="status">正在读取笔记版本…</p>}
        {error && (
          <p role="alert" className="text-red">
            {error}
            <button className="ml-2 underline" onClick={() => setRefresh((n) => n + 1)}>
              重试
            </button>
          </p>
        )}
        {inspection && !inspection.versions.length && (
          <p>暂未保存历史版本。今后的更新会在修改前保存当前笔记。</p>
        )}
        {!!inspection?.versions.length && (
          <>
            <p>最近修改：{inspection.versions[0]!.summary}</p>
            <label className="block">
              选择历史版本
              <select
                aria-label={`${note.title}的历史版本`}
                className="mt-2 block w-full rounded-control bg-field px-3 py-2 text-13 text-ink shadow-hairline"
                value={selected}
                onChange={(event) => setSelected(event.target.value)}
              >
                <option value="">请选择要查看的版本</option>
                {inspection.versions.map((version) => (
                  <option value={version.revision} key={version.revision}>
                    {new Date(version.savedAt).toLocaleString('zh-CN')} · {version.summary}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {comparison && (
          <>
            <details>
              <summary className="cursor-pointer">阅读所选历史版本</summary>
              <div className="mt-2 rounded-control bg-inset p-4">
                <LearningMarkdown entryId={note.path}>{comparison.before}</LearningMarkdown>
              </div>
            </details>
            <div>
              <p className="mb-2">与当前版本比较：绿色为当前新增内容，红色为当前删除内容。</p>
              <pre
                aria-label="笔记版本差异"
                className="max-h-96 overflow-auto whitespace-pre-wrap rounded-control bg-inset p-3 text-xs leading-6"
              >
                {diffLines(comparison.before, comparison.after).map((part, index) => (
                  <span
                    key={index}
                    className={
                      part.added
                        ? 'bg-green-tint text-green'
                        : part.removed
                          ? 'bg-red-tint text-red line-through'
                          : undefined
                    }
                  >
                    {part.value}
                  </span>
                ))}
              </pre>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={restoring || loading || selected === inspection?.revision}
              onClick={() => {
                if (!inspection?.revision) return;
                setRestoring(true);
                setError('');
                void window
                  .dela!.learning.restoreNote({
                    courseId: note.courseId,
                    path: note.path,
                    revision: selected,
                    expectedRevision: inspection.revision,
                  })
                  .then(() => {
                    setSelected('');
                    setRefresh((n) => n + 1);
                    onRestored();
                  })
                  .catch((reason) => setError(errorText(reason)))
                  .finally(() => setRestoring(false));
              }}
            >
              {restoring ? '正在恢复…' : '恢复此版本（先保存当前版本）'}
            </Button>
          </>
        )}
      </div>
    </details>
  );
}
