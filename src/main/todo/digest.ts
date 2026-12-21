import { digestHtml, emptyDigestTitle } from './digest-template';
import { localProgress } from './local-progress';
import { canvasOwner, refreshTodos } from './index';
import { loadMailCredentials } from '../credentials';
import { getDatabase } from '../database';
import { sendMessage } from '../mail/api';
import type { TodoItem } from '../../shared/todo';

const local = (ms: number) => new Date(ms + 8 * 3600000).toISOString();
let busy = false;
let retryAt = 0;

export function upcoming(items: TodoItem[], now: number) {
  return items
    .filter((item) => {
      const left = Date.parse(item.dueAt ?? '') - now;
      return (
        item.source === 'canvas' &&
        left > 0 &&
        left <= 48 * 3600000 &&
        ['pending', 'resubmit'].includes(item.status)
      );
    })
    .sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!));
}

export async function checkDigest(manual: boolean | 'test' | 'preview' = false) {
  const now = Date.now();
  const stamp = local(now);
  if (busy || now < retryAt || (!manual && stamp.slice(11, 13) < '10')) return;
  const owner = canvasOwner();
  if (!owner) return;
  const day = stamp.slice(0, 10);
  const key = 'canvas-mail:' + owner;
  const db = getDatabase();
  const done = () =>
    db
      .prepare('SELECT 1 FROM workspace_settings WHERE key=? AND value=?')
      .get(key, JSON.stringify(day));
  if (manual !== 'test' && manual !== 'preview' && done()) return;
  busy = true;
  retryAt = now + 15 * 60000;
  try {
    const address = loadMailCredentials()?.address;
    if (!address) return;
    const state = await refreshTodos();
    const current = Date.now();
    if (
      !state.connected ||
      owner !== canvasOwner() ||
      local(current).slice(0, 10) !== day ||
      (manual !== 'test' && manual !== 'preview' && done())
    )
      return;
    const fresh = state.items.filter((i) =>
      state.canvasCourses?.some((c) => c.id === i.courseId && !c.error),
    );
    const items = upcoming(fresh, current);
    const incomplete =
      Boolean(state.error) ||
      !state.canvasCourses?.length ||
      state.canvasCourses.some((c) => Boolean(c.error)) ||
      fresh.some(
        (i) =>
          i.status === 'unknown' &&
          Date.parse(i.dueAt ?? '') > current &&
          Date.parse(i.dueAt ?? '') <= current + 48 * 3600000,
      );

    if (loadMailCredentials()?.address !== address) return;
    const progress = items.length ? localProgress(items) : new Map<string, string>();
    const text = [
      '未来 48 小时截止的 Canvas 作业（北京时间）',
      ...(items.length ? [] : [emptyDigestTitle(incomplete)]),
      ...items.map((i) =>
        [
          local(Date.parse(i.dueAt!)).slice(5, 16).replace('T', ' '),
          i.status === 'resubmit' ? 'Canvas 需重交，请先检查修改要求' : 'Canvas 未提交',
          i.courseName,
          i.title,
          '\n本地进度：' + (progress.get(i.id) ?? '暂时无法核对本地目录') + '\n',
          `https://oc.sjtu.edu.cn/courses/${i.courseId}/assignments/${i.assignmentId}`,
        ].join('  '),
      ),
      incomplete ? '部分课程或提交状态未能核实，请在 Uni 中查看。' : '',
    ].join('\n\n');
    const html = digestHtml(items, progress, current, Boolean(incomplete));
    if (manual === 'preview')
      return {
        pending: items.length,
        local: progress.size,
        links: html.split('href=').length - 1,
      };
    const result = await sendMessage({
      to: [address],
      subject:
        (manual === 'test' ? '【测试】' : '') +
        (items.length
          ? `Uni ｜未来 48 小时有 ${items.length} 项 Canvas 作业待提交`
          : `Uni ｜未来 48 小时 · ${emptyDigestTitle(incomplete)}`),
      text,
      html,
      attachmentIds: [],
      inlineImageIds: [],
    });
    if (!result.ok) throw new Error('提醒邮件未发送');

    if (manual === 'test') return;
    db.prepare('INSERT OR REPLACE INTO workspace_settings(key,value) VALUES (?,?)').run(
      key,
      JSON.stringify(day),
    );
  } finally {
    busy = false;
  }
}
