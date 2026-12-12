// 扁平标签栏：组内拖拽排序、跨组拖放、中键关闭、上下文菜单、激活滚动可见。
// 视觉：标签栏与内容区同底色，活动标签融入背景，非活动标签为淡灰块；切换不做飞入飞出。
import { memo, useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { Pin, X } from 'lucide-react';
import type { GroupNode, TabId } from '../../shared/layout';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '../components/ui/context-menu';
import { cn } from '../lib/utils';
import { useHorizontalWheel } from '../lib/use-horizontal-wheel';
import { useWorkbenchLayout } from './layout-store';
import { iconOf, titleOf } from './registry';
import { ExplorerRevealButton } from './explorer-state';
import {
  encodeTabDrag,
  getCurrentTabDrag,
  hasTabDrag,
  parseTabDrag,
  setCurrentTabDrag,
  tabDragType,
  tabMoveIndex,
} from './tab-dnd';
import { GroupToolbar } from './GroupToolbar';

export const TabBar = memo(function TabBar({
  group,
  unfocused,
  showReveal,
}: {
  group: GroupNode;
  unfocused: boolean;
  showReveal: boolean;
}) {
  const openTab = useWorkbenchLayout((s) => s.openTab);
  const closeTab = useWorkbenchLayout((s) => s.closeTab);
  const closeTabs = useWorkbenchLayout((s) => s.closeTabs);
  const moveTab = useWorkbenchLayout((s) => s.moveTab);
  const togglePin = useWorkbenchLayout((s) => s.togglePin);
  const keepTab = useWorkbenchLayout((s) => s.keepTab);
  // 标签多到溢出时接住纵向滚轮横滚（VS Code 行为），同一 ref 也用于激活标签滚入可见区。
  const listRef = useHorizontalWheel<HTMLDivElement>();
  // roving tabindex 的焦点登记：方向键把焦点移到目标标签（选中态跟随，自动激活模式）。
  const tabRefs = useRef(new Map<TabId, HTMLDivElement>());

  const [preview, setPreview] = useState<{ tabId: TabId; index: number } | null>(null);
  const previewTabs = preview ? group.tabs.filter((tab) => tab !== preview.tabId) : null;
  if (preview && group.tabs.includes(preview.tabId))
    previewTabs?.splice(preview.index, 0, preview.tabId);

  const changeTabLayout = (change: () => void) => {
    const list = listRef.current;
    if (!list) return;
    const first = new Map(
      [...tabRefs.current].map(([tab, element]) => [tab, element.getBoundingClientRect()]),
    );
    for (const element of tabRefs.current.values())
      for (const animation of element.getAnimations?.() ?? [])
        if (animation.id === 'tab-reorder') animation.cancel();
    flushSync(change);
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const last = new Map(
      [...tabRefs.current].map(([tab, element]) => [tab, element.getBoundingClientRect()]),
    );
    const style = getComputedStyle(list);
    for (const [tab, element] of tabRefs.current) {
      const before = first.get(tab);
      const after = last.get(tab)!;
      if (!before || before.left === after.left) continue;
      element.animate?.(
        [
          { transform: `translateX(${before.left - after.left}px)` },
          { transform: 'translateX(0)' },
        ],
        {
          id: 'tab-reorder',
          duration: 155,
          easing: style.getPropertyValue('--ease-out-strong').trim() || 'ease-out',
        },
      );
    }
  };

  const clearPreview = () => {
    if (preview) changeTabLayout(() => setPreview(null));
  };
  const sorting = preview !== null;
  useEffect(() => {
    if (!sorting) return;
    const finish = () => {
      changeTabLayout(() => setPreview(null));
      setCurrentTabDrag(null);
    };
    window.addEventListener('dragend', finish);
    window.addEventListener('drop', finish);
    window.addEventListener('blur', finish);
    return () => {
      window.removeEventListener('dragend', finish);
      window.removeEventListener('drop', finish);
      window.removeEventListener('blur', finish);
    };
  }, [sorting]);

  // 命中区域始终按真实顺序计算，避免让位动画反复改变命中结果。
  const insertionAt = (clientX: number) => {
    const list = listRef.current!;
    const style = getComputedStyle(list);
    const gap = parseFloat(style.columnGap) || 0;
    let left =
      list.getBoundingClientRect().left + (parseFloat(style.paddingLeft) || 0) - list.scrollLeft;
    for (const [index, tab] of group.tabs.entries()) {
      const width = tabRefs.current.get(tab)!.getBoundingClientRect().width;
      if (clientX < left + width / 2) return index;
      left += width + gap;
    }
    return group.tabs.length;
  };

  // 激活的标签滚动到可见区（VS Code 行为）：标签栏溢出时新激活的标签落在视口外毫无反馈。
  useEffect(() => {
    if (!group.active) return;
    listRef.current
      ?.querySelector('[data-active="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [group.active]);

  const setTabRef = (tab: TabId) => (element: HTMLDivElement | null) => {
    if (element) tabRefs.current.set(tab, element);
    else tabRefs.current.delete(tab);
  };

  // APG tabs 键盘模式：←/→/Home/End 移动并激活，Enter/Space 激活当前。
  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>, tab: TabId) => {
    if (event.target !== event.currentTarget) return;
    const index = group.tabs.indexOf(tab);
    let targetIndex: number;
    switch (event.key) {
      case 'ArrowLeft':
        targetIndex = (index - 1 + group.tabs.length) % group.tabs.length;
        break;
      case 'ArrowRight':
        targetIndex = (index + 1) % group.tabs.length;
        break;
      case 'Home':
        targetIndex = 0;
        break;
      case 'End':
        targetIndex = group.tabs.length - 1;
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        openTab(tab, group.id);
        return;
      default:
        return;
    }
    event.preventDefault();
    const target = group.tabs[targetIndex]!;
    openTab(target, group.id);
    tabRefs.current.get(target)?.focus();
  };

  // 标签栏自身的拖放先于组处理（排序优先于入组/分屏），两个回调都 stopPropagation。
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasTabDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    const payload = getCurrentTabDrag();
    if (payload?.fromGroup !== group.id || !group.tabs.includes(payload.tabId)) {
      clearPreview();
      return;
    }
    const index = tabMoveIndex(group, payload, insertionAt(event.clientX));
    if (preview?.tabId === payload.tabId && preview.index === index) return;
    changeTabLayout(() => setPreview({ tabId: payload.tabId, index }));
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!hasTabDrag(event.dataTransfer)) return;
    if (event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    const payload = parseTabDrag(event.dataTransfer.getData(tabDragType));
    setCurrentTabDrag(null);
    if (!payload) {
      clearPreview();
      return;
    }
    const index = tabMoveIndex(group, payload, insertionAt(event.clientX));
    changeTabLayout(() => {
      setPreview(null);
      moveTab(payload.tabId, payload.fromGroup, group.id, index);
    });
  };

  const activeTab = group.active;
  if (!group.tabs.length)
    return (
      <div className="flex h-10 shrink-0 items-center justify-end px-2">
        <GroupToolbar group={group} />
      </div>
    );

  return (
    <div className="@container flex h-10 min-w-0 shrink-0 bg-surface px-2 pt-1">
      {/* 目录折叠时的展开入口：只在最左上组的标签栏左端。 */}
      {showReveal && <ExplorerRevealButton className="mb-1 self-end" />}
      <div
        ref={listRef}
        role="tablist"
        aria-label={activeTab ? `标签页：${titleOf(activeTab)}` : '工作组标签页'}
        className={cn(
          'flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto [scrollbar-width:none]',
          preview && '[&_[role=tab]]:pointer-events-none',
        )}
        onDragOver={onDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) clearPreview();
        }}
        onDrop={onDrop}
      >
        {group.tabs.map((tab) => {
          const active = group.active === tab;
          const isPinned = group.pinned?.includes(tab) ?? false;
          const isPreview = group.preview === tab;
          const Icon = iconOf(tab);
          const title = titleOf(tab);
          return (
            <ContextMenu key={tab}>
              <ContextMenuTrigger asChild>
                {/* 整个标签外壳即 role=tab：APG 要求 tablist 只拥有 tab；关闭钮对读屏隐藏
                    （aria-hidden + 不进 Tab 序），键盘关闭走右键菜单的「关闭」项。 */}
                <div
                  aria-controls={`tabpanel-${group.id}`}
                  aria-selected={active}
                  aria-label={isPinned ? `${title}（已固定）` : title}
                  data-tab={tab}
                  data-active={active}
                  draggable
                  id={`tab-${group.id}-${tab}`}
                  ref={setTabRef(tab)}
                  role="tab"
                  tabIndex={active ? 0 : -1}
                  style={{ order: previewTabs?.indexOf(tab) }}
                  className={cn(
                    'group/tab relative flex h-8 min-w-32 max-w-56 shrink-0 select-none items-center gap-1.5 px-1.5 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-bui-accent',
                    preview?.tabId === tab && 'opacity-35',
                    active
                      ? 'rounded-t-card bg-surface text-ink'
                      : 'rounded-control bg-hover text-ink-3 hover:bg-hover-2 hover:text-ink',
                    active &&
                      'before:absolute before:inset-x-1.5 before:top-0 before:h-0.5 before:rounded-full',
                    active && (unfocused ? 'before:bg-ink/25' : 'before:bg-ink'),
                  )}
                  onClick={() => openTab(tab, group.id)}
                  // 双击预览标签转常驻（VS Code 语义）。
                  onDoubleClick={() => keepTab(tab, group.id)}
                  onKeyDown={(event) => onTabKeyDown(event, tab)}
                  onDragStart={(event) => {
                    setCurrentTabDrag({ tabId: tab, fromGroup: group.id });
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData(
                      tabDragType,
                      encodeTabDrag({ tabId: tab, fromGroup: group.id }),
                    );
                  }}
                  onDragEnd={() => {
                    clearPreview();
                    setCurrentTabDrag(null);
                  }}
                  onAuxClick={(event) => {
                    if (event.button !== 1) return;
                    // 固定标签防误触：中键不关闭（本地取向），关闭走右键菜单；但始终拦下中键自动滚动。
                    event.preventDefault();
                    if (!isPinned) closeTab(tab, group.id);
                  }}
                >
                  <Icon className="size-3.5 shrink-0 opacity-70" />
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate px-0.5 text-left text-xs',
                      isPreview && 'italic',
                      unfocused && 'opacity-55',
                    )}
                    title={isPreview ? `${title}（预览，双击保留）` : title}
                  >
                    {title}
                  </span>
                  <button
                    type="button"
                    aria-hidden={!isPinned}
                    aria-label={isPinned ? '取消固定标签' : '关闭标签'}
                    title={isPinned ? '已固定，点击取消固定' : '关闭标签'}
                    tabIndex={-1}
                    className={cn(
                      "relative grid size-5 shrink-0 place-items-center rounded-chip text-ink-3 transition-colors duration-100 hover:bg-hover-2 hover:text-ink after:absolute after:-inset-1 after:content-[''] motion-reduce:transition-none",
                      !active &&
                        !isPinned &&
                        'opacity-0 group-hover/tab:opacity-100 group-focus-within/tab:opacity-100 group-data-[state=open]/tab:opacity-100',
                    )}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (isPinned) togglePin(tab, group.id);
                      else closeTab(tab, group.id);
                    }}
                  >
                    {isPinned ? (
                      <Pin className="size-3.5 text-bui-accent-ink" />
                    ) : (
                      <X className="size-3" />
                    )}
                  </button>
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent>
                {isPreview && (
                  <ContextMenuItem onSelect={() => keepTab(tab, group.id)}>保留</ContextMenuItem>
                )}
                <ContextMenuItem onSelect={() => togglePin(tab, group.id)}>
                  {isPinned ? '取消固定' : '固定'}
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => closeTab(tab, group.id)}>关闭</ContextMenuItem>
                <ContextMenuItem onSelect={() => closeTabs(group.id, 'others', tab)}>
                  关闭其他
                </ContextMenuItem>
                {/* 锚点右侧没有未固定标签时无对象可关（固定区受保护），与 closeTabs 的空切片一致。 */}
                <ContextMenuItem
                  disabled={
                    !group.tabs
                      .slice(group.tabs.indexOf(tab) + 1)
                      .some((right) => !(group.pinned ?? []).includes(right))
                  }
                  onSelect={() => closeTabs(group.id, 'right', tab)}
                >
                  关闭右侧
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          );
        })}
      </div>
      <GroupToolbar group={group} />
    </div>
  );
});
