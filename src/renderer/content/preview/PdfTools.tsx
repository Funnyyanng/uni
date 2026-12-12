import { useEffect, useState, type ReactNode } from 'react';
import {
  BookMarked,
  Copy,
  FilePenLine,
  Lightbulb,
  ListTree,
  LoaderCircle,
  NotebookPen,
  Trash2,
  X,
} from 'lucide-react';
import { Popover } from 'radix-ui';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PDFLinkService } from 'pdfjs-dist/web/pdf_viewer.mjs';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/textarea';
import { menuPanel } from '../../components/ui/menu-styles';
import { LearningMarkdown } from '../../features/learning/LearningMarkdown';
import { showToast } from '../../app/toasts';
import { errorText } from '../../workspace/store';
import {
  pageLabel,
  quoteMarkdown,
  markColors,
  selectedPages,
  type PdfMark,
  type PdfSelection,
} from './pdf-annotations';

async function copyMarkdown(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    showToast({ variant: 'success', title: '已复制摘录和来源' });
  } catch (error) {
    showToast({ variant: 'error', title: '复制失败', description: errorText(error) });
  }
}

interface ReaderMenuProps {
  name: string;
  icon: ReactNode;
  label?: string;
  disabled?: boolean;
  children: ReactNode;
}

function ReaderMenu({ name, icon, label, disabled, children }: ReaderMenuProps) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="@max-[460px]:size-7 @max-[460px]:px-0"
          aria-label={name}
          title={name}
          disabled={disabled}
        >
          {icon}
          <span className="@max-[460px]:hidden">{label ?? name}</span>
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={name}
          sideOffset={8}
          collisionPadding={8}
          align="start"
          className={
            menuPanel +
            ' w-80 max-w-[calc(100vw-1rem)] max-h-[min(26rem,var(--radix-popover-content-available-height))] text-13'
          }
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

type Outline = Awaited<ReturnType<PDFDocumentProxy['getOutline']>>;

