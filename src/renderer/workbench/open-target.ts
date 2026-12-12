import type { TabId } from '../../shared/layout';
import { previewable, useWorkbenchLayout } from './layout-store';

/** 资料工作台保留全部课件，项目工作台允许新预览替换上一个预览。 */
export function openTarget(tabId: TabId, options: { aside?: boolean } = {}): void {
  const store = useWorkbenchLayout.getState();
  store.openTab(tabId, undefined, {
    preview: previewable(tabId) && store.projectId !== null,
    aside: options.aside,
  });
}
