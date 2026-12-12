import { useState, type RefObject } from 'react';
import GithubSlugger, { slug } from 'github-slugger';
import { List } from 'lucide-react';
import { Popover } from 'radix-ui';
import { showToast } from '../../app/toasts';
import { Button } from '../../components/ui/button';
import { menuPanel, menuItem } from '../../components/ui/menu-styles';
import { cn } from '../../lib/utils';

const headings = 'h1,h2,h3,h4,h5,h6';

function reveal(root: HTMLElement, target: HTMLElement) {
  root.scrollTop += target.getBoundingClientRect().top - root.getBoundingClientRect().top - 24;
}

export function jumpToHeading(root: HTMLElement, fragment: string) {
  if (!fragment) {
    root.scrollTop = 0;
    return;
  }
  for (const anchor of root.querySelectorAll<HTMLElement>('[id], a[name]')) {
    if (
      anchor.id === fragment ||
      anchor.id === 'user-content-' + fragment ||
      anchor.getAttribute('name') === fragment
    )
      return reveal(root, anchor);
  }
  const slugger = new GithubSlugger();
  const target = slug(fragment);
  for (const heading of root.querySelectorAll<HTMLElement>(headings)) {
    if (slugger.slug(heading.textContent.trim()) === target) return reveal(root, heading);
  }
  showToast({ variant: 'error', title: '找不到对应章节', description: fragment });
}

export function MarkdownOutline({ previewRef }: { previewRef: RefObject<HTMLDivElement | null> }) {
  const [items, setItems] = useState<HTMLElement[]>([]);
  return (
    <Popover.Root
      onOpenChange={(open) =>
        setItems(
          open ? Array.from(previewRef.current?.querySelectorAll<HTMLElement>(headings) ?? []) : [],
        )
      }
    >
      <Popover.Trigger asChild>
        <Button size="icon-xs" variant="ghost" aria-label="笔记目录" title="笔记目录">
          <List />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className={cn(menuPanel, 'w-72 max-w-[85vw]')}
        >
          <nav aria-label="笔记目录" className="max-h-80 overflow-y-auto">
            {!items.length && <p className="p-3 text-xs text-ink-3">这篇笔记还没有标题</p>}
            {items.map((heading, index) => (
              <Popover.Close
                key={index}
                className={cn(menuItem, 'w-full hover:bg-hover')}
                style={{ paddingLeft: (Number(heading.tagName.slice(1)) - 1) * 12 + 8 }}
                onClick={() => {
                  const root = previewRef.current;
                  if (root?.contains(heading)) reveal(root, heading);
                }}
              >
                <span className={cn('truncate', heading.tagName === 'H1' && 'font-semibold')}>
                  {heading.textContent}
                </span>
              </Popover.Close>
            ))}
          </nav>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
