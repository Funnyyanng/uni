// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GroupNode } from '../../../shared/layout';
import { TabBar } from '../TabBar';
import { useWorkbenchLayout } from '../layout-store';
import { walkGroups } from '../layout-schema';
import { getCurrentTabDrag, setCurrentTabDrag, tabDragType } from '../tab-dnd';

vi.mock('../explorer-state', () => ({ ExplorerRevealButton: () => null }));
vi.mock('../registry', () => ({
  titleOf: (tab: string) => tab,
  iconOf: () => () => null,
}));

let root: Root;
let host: HTMLDivElement;
const animate = vi.fn();
const tabs = () => [...host.querySelectorAll<HTMLElement>('[role=tab]')];
const groups = () => walkGroups(useWorkbenchLayout.getState().root);
const preview = () => tabs().map((tab) => tab.style.order);
const list = () => host.querySelector<HTMLElement>('[role=tablist]')!;

function TabLists() {
  const root = useWorkbenchLayout((state) => state.root);
  return walkGroups(root).map((group) => (
    <TabBar key={group.id} group={group} showReveal={false} unfocused={false} />
  ));
}

const primary: GroupNode = {
  id: 'primary',
  type: 'group',
  active: 'note:a',
  tabs: ['note:a', 'note:b', 'terminal:c', 'note:d'],
  pinned: ['note:a'],
  preview: 'note:b',
};
function drag() {
  const data = new Map<string, string>();
  const dataTransfer = {
    types: [tabDragType],
    setData: (key: string, value: string) => data.set(key, value),
    getData: (key: string) => data.get(key),
  };
  return async (target: HTMLElement, type: string, clientX = 0) => {
    const event = Object.assign(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX }),
      { dataTransfer },
    );
    await act(async () => {
      target.dispatchEvent(event);
    });
  };
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const order = this.style.order || tabs().indexOf(this);
    return new DOMRect(this.dataset.tab ? Number(order) * 100 : 0, 0, 100, 32);
  });
  Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    value: vi.fn(),
    configurable: true,
  });
  useWorkbenchLayout.setState({ root: primary, focus: primary.id, ready: true });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<TabLists />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setCurrentTabDrag(null);
  useWorkbenchLayout.setState(useWorkbenchLayout.getInitialState());
  Reflect.deleteProperty(HTMLElement.prototype, 'animate');
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  animate.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('预览仅改变视觉排序，取消后还原布局、选中项和临时预览标签', async () => {
  const send = drag();
  await send(tabs()[1]!, 'dragstart');
  await send(list(), 'dragover', 270);
  expect(preview()).toEqual(['0', '2', '1', '3']);
  expect(animate).toHaveBeenCalledTimes(2);
  expect(groups()[0]).toEqual(primary);
  await send(tabs()[1]!, 'dragend');
  expect(preview()).toEqual(['', '', '', '']);
  expect(getCurrentTabDrag()).toBeNull();
  expect(groups()[0]).toEqual(primary);
});

it('减少动态效果时仍预览插入位置，向右放下仅越过目标标签，支持终端', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const send = drag();
  await send(tabs()[1]!, 'dragstart');
  await send(list(), 'dragover', 280);
  expect(preview()).toEqual(['0', '2', '1', '3']);
  await send(list(), 'drop', 280);
  expect(groups()[0]?.tabs).toEqual(['note:a', 'terminal:c', 'note:b', 'note:d']);
  expect(groups()[0]?.preview).toBeUndefined();
  await send(tabs()[1]!, 'dragstart');
  await send(list(), 'drop', 420);
  expect(groups()[0]?.tabs).toEqual(['note:a', 'note:b', 'note:d', 'terminal:c']);
  expect(animate).not.toHaveBeenCalled();
});

it('固定标签显示图钉，拖动时保护固定区，单击图钉解除固定', async () => {
  const send = drag();
  const pinned = tabs()[0]!;
  expect(pinned.getAttribute('aria-label')).toContain('已固定');
  await send(tabs()[3]!, 'dragstart');
  await send(list(), 'dragover', 0);
  expect(preview()).toEqual(['0', '2', '3', '1']);
  await send(list(), 'drop', 0);
  expect(groups()[0]?.tabs).toEqual(['note:a', 'note:d', 'note:b', 'terminal:c']);
  await act(async () =>
    pinned.querySelector<HTMLButtonElement>('[aria-label="取消固定标签"]')!.click(),
  );
  expect(groups()[0]?.pinned).toBeUndefined();
  expect(groups()[0]?.tabs).toHaveLength(4);
});

it('离开原组清理预览，跨分栏按目标位置放置', async () => {
  await act(async () =>
    useWorkbenchLayout.setState({
      root: {
        type: 'split',
        orientation: 'vertical',
        ratio: 0.5,
        children: [
          primary,
          { type: 'group', id: 'other', tabs: ['chat:1', 'note:z'], active: 'chat:1' },
        ],
      },
    }),
  );
  const send = drag();
  await send(tabs()[1]!, 'dragstart');
  await send(list(), 'dragover', 270);
  await send(list(), 'dragleave');
  const destination = host.querySelectorAll<HTMLElement>('[role=tablist]')[1]!;
  await send(destination, 'dragover', 90);
  expect(preview().every((order) => order === '')).toBe(true);
  await send(destination, 'drop', 90);
  expect(groups().map((group) => group.tabs)).toEqual([
    ['note:a', 'terminal:c', 'note:d'],
    ['chat:1', 'note:b', 'note:z'],
  ]);
});

it('窗口失焦也清除拖动状态', async () => {
  const send = drag();
  await send(tabs()[1]!, 'dragstart');
  await send(list(), 'dragover', 270);
  await act(async () => {
    window.dispatchEvent(new Event('blur'));
  });
  expect(preview()).toEqual(['', '', '', '']);
  expect(getCurrentTabDrag()).toBeNull();
});

it('已锁定的空分栏可以直接通过锁图标重新接收新标签', async () => {
  await act(async () =>
    useWorkbenchLayout.setState({
      root: { type: 'group', id: 'primary', tabs: [], active: null, locked: true },
    }),
  );
  const unlock = host.querySelector<HTMLButtonElement>('[aria-label="解锁标签组"]')!;
  expect(unlock).not.toBeNull();
  await act(async () => unlock.click());
  await act(async () => useWorkbenchLayout.getState().openTab('note:work'));
  expect(groups()).toHaveLength(1);
  expect(groups()[0]?.active).toBe('note:work');
  expect(host.querySelector('[aria-label="解锁标签组"]')).toBeNull();
});
