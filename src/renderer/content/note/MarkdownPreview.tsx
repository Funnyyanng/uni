import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type RefObject,
  type ComponentProps,
  type ReactNode,
} from 'react';
import type { Root, Table, TableCell } from 'mdast';
import { Info, Lightbulb, MessageSquareWarning, OctagonAlert, TriangleAlert } from 'lucide-react';
import remarkFrontmatter from 'remark-frontmatter';
import { defaultRehypePlugins, defaultRemarkPlugins } from 'streamdown';
import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { decodeAssetPath, isRelativeAssetPath, noteAssetUrl } from '../../../shared/note-files';
import { showToast } from '../../app/toasts';
import { cn } from '../../lib/utils';
import { errorText } from '../../workspace/store';
import { ChatMarkdown, chatComponents } from '../chat/markdown';
import { jumpToHeading } from './MarkdownOutline';

const LinkContext = createContext<((target: string) => void) | null>(null);

function NoteLink({
  children,
  'data-target': target,
  title,
  id,
}: {
  children?: ReactNode;
  'data-target'?: string;
  title?: string;
  id?: string;
}) {
  const follow = useContext(LinkContext);
  if (!follow || !target) return <>{children}</>;
  return (
    <button
      type="button"
      role="link"
      id={id}
      title={title ?? decodeAssetPath(target)}
      className="inline cursor-pointer text-left font-medium text-bui-accent-ink underline decoration-current/50 underline-offset-2 hover:decoration-current"
      onClick={() => follow(target)}
    >
      {children}
    </button>
  );
}

const alerts = {
  NOTE: { title: '说明', icon: Info, tone: 'text-bui-accent-ink' },
  TIP: { title: '提示', icon: Lightbulb, tone: 'text-success' },
  IMPORTANT: {
    title: '重要',
    icon: MessageSquareWarning,
    tone: 'text-violet-600 dark:text-violet-300',
  },
  WARNING: { title: '警告', icon: TriangleAlert, tone: 'text-warning' },
  CAUTION: { title: '注意风险', icon: OctagonAlert, tone: 'text-red' },
};

function PreviewQuote(props: ComponentProps<'blockquote'> & { 'data-alert'?: string }) {
  const type = props['data-alert'];
  if (!type || !Object.hasOwn(alerts, type)) return <blockquote>{props.children}</blockquote>;
  const { title, icon: Icon, tone } = alerts[type as keyof typeof alerts];
  return (
    <aside
      className={cn(
        'my-4 space-y-2 rounded-r-card border-l-[3px] border-current bg-muted/50 px-4 py-3',
        tone,
      )}
    >
      <div className="flex items-center gap-2 font-semibold">
        <Icon aria-hidden className="size-4" />
        {title}
      </div>
      <div className="space-y-3 text-ink">{props.children}</div>
    </aside>
  );
}

function remarkAlerts() {
  return (tree: Root) => {
    for (const quote of tree.children) {
      if (quote.type !== 'blockquote') continue;
      const paragraph = quote.children[0];
      if (paragraph?.type !== 'paragraph') continue;
      const first = paragraph.children[0];
      if (first?.type !== 'text') continue;
      const marker = /^\[!(\w+)\][ \t]*(?:\r?\n|$)/.exec(first.value);
      const type = marker?.[1]?.toUpperCase();
      if (!marker || !type || !Object.hasOwn(alerts, type)) continue;
      quote.data = { hProperties: { dataAlert: type } };
      first.value = first.value.slice(marker[0].length);
      if (!first.value) {
        paragraph.children.shift();
        if (paragraph.children[0]?.type === 'break') paragraph.children.shift();
        if (!paragraph.children.length) quote.children.shift();
      }
    }
  };
}

function remarkFrontmatterTable() {
  return (tree: Root) => {
    const frontmatter = tree.children[0];
    if (frontmatter?.type !== 'yaml') return;

    const document = parseDocument(frontmatter.value);
    if (document.errors.length || document.warnings.length || !isMap(document.contents)) {
      tree.children[0] = { type: 'code', lang: 'yaml', value: frontmatter.value };
      return;
    }

    const rows: [string, string][] = [];
    const collect = (value: unknown, path: string) => {
      if (isMap(value) && value.items.length) {
        for (const item of value.items) {
          const key = String(isScalar(item.key) ? item.key.value : item.key);
          collect(item.value, path ? `${path}.${key}` : key);
        }
      } else if (isSeq(value) && value.items.length) {
        value.items.forEach((item, index) => collect(item, `${path}[${index}]`));
      } else {
        rows.push([
          path,
          isScalar(value)
            ? String(value.value ?? 'null')
            : isMap(value)
              ? '{}'
              : isSeq(value)
                ? '[]'
                : String(value ?? 'null'),
        ]);
      }
    };
    collect(document.contents, '');

    const table: Table = {
      type: 'table',
      children: [['属性', '值'], ...rows].map((row) => ({
        type: 'tableRow',
        children: row.map((value): TableCell => ({
          type: 'tableCell',
          children: value
            .split('\n')
            .flatMap((line, index) =>
              index === 0
                ? [{ type: 'text', value: line }]
                : [{ type: 'break' }, { type: 'text', value: line }],
            ),
        })),
      })),
    };
    tree.children[0] = table;
  };
}

