import { useMemo, type ComponentProps } from 'react';
import { defaultRehypePlugins } from 'streamdown';
import { decodeAssetPath, isRelativeAssetPath, noteAssetUrl } from '../../../shared/note-files';
import { ChatMarkdown } from '../../content/chat/markdown';

type MarkdownNode = {
  tagName?: string;
  properties?: { src?: unknown };
  children?: MarkdownNode[];
};

function resolveLearningImages({ entryId }: { entryId?: string }) {
  const visit = (node: MarkdownNode) => {
    const src = node.properties?.src;
    if (node.tagName === 'img' && typeof src === 'string' && isRelativeAssetPath(src))
      node.properties!.src = entryId ? noteAssetUrl(entryId, decodeAssetPath(src)) : undefined;
    node.children?.forEach(visit);
  };
  return visit;
}

function LearningImage({
  node: _node,
  alt,
  src,
  ...props
}: ComponentProps<'img'> & { node?: unknown }) {
  if (!src) return <span className="text-xs text-ink-3">图片路径未记录：{alt || '课程图片'}</span>;
  return <img {...props} src={src} alt={alt ?? ''} className="max-w-full rounded-control" />;
}
const components = { img: LearningImage };
const courseEvidenceComponents: ComponentProps<typeof ChatMarkdown>['components'] = {
  a: ({ children }) => <>{children}</>,
  img: ({ alt }) => <span>{alt ?? ''}</span>,
};

export function LearningMarkdown({
  children,
  entryId,
  evidenceOnly = false,
}: {
  children: string;
  entryId?: string;
  evidenceOnly?: boolean;
}) {
  const rehypePlugins: ComponentProps<typeof ChatMarkdown>['rehypePlugins'] = useMemo(
    () => [
      defaultRehypePlugins.raw!,
      defaultRehypePlugins.sanitize!,
      [resolveLearningImages, { entryId }],
      defaultRehypePlugins.harden!,
    ],
    [entryId],
  );
  return (
    <ChatMarkdown
      key={entryId}
      className="min-w-0 break-words text-13 leading-7 [&_img]:max-w-full"
      rehypePlugins={rehypePlugins}
      components={evidenceOnly ? courseEvidenceComponents : components}
    >
      {children}
    </ChatMarkdown>
  );
}
