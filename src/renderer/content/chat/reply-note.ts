export interface ReplyNote {
  title: string;
  at?: number;
  selection?: string;
}

export function replyNoteName(reply: ReplyNote) {
  const title = reply.title
    .replace(/[<>:"/\\|?*\s]+/g, ' ')
    .trim()
    .slice(0, 44);
  const time =
    reply.at === undefined
      ? ''
      : new Date(reply.at).toLocaleTimeString('zh-CN', { hour12: false }).replaceAll(':', '');
  return [title || '对话', '随记', time].filter(Boolean).join(' - ') + '.md';
}

export function replyNoteMarkdown(
  reply: ReplyNote,
  content: string,
  excerpt: boolean,
  comment: string,
) {
  const title = reply.title.replace(/\s+/g, ' ').replace(/[\\`<>[\]*_]/g, '\\$&');
  const time =
    reply.at === undefined
      ? ''
      : ' · ' + new Date(reply.at).toLocaleString('zh-CN', { hour12: false });
  const selected = excerpt && reply.selection;
  const body = selected
    ? selected
        .split(/\r?\n/)
        .map((line) => '> ' + line.replace(/[\\`<>[\]*_]/g, '\\$&'))
        .join('\n')
    : content;
  const source = '> ' + (selected ? '摘录自' : '来自') + ' Uni 对话「' + title + '」' + time;
  return (
    [source, body, comment.trim() && '## 我的评注\n\n' + comment.trim()]
      .filter(Boolean)
      .join('\n\n') + '\n'
  );
}
