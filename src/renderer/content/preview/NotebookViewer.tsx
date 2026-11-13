import { memo, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import hljs from 'highlight.js/lib/common';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { z } from 'zod';
import { decodeAssetPath, isRelativeAssetPath } from '../../../shared/note-files';
import { Button } from '../../components/ui/button';
import { CodeViewer } from './CodeViewer';

const textField = z.union([z.string(), z.array(z.string()).transform((parts) => parts.join(''))]);
const savedOutput = z
  .object({
    output_type: z.string(),
    text: textField.optional(),
    data: z.object({ 'text/plain': textField.optional() }).optional(),
    traceback: z.array(z.string()).optional(),
    ename: z.string().optional(),
    evalue: z.string().optional(),
  })
  .transform((output) => {
    switch (output.output_type) {
      case 'stream':
        return output.text ?? '';
      case 'display_data':
      case 'execute_result':
        return output.data?.['text/plain'] ?? '';
      case 'error':
        return (
          output.traceback?.join('\n') || [output.ename, output.evalue].filter(Boolean).join(': ')
        );
      default:
        return '';
    }
  })
  .catch('');

const notebookSchema = z.object({
  metadata: z
    .object({
      language_info: z.object({ name: z.string().optional() }).optional(),
      kernelspec: z.object({ language: z.string().optional() }).optional(),
    })
    .optional(),
  cells: z.array(
    z.object({
      cell_type: z.enum(['code', 'markdown', 'raw']),
      source: textField,
      outputs: z.array(savedOutput).optional(),
    }),
  ),
});

const pageSize = 20;
const highlightLimit = 48_000;
const cellLabels = { code: '代码', markdown: 'Markdown', raw: '文本' };
type Cell = z.infer<typeof notebookSchema>['cells'][number];
type Props = ComponentProps<typeof CodeViewer> & { resolveImage?: (src: string) => string };
type MarkdownNode = {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  url?: string;
  alt?: string;
};

function notebookImageTags() {
  const visit = (node: MarkdownNode) => {
    if (node.type === 'html' && /^<img\s+[^<>]+>$/i.test(node.value?.trim() ?? '')) {
      const template = document.createElement('template');
      template.innerHTML = node.value!.trim();
      const img = template.content.firstElementChild;
      const url = img?.getAttribute('src');
      if (img?.localName === 'img' && url) {
        node.type = 'image';
        node.url = url;
        node.alt = img.getAttribute('alt') ?? '';
        delete node.value;
      }
    }
    node.children?.forEach(visit);
  };
  return visit;
}

function readNotebook(value: string) {
  let input: unknown;
  try {
    input = JSON.parse(value.replace(/^\uFEFF/, ''));
  } catch {
    return { error: 'JSON 格式不完整，无法读取单元格。' };
  }
  const parsed = notebookSchema.safeParse(input);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path;
    const index = path?.[0] === 'cells' && typeof path[1] === 'number' ? path[1] : undefined;
    return {
      error:
        index === undefined
          ? '无法识别这个 Notebook 的结构。'
          : `第 ${index + 1} 个单元格的类型或内容无法识别。`,
    };
  }
  return { notebook: parsed.data };
}