function OutlineList({ links }: { links: PDFLinkService }) {
  const [items, setItems] = useState<Outline | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const doc: PDFDocumentProxy = links.pdfDocument;
    void doc.getOutline().then(
      (data) => {
        if (active) setItems(data ?? []);
      },
      (cause) => {
        if (active) setError(errorText(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [links]);
  function rows(entries: Outline, level = 0): ReactNode {
    return entries.map((item, index) => (
      <div key={index}>
        <Popover.Close asChild>
          <button
            type="button"
            title={item.title}
            disabled={!item.dest}
            className="w-full truncate rounded-control py-1.5 pr-2 text-left hover:bg-hover disabled:text-ink-3"
            style={{ paddingLeft: `${0.5 + 0.85 * Math.min(level, 6)}rem` }}
            onClick={() => {
              if (item.dest)
                void links.goToDestination(item.dest).catch((cause) =>
                  showToast({
                    variant: 'error',
                    title: '目录跳转失败',
                    description: errorText(cause),
                  }),
                );
            }}
          >
            {item.title}
          </button>
        </Popover.Close>
        {rows(item.items, level + 1)}
      </div>
    ));
  }
  if (error)
    return (
      <p role="alert" className="p-3 text-red">
        {error}
      </p>
    );
  if (!items?.length)
    return (
      <p className="p-3 text-ink-3">
        {items ? '这份 PDF 没有内置目录，可以输入页码跳转。' : '正在读取目录…'}
      </p>
    );
  return <nav aria-label="PDF 章节">{rows(items)}</nav>;
}

export function PdfOutline({ links }: { links: PDFLinkService | null }) {
  return (
    <ReaderMenu name="目录" icon={<ListTree />} disabled={!links}>
      {links && <OutlineList links={links} />}
    </ReaderMenu>
  );
}

interface PdfActions {
  title: string;
  saveNote?: (text: string) => void;
  changeMark: (mark: PdfMark | string) => Promise<boolean>;
  busy: boolean;
}

export function PdfMarkList({
  title,
  marks,
  jump,
  saveNote,
  changeMark,
  busy,
  storageError,
}: PdfActions & {
  marks: PdfMark[];
  jump: (mark: PdfMark) => void;
  storageError: string;
}) {
  const [confirm, setConfirm] = useState('');
  const markdown = () =>
    marks.map((mark) => quoteMarkdown(title, mark, mark.note)).join('\n\n---\n\n');
  return (
    <ReaderMenu
      name="标注清单"
      icon={<BookMarked />}
      label={marks.length ? `标注 ${marks.length}` : '标注'}
    >
      {storageError ? (
        <p className="p-3 text-red" role="alert">
          {storageError}
        </p>
      ) : !marks.length ? (
        <p className="p-3 text-ink-3">选中 PDF 文字即可高亮并写下随记。</p>
      ) : (
        <>
          <div className="sticky top-0 flex items-center justify-between border-b border-line bg-surface p-1">
            <Button size="sm" variant="ghost" onClick={() => void copyMarkdown(markdown())}>
              <Copy />
              复制全部
            </Button>
            {saveNote && (
              <Popover.Close asChild>
                <Button size="sm" variant="outline" onClick={() => saveNote(markdown())}>
                  <FilePenLine />
                  另存为笔记
                </Button>
              </Popover.Close>
            )}
          </div>
          {marks.map((mark) => (
            <div key={mark.id} className="flex gap-1 rounded-control px-2 py-2 hover:bg-hover">
              <Popover.Close asChild>
                <button
                  type="button"
                  className="min-w-0 flex-1 space-y-1 text-left"
                  onClick={() => jump(mark)}
                >
                  <span className="flex items-center gap-2 text-xs text-ink-2">
                    <span
                      className="size-2.5 rounded-full"
                      style={{ backgroundColor: markColors[mark.tone].color }}
                    />
                    {pageLabel(mark)}
                  </span>
                  <span className="line-clamp-2 break-words">{mark.text}</span>
                  {mark.note && (
                    <span className="block whitespace-pre-wrap break-words text-xs text-ink-2">
                      {mark.note}
                    </span>
                  )}
                </button>
              </Popover.Close>
              <div className="flex flex-col items-end">
                {confirm === mark.id ? (
                  <>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy}
                      onClick={async () => {
                        if (await changeMark(mark.id)) setConfirm('');
                      }}
                    >
                      确认删除
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirm('')}>
                      取消
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="复制摘录"
                      title="复制摘录"
                      onClick={() => void copyMarkdown(quoteMarkdown(title, mark, mark.note))}
                    >
                      <Copy />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="删除标注"
                      title="删除标注"
                      onClick={() => setConfirm(mark.id)}
                    >
                      <Trash2 />
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </>
      )}
    </ReaderMenu>
  );
}

export function PdfSelectionActions({
  selection,
  title,
  saveNote,
  changeMark,
  busy,
  close,
  atTop,
}: PdfActions & {
  selection: PdfSelection;
  close: () => void;
  atTop: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  const [tone, setTone] = useState<PdfMark['tone']>('yellow');
  const [answer, setAnswer] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const api = window.dela?.learning;
  const tooLong = selection.text.length > 4000;
  async function explain() {
    if (!api || tooLong || asking) return;
    setAsking(true);
    setError('');
    try {
      setAnswer(
        await api.explainPassage({ title, pages: selectedPages(selection), text: selection.text }),
      );
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setAsking(false);
    }
  }
  async function save(color: PdfMark['tone']) {
    if (await changeMark({ ...selection, id: crypto.randomUUID(), tone: color, note: note.trim() }))
      close();
  }
  const markdown = () =>
    quoteMarkdown(title, selection, note) + (answer ? '\n\n**AI 解释**\n\n' + answer : '');
  return (
    <aside
      aria-label="选中文本操作"
      onKeyDown={(event) => {
        if (event.key === 'Escape') close();
      }}
      className={
        'absolute left-1/2 z-20 max-h-[75%] w-max max-w-[calc(100%-1rem)] -translate-x-1/2 overflow-auto rounded-card bg-surface p-2 shadow-raised ' +
        (atTop ? 'top-3' : 'bottom-3')
      }
    >
      <div className="flex flex-wrap items-center gap-1">
        <div role="group" aria-label="高亮颜色" className="flex items-center px-1">
          {(Object.keys(markColors) as PdfMark['tone'][]).map((color) => {
            const { label, color: backgroundColor } = markColors[color];
            return (
              <Button
                key={color}
                size="icon-xs"
                variant="ghost"
                disabled={busy}
                title={label + '高亮'}
                aria-label={label + '高亮'}
                aria-pressed={editing && color === tone}
                onClick={() => (editing ? setTone(color) : void save(color))}
              >
                <span
                  className={
                    'size-3.5 rounded-full ' +
                    (editing && color === tone
                      ? 'ring-1 ring-ink ring-offset-2 ring-offset-surface'
                      : '')
                  }
                  style={{ backgroundColor }}
                />
              </Button>
            );
          })}
        </div>
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          <NotebookPen />
          随记
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void copyMarkdown(markdown())}>
          <Copy />
          复制引用
        </Button>
        {api?.explainPassage && !answer && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void explain()}
            disabled={asking || tooLong}
          >
            {asking ? <LoaderCircle className="animate-spin" /> : <Lightbulb />}
            {asking ? '解释中' : error ? '重试解释' : 'AI 解释'}
          </Button>
        )}
        <Button
          size="icon-xs"
          className="ml-auto"
          variant="ghost"
          title="关闭"
          aria-label="关闭选区操作"
          onClick={close}
        >
          <X />
        </Button>
      </div>
      {api?.explainPassage && !answer && (
        <p className="px-2 pt-1 text-xs text-ink-3">
          {tooLong
            ? 'AI 解释最多支持 4000 字，请缩小选区。'
            : '点击 AI 解释仅将选中文字、标题和页码发送给当前模型。'}
        </p>
      )}
      {error && (
        <p role="alert" className="max-w-96 break-words p-2 text-xs text-red">
          {error}
        </p>
      )}
      {answer && (
        <div className="max-w-[35rem] p-2">
          <p className="mb-1 text-xs font-medium text-ink-3">AI 解释 · {pageLabel(selection)}</p>
          <LearningMarkdown evidenceOnly>{answer}</LearningMarkdown>
        </div>
      )}
      {editing && (
        <div className="space-y-2 p-2">
          <p className="line-clamp-2 max-w-96 break-words text-xs text-ink-3">
            {pageLabel(selection)} · {selection.text}
          </p>
          <Textarea
            autoFocus
            aria-label="阅读随记"
            placeholder="写下自己的理解或疑问…"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      )}
      {(editing || answer) && (
        <div className="flex justify-end gap-2 px-2 pb-1">
          {saveNote && (
            <Button size="sm" variant="outline" onClick={() => saveNote(markdown())}>
              <FilePenLine />
              另存为笔记
            </Button>
          )}
          {editing && (
            <Button size="sm" disabled={busy} onClick={() => void save(tone)}>
              保存高亮与随记
            </Button>
          )}
        </div>
      )}
    </aside>
  );
}