const previewRemarkPlugins = [
  ...Object.values(defaultRemarkPlugins),
  remarkFrontmatter,
  remarkFrontmatterTable,
  remarkAlerts,
];

const components = { ...chatComponents, 'note-link': NoteLink, blockquote: PreviewQuote };
const sanitize = defaultRehypePlugins.sanitize!;
const previewSanitize: typeof sanitize = Array.isArray(sanitize)
  ? [
      sanitize[0],
      {
        ...sanitize[1],
        attributes: {
          ...sanitize[1].attributes,
          blockquote: [...sanitize[1].attributes.blockquote, 'dataAlert'],
        },
        protocols: { ...sanitize[1].protocols, href: [...sanitize[1].protocols.href, 'file'] },
      },
    ]
  : sanitize;

type MarkdownNode = {
  type: string;
  tagName?: string;
  properties?: { src?: unknown; href?: string; dataTarget?: string };
  children?: MarkdownNode[];
};

function resolveNoteResources({ entryId }: { entryId: string }) {
  const visit = (node: MarkdownNode) => {
    const src = node.properties?.src;
    if (node.tagName === 'img' && typeof src === 'string' && isRelativeAssetPath(src))
      node.properties!.src = noteAssetUrl(entryId, decodeAssetPath(src));
    const href = node.properties?.href;
    if (
      node.tagName === 'a' &&
      href &&
      !href.startsWith('//') &&
      (!/^[a-z][a-z0-9+.-]*:/i.test(href) || /^file:/i.test(href))
    ) {
      node.tagName = 'note-link';
      node.properties!.dataTarget = href;
      delete node.properties!.href;
    }
    node.children?.forEach(visit);
  };
  return visit;
}

export function MarkdownPreview({
  entryId,
  value,
  scroll,
  onScroll,
  previewRef,
  headingRequest,
  onHeadingHandled,
  onOpenFile,
  plugins,
  controls,
}: {
  entryId: string;
  value: string;
  scroll: number;
  previewRef?: RefObject<HTMLDivElement | null>;
  headingRequest?: { fragment: string } | null;
  onHeadingHandled?: () => void;
  onOpenFile?: (path: string, fragment?: string) => Promise<void>;
  onScroll: (top: number) => void;
  plugins?: ComponentProps<typeof ChatMarkdown>['plugins'];
  controls?: ComponentProps<typeof ChatMarkdown>['controls'];
}) {
  const ownRef = useRef<HTMLDivElement>(null);
  const host = previewRef ?? ownRef;
  const rehypePlugins: ComponentProps<typeof ChatMarkdown>['rehypePlugins'] = useMemo(
    () => [
      defaultRehypePlugins.raw!,
      previewSanitize,
      [resolveNoteResources, { entryId }],
      defaultRehypePlugins.harden!,
    ],
    [entryId],
  );
  useLayoutEffect(() => {
    if (host.current) host.current.scrollTop = scroll;
  }, []);

  useLayoutEffect(() => {
    if (!headingRequest || !host.current) return;
    jumpToHeading(host.current, headingRequest.fragment);
    onScroll(host.current.scrollTop);
    onHeadingHandled?.();
  }, [headingRequest]);

  const follow = async (target: string) => {
    try {
      const hash = target.indexOf('#');
      const path = (hash < 0 ? target : target.slice(0, hash)).split('?')[0]!;
      const fragment = hash < 0 ? undefined : decodeURIComponent(target.slice(hash + 1));
      if (path) await onOpenFile?.(path, fragment);
      else if (host.current) jumpToHeading(host.current, fragment ?? '');
    } catch (cause) {
      showToast({ variant: 'error', title: '无法打开文档链接', description: errorText(cause) });
    }
  };

  return (
    <div
      ref={host}
      role="region"
      aria-label="Markdown 阅读预览"
      tabIndex={0}
      className="min-h-0 min-w-0 flex-1 overflow-auto p-6"
      onScroll={(event) => onScroll(event.currentTarget.scrollTop)}
    >
      <LinkContext value={controls === false ? null : follow}>
        <ChatMarkdown
          components={components}
          remarkPlugins={previewRemarkPlugins}
          key={entryId}
          className="mx-auto max-w-[60rem] break-words text-sm leading-7 text-ink [&_h1]:mt-0 [&_h1]:mb-6 [&_h1]:text-2xl [&_h2]:mt-8 [&_h2]:mb-3 [&_h2]:text-xl [&_h3]:mt-6 [&_h3]:text-lg [&_img]:max-w-full [&_table]:text-sm"
          rehypePlugins={rehypePlugins}
          plugins={plugins}
          controls={controls}
        >
          {value}
        </ChatMarkdown>
      </LinkContext>
    </div>
  );
}