const NotebookCell = memo(function NotebookCell({
  cell,
  index,
  language,
  resolveImage,
}: {
  cell: Cell;
  index: number;
  language: string;
  resolveImage?: Props['resolveImage'];
}) {
  const [markdownSource, setMarkdownSource] = useState(false);
  const renderMarkdown = cell.cell_type === 'markdown' && cell.source.length <= highlightLimit;
  const highlighted = useMemo(() => {
    if (
      cell.cell_type !== 'code' ||
      cell.source.length > highlightLimit ||
      !hljs.getLanguage(language)
    )
      return undefined;
    return hljs.highlight(cell.source, { language }).value;
  }, [cell, language]);
  const output = useMemo(() => cell.outputs?.filter(Boolean).join('\n') ?? '', [cell]);
  return (
    <section
      aria-label={`单元格 ${index + 1}`}
      className="min-w-0 border-b border-line py-4 last:border-0"
    >
      <div className="mb-2 flex min-h-7 items-center gap-2 text-xs text-ink-3">
        <span>
          单元格 {index + 1} · {cellLabels[cell.cell_type]}
        </span>
        {renderMarkdown && (
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={markdownSource}
            onClick={() => setMarkdownSource(!markdownSource)}
          >
            {markdownSource ? '查看正文' : '查看源码'}
          </Button>
        )}
      </div>
      {renderMarkdown && !markdownSource ? (
        <div className="break-words text-sm leading-7 [&_h1]:text-xl [&_h2]:text-lg [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-2 [&_pre]:overflow-auto [&_pre]:bg-code [&_pre]:p-3 [&_table]:block [&_table]:overflow-auto [&_td]:border [&_td]:px-2 [&_th]:border [&_th]:px-2 [&_ul]:list-disc [&_ul]:pl-6">
          <ReactMarkdown
            skipHtml
            remarkPlugins={[remarkGfm, notebookImageTags]}
            components={{
              a: ({ href, children }) =>
                href && /^https?:\/\//i.test(href) ? (
                  <a href={href} target="_blank" rel="noreferrer" className="text-ink underline">
                    {children}
                  </a>
                ) : (
                  <>{children}</>
                ),
              img: ({ src, alt }) => {
                const path = typeof src === 'string' ? decodeAssetPath(src).trim() : '';
                const local =
                  isRelativeAssetPath(path) &&
                  !path.includes('\\') &&
                  !path.split('/').includes('..');
                const url = local ? resolveImage?.(path) : undefined;
                return url?.startsWith('dela-resource://') ? (
                  <img src={url} alt={alt ?? ''} loading="lazy" className="max-w-full" />
                ) : (
                  <span className="text-xs text-ink-3">{alt || '图片'}（未载入）</span>
                );
              },
            }}
          >
            {cell.source}
          </ReactMarkdown>
        </div>
      ) : (
        <pre className="min-h-9 overflow-x-auto rounded-control bg-code p-3 font-mono text-13 leading-relaxed text-(--syntax-fg)">
          {highlighted !== undefined ? (
            <code dangerouslySetInnerHTML={{ __html: highlighted }} />
          ) : (
            <code>{cell.source}</code>
          )}
        </pre>
      )}
      {cell.cell_type === 'code' && output && (
        <details className="mt-2 text-xs text-ink-3">
          <summary className="cursor-pointer">已保存的文本输出</summary>
          <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words bg-inset p-3 font-mono">
            {output.slice(0, 12_000)}
          </pre>
          {output.length > 12_000 && <p>已显示前 12,000 个字符，可在原始 JSON 查看完整输出。</p>}
        </details>
      )}
    </section>
  );
});

export default function NotebookViewer({ value, filename, scroll, onScroll, resolveImage }: Props) {
  const { notebook, error } = useMemo(() => readNotebook(value), [value]);
  const [raw, setRaw] = useState(false);
  const [page, setPage] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const cellScroll = useRef(scroll);
  const rawScroll = useRef(0);
  const total = notebook?.cells.length ?? 0;
  const pages = Math.ceil(total / pageSize);
  const current = Math.min(page, Math.max(0, pages - 1));
  const start = current * pageSize;
  const language =
    notebook?.metadata?.language_info?.name || notebook?.metadata?.kernelspec?.language || '';
  const showRaw = raw || !notebook;
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = cellScroll.current;
  }, [current, showRaw]);
  const turnPage = (next: number) => {
    cellScroll.current = 0;
    onScroll(0);
    setPage(next);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-1 text-xs text-ink-3">
        {error ? (
          <span role="alert">{error} 下方显示原始 JSON。</span>
        ) : (
          <>
            <span className="mr-auto">
              {language && `${language} · `}
              {total} 个单元格
            </span>
            {!showRaw && pages > 1 && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={current === 0}
                  onClick={() => turnPage(current - 1)}
                >
                  上一页
                </Button>
                <span>
                  {current + 1} / {pages}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={current + 1 >= pages}
                  onClick={() => turnPage(current + 1)}
                >
                  下一页
                </Button>
              </>
            )}
            <Button size="sm" variant="outline" onClick={() => setRaw(!raw)}>
              {raw ? '查看单元格' : '查看原始 JSON'}
            </Button>
          </>
        )}
      </div>
      {showRaw ? (
        <CodeViewer
          value={value}
          filename={`${filename}.json`}
          scroll={rawScroll.current}
          onScroll={(top) => {
            rawScroll.current = top;
          }}
        />
      ) : (
        <div
          ref={scroller}
          role="region"
          aria-label="Notebook 单元格"
          tabIndex={0}
          className="min-h-0 flex-1 overflow-auto px-5 pb-4"
          onScroll={(event) => {
            cellScroll.current = event.currentTarget.scrollTop;
            onScroll(cellScroll.current);
          }}
        >
          {total === 0 && <p className="py-6 text-sm text-ink-3">这个 Notebook 还没有单元格。</p>}
          {notebook.cells.slice(start, start + pageSize).map((cell, index) => (
            <NotebookCell
              key={start + index}
              cell={cell}
              index={start + index}
              language={language}
              resolveImage={resolveImage}
            />
          ))}
        </div>
      )}
    </div>
  );
}
