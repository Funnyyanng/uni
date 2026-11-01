import { useEffect, useRef, useState } from 'react';
import type { LearningCourse, LearningNote } from '../../../shared/learning';
import type {
  LearningScope,
  LearningScopeItem,
  LearningScopeOutline,
} from '../../../shared/learning-scope';
import { Button } from '../../components/ui/button';
import { errorText } from '../../workspace/store';

const fieldClass =
  'w-full rounded-control bg-field px-3 py-2 text-13 text-ink shadow-hairline outline-none focus-visible:outline-2 focus-visible:outline-bui-accent';

export function parsePageRanges(text: string, maximum: number) {
  const chunks = text.trim().split(/[,，]/);
  if (!text.trim() || chunks.some((part) => !/^\s*\d+(?:\s*[-–]\s*\d+)?\s*$/.test(part)))
    throw new Error('请填写实际页码，如 1–3, 5');
  const ranges = chunks
    .map((part) => {
      const [start, end = start] = part
        .trim()
        .split(/\s*[-–]\s*/)
        .map(Number) as [number, number?];
      if (start < 1 || end < start || end > maximum)
        throw new Error(`范围必须在 1–${maximum} 之间`);
      return { start, end };
    })
    .sort((a, b) => a.start - b.start);
  return ranges.reduce<typeof ranges>((merged, range) => {
    const last = merged.at(-1);
    if (last && range.start <= last.end + 1) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
    return merged;
  }, []);
}

export function scopeItemLabel(item: LearningScopeItem, outline?: LearningScopeOutline) {
  if (item.selection.kind === 'all') return '整份文件';
  if (item.selection.kind === 'pages')
    return `${outline?.unitKind === 'slides' ? '幻灯片' : '页码'} ${item.selection.ranges.map((range) => (range.start === range.end ? range.start : `${range.start}–${range.end}`)).join('、')}`;
  return outline
    ? item.selection.sectionIds
        .map(
          (id) => outline.sections.find((section) => section.id === id)?.title ?? '所选章节已变化',
        )
        .join('、')
    : `已选 ${item.selection.sectionIds.length} 个章节`;
}

function ScopeItemEditor({
  item,
  outline,
  onChange,
  onInvalid,
}: {
  item: LearningScopeItem;
  outline: LearningScopeOutline;
  onChange: (selection: LearningScopeItem['selection']) => void;
  onInvalid: (invalid: boolean) => void;
}) {
  const [pageText, setPageText] = useState(
    item.selection.kind === 'pages'
      ? item.selection.ranges
          .map(({ start, end }) => (start === end ? `${start}` : `${start}-${end}`))
          .join(', ')
      : '',
  );
  const [error, setError] = useState('');
  const unit = outline.unitKind === 'slides' ? '幻灯片序号' : '文件实际页码';
  return (
    <div className="mt-2 space-y-2 pl-7">
      {outline.warning && <p className="text-xs text-orange">{outline.warning}</p>}
      <select
        aria-label={`${item.title}的范围方式`}
        className={fieldClass}
        value={item.selection.kind}
        onChange={(event) => {
          setError('');
          const kind = event.target.value;
          onInvalid(kind !== 'all');
          if (kind === 'all') onChange({ kind: 'all' });
          else if (kind === 'pages') {
            setPageText('');
            onChange({ kind: 'pages', ranges: [] });
          } else onChange({ kind: 'sections', sectionIds: [] });
        }}
      >
        <option value="all">整份文件</option>
        {(outline.unitKind === 'pages' || outline.unitKind === 'slides') && (
          <option value="pages">
            选择{unit}（共 {outline.unitCount} 页）
          </option>
        )}
        {outline.unitKind === 'sections' && <option value="sections">选择章节</option>}
      </select>
      {item.selection.kind === 'pages' && (
        <label className="block space-y-1 text-xs text-ink-3">
          <span>{unit}，从 1 开始；如 1–3, 5</span>
          <input
            aria-label={`${item.title}的${unit}`}
            className={fieldClass}
            value={pageText}
            onChange={(event) => {
              const value = event.target.value;
              setPageText(value);
              try {
                const ranges = parsePageRanges(value, outline.unitCount);
                onChange({ kind: 'pages', ranges });
                setError('');
                onInvalid(false);
              } catch (reason) {
                setError(errorText(reason));
                onInvalid(true);
              }
            }}
          />
        </label>
      )}
      {item.selection.kind === 'sections' && (
        <div className="max-h-52 space-y-1 overflow-y-auto">
          {outline.sections.map((section) => (
            <label className="flex items-start gap-2 text-13" key={section.id}>
              <input
                type="checkbox"
                className="mt-1 accent-bui-accent"
                checked={
                  item.selection.kind === 'sections' &&
                  item.selection.sectionIds.includes(section.id)
                }
                onChange={(event) => {
                  const ids = item.selection.kind === 'sections' ? item.selection.sectionIds : [];
                  const sectionIds = event.target.checked
                    ? [...ids, section.id]
                    : ids.filter((id) => id !== section.id);
                  onChange({ kind: 'sections', sectionIds });
                  onInvalid(!sectionIds.length);
                }}
              />
              {section.title}
            </label>
          ))}
        </div>
      )}
      {outline.unitKind === 'file' && (
        <p className="text-xs text-ink-3">未识别到可选页码或章节，仅支持整份文件。</p>
      )}
      {error && (
        <p role="alert" className="text-xs text-red">
          {error}
        </p>
      )}
    </div>
  );
}

