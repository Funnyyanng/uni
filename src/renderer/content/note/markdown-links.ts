import { formatByName } from '../../../shared/files';
import { useNavigationStore } from '../../navigation/view';
import { useWorkspaceStore } from '../../workspace/store';

export async function openNoteLink(entryId: string, href: string, fragment?: string) {
  const api = window.dela?.workspace;
  if (!api) throw new Error('仅桌面应用支持打开本地文件');
  const workspace = useWorkspaceStore.getState();
  const source = workspace.workspace.entries.find((entry) => entry.id === entryId);
  const path = source?.path ?? entryId;
  const windows = /^[a-z]:[\\/]/i.test(path);
  if (source?.remoteId || (!windows && !path.startsWith('/')))
    throw new Error('无法确定当前笔记的本地路径');
  const base = new URL('file:///');
  base.pathname = path.replaceAll('%', '%25');
  const url = new URL(href, base);
  if (url.protocol !== 'file:' || url.host || /%2f|%5c/i.test(url.pathname))
    throw new Error('仅支持本机文件链接');
  const target = decodeURIComponent(url.pathname);
  const entries = await api.localAncestors(
    windows ? target.replace(/^\//, '').replaceAll('/', '\\') : target,
  );
  const item = entries.at(-1);
  if (item?.kind !== 'file' || item.remoteId) throw new Error('链接没有指向本地文件');
  workspace.rememberEntries(entries);
  const format = formatByName(item.name);
  const page = format === 'pdf' && fragment?.match(/^page=([1-9]\d*)$/i);
  useNavigationStore.getState().openDocument(item.id, {
    keep: true,
    page: page ? Number(page[1]) : undefined,
    heading: format === 'markdown' ? fragment : undefined,
  });
}