export function LearningScopePicker({
  course,
  value,
  onChange,
  onValidChange,
  preset,
  refresh,
}: {
  course: LearningCourse;
  value: LearningScope;
  onChange: (scope: LearningScope) => void;
  onValidChange: (valid: boolean) => void;
  preset?: { id: string; seq: number } | null;
  refresh: number;
}) {
  const [query, setQuery] = useState('');
  const [notes, setNotes] = useState<LearningNote[]>([]);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [outlines, setOutlines] = useState<Record<string, LearningScopeOutline>>({});
  const [pending, setPending] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState<string[]>([]);
  const [notesError, setNotesError] = useState('');
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesReload, setNotesReload] = useState(0);
  const current = useRef(value);
  current.current = value;
  const pendingRef = useRef(new Set<string>());
  const selectionEpoch = useRef(0);
  useEffect(() => {
    let active = true;
    setNotesLoading(true);
    void window
      .dela!.learning.queryNotes({ courseId: course.id, query, offset, limit: 50 })
      .then((page) => {
        if (active) {
          setNotes(page.items);
          setTotal(page.total);
          setNotesError('');
        }
      })
      .catch((reason) => {
        if (active) setNotesError(errorText(reason));
      })
      .finally(() => {
        if (active) setNotesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [course.id, query, offset, refresh, notesReload]);
  useEffect(() => {
    onValidChange(value.items.length > 0 && !pending.length && !invalid.length);
  }, [value, pending, invalid, onValidChange]);
  const choose = async (kind: 'source' | 'note', id: string, replace = false) => {
    const key = `${kind}:${id}`;
    if (pendingRef.current.has(key)) return;
    const epoch = replace ? ++selectionEpoch.current : selectionEpoch.current;
    pendingRef.current.add(key);
    setPending([...pendingRef.current]);
    try {
      const outline = await window.dela!.learning.inspectScopeItem({
        courseId: course.id,
        kind,
        id,
      });
      if (epoch !== selectionEpoch.current) return;
      setOutlines((previous) => ({ ...previous, [key]: outline }));
      const item: LearningScopeItem = {
        kind,
        id,
        title: outline.title,
        path: outline.path,
        version: outline.version,
        selection: { kind: 'all' },
      };
      const next = {
        courseId: course.id,
        items: replace
          ? [item]
          : [
              ...current.current.items.filter(
                (existing) => existing.kind !== kind || existing.id !== id,
              ),
              item,
            ],
      };
      current.current = next;
      onChange(next);
      setErrors((previous) => {
        const next = { ...previous };
        delete next[key];
        return next;
      });
      if (replace) setInvalid([]);
    } catch (reason) {
      setErrors((previous) => ({ ...previous, [key]: errorText(reason) }));
    } finally {
      pendingRef.current.delete(key);
      setPending([...pendingRef.current]);
    }
  };
  useEffect(() => {
    if (preset) void choose('note', preset.id, true);
  }, [preset?.seq]);
  const materials = course.sources.filter(
    (source) =>
      source.kind !== 'assignment' &&
      source.kind !== 'quiz' &&
      !source.sourceId.startsWith('assignment:') &&
      !source.sourceId.startsWith('quiz:'),
  );
  const available = [
    ...materials
      .filter((source) =>
        source.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
      )
      .map((source) => ({
        kind: 'source' as const,
        id: source.sourceId,
        title: source.title,
        available: !!source.localPath,
      })),
    ...notes.map((note) => ({
      kind: 'note' as const,
      id: note.id,
      title: note.title,
      available: true,
    })),
  ];
  const visible = [
    ...value.items
      .filter(
        (item) =>
          !available.some((candidate) => candidate.kind === item.kind && candidate.id === item.id),
      )
      .map((item) => ({ ...item, available: true })),
    ...available,
  ];
  return (
    <section aria-label="选择学习范围" className="space-y-3 rounded-card border border-line p-4">
      <div>
        <h2 className="text-15 font-medium">选择资料、章节或页码</h2>
        <p className="mt-1 text-xs text-ink-3">
          {course.name} · 笔记与练习共用本次范围，可多选资料或已有笔记。
        </p>
      </div>
      <input
        aria-label="筛选学习资料"
        className={fieldClass}
        placeholder="搜索资料或笔记…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOffset(0);
        }}
      />
      <div className="max-h-96 space-y-2 overflow-y-auto">
        {visible.map((candidate) => {
          const key = `${candidate.kind}:${candidate.id}`;
          const selected = value.items.find(
            (item) => item.id === candidate.id && item.kind === candidate.kind,
          );
          return (
            <div key={key} className="rounded-control bg-inset p-2">
              <label className="flex items-start gap-3 text-13">
                <input
                  type="checkbox"
                  className="mt-1 accent-bui-accent"
                  aria-label={`选择${candidate.kind === 'note' ? '笔记' : '资料'}：${candidate.title}`}
                  disabled={!candidate.available || pending.includes(key)}
                  checked={!!selected}
                  onChange={(event) => {
                    if (event.target.checked) void choose(candidate.kind, candidate.id);
                    else {
                      onChange({
                        ...value,
                        items: value.items.filter((item) => item !== selected),
                      });
                      setInvalid((previous) => previous.filter((item) => item !== key));
                    }
                  }}
                />
                <span className="min-w-0 break-words">
                  {candidate.title}
                  <span className="ml-2 text-xs text-ink-3">
                    {candidate.kind === 'note'
                      ? '已有笔记'
                      : candidate.available
                        ? '来源资料'
                        : '尚未下载'}
                  </span>
                </span>
              </label>
              {pending.includes(key) && (
                <p role="status" className="mt-1 text-xs text-ink-3">
                  正在识别文件范围…
                </p>
              )}
              {errors[key] && (
                <p role="alert" className="mt-1 text-xs text-red">
                  {errors[key]}{' '}
                  <button
                    className="underline"
                    onClick={() => void choose(candidate.kind, candidate.id)}
                  >
                    重试
                  </button>
                </p>
              )}
              {selected && outlines[key] && (
                <ScopeItemEditor
                  item={selected}
                  outline={outlines[key]}
                  onChange={(selection) =>
                    onChange({
                      ...current.current,
                      items: current.current.items.map((item) =>
                        item.id === selected.id && item.kind === selected.kind
                          ? { ...item, selection }
                          : item,
                      ),
                    })
                  }
                  onInvalid={(isInvalid) =>
                    setInvalid((previous) =>
                      isInvalid
                        ? [...new Set([...previous, key])]
                        : previous.filter((item) => item !== key),
                    )
                  }
                />
              )}
            </div>
          );
        })}
        {!visible.length && <p className="py-3 text-xs text-ink-3">没有匹配的资料或笔记。</p>}
      </div>
      {notesLoading && (
        <p role="status" className="text-xs text-ink-3">
          正在读取笔记列表…
        </p>
      )}
      {notesError && (
        <p className="text-xs text-red" role="alert">
          笔记列表读取失败：{notesError}
          <button className="ml-2 underline" onClick={() => setNotesReload((n) => n + 1)}>
            重试
          </button>
        </p>
      )}
      {total > 50 && (
        <div className="flex items-center gap-3 text-xs">
          <Button
            size="sm"
            variant="ghost"
            disabled={!offset}
            onClick={() => setOffset(Math.max(0, offset - 50))}
          >
            上一页笔记
          </Button>
          <span>
            {offset + 1}–{Math.min(offset + 50, total)} / {total}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={offset + 50 >= total}
            onClick={() => setOffset(offset + 50)}
          >
            下一页笔记
          </Button>
        </div>
      )}
      <div aria-live="polite" className="space-y-2 rounded-control border border-line p-3 text-xs">
        <div className="flex justify-between">
          <span className="font-medium">本次范围 · 已选 {value.items.length} 份资料</span>
          {!!value.items.length && (
            <button
              className="text-ink-3 underline"
              onClick={() => {
                selectionEpoch.current++;
                current.current = { courseId: course.id, items: [] };
                onChange(current.current);
                setInvalid([]);
              }}
            >
              清空选择
            </button>
          )}
        </div>
        {value.items.map((item) => (
          <p className="break-words text-ink-3" key={`${item.kind}:${item.id}`}>
            {item.title}：
            {scopeItemLabel(item, outlines[`${item.kind}:${item.id}`]) || '请选择具体范围'}
          </p>
        ))}
        {!!invalid.length && <p className="text-orange">请先完成所选文件的范围设置。</p>}
      </div>
    </section>
  );
}
