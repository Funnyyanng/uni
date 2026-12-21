import type { TodoItem } from '../../shared/todo';

function escape(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function emptyDigestTitle(incomplete: boolean) {
  return incomplete ? '作业状态尚未全部核实' : '暂无待提交作业';
}

export function digestHtml(
  items: TodoItem[],
  progress: Map<string, string>,
  now: number,
  incomplete: boolean,
) {
  const clock = (ms: number) => new Date(ms + 8 * 3600000).toISOString();
  const today = clock(now);
  const cards = items
    .map((item) => {
      const deadline = Date.parse(item.dueAt!);
      const date = clock(deadline);
      const day =
        date.slice(0, 10) === today.slice(0, 10)
          ? '今天'
          : date.slice(0, 10) === clock(now + 86400000).slice(0, 10)
            ? '明天'
            : '后天';
      const due =
        day + ' ' + date.slice(5, 7) + '月' + date.slice(8, 10) + '日 ' + date.slice(11, 16);
      const redo = item.status === 'resubmit';
      const detail = progress.get(item.id) ?? '本地目录暂时无法核对';
      const final = detail.startsWith('已有提交版') || detail.startsWith('已完成并复核');
      const split = detail.indexOf('（');
      const state = split < 0 ? detail : detail.slice(0, split);
      const file = split < 0 ? '' : detail.slice(split + 1, -1);
      const url =
        Number.isSafeInteger(item.courseId) && Number.isSafeInteger(item.assignmentId)
          ? `https://oc.sjtu.edu.cn/courses/${item.courseId}/assignments/${item.assignmentId}`
          : '';
      return `<tr><td style="padding:24px 0 26px;border-top:1px solid #E3E8EF;overflow-wrap:anywhere">
<div style="font-size:14px;color:#606D80;line-height:1.5">${escape(item.courseName || 'Canvas')}　<span style="display:inline-block;color:#C63825;background:#FFF0EB;border-radius:6px;font-weight:600;font-size:13px;padding:2px 8px">${redo ? '需重交' : '未提交'}</span></div>
<h2 style="font-size:21px;margin:5px 0 6px;line-height:1.42;letter-spacing:-0.4px;color:#222C3C">${escape(item.title)}</h2>
<div style="font-size:15px;line-height:1.6;color:#354359;font-weight:500">${due} 截止</div>
<div style="margin:16px 0 18px;border-left:2px solid #D7DFEB;padding-left:12px;font-size:14px;line-height:1.6;color:#455268">${redo ? '请先查看老师的修改要求。<br>' : ''}本地${final ? '' : '：'}${escape(state)}
${file ? `<div style="font-size:13px;color:#687487;word-break:break-all;margin-top:3px">${escape(file)}</div>` : ''}</div>
${url ? `<a href="${url}" style="display:inline-block;padding:12px 18px;background:#235FE5;color:#ffffff;border-radius:8px;font-size:14px;line-height:20px;font-weight:600;text-decoration:none">${redo ? '查看重交要求' : final ? '前往 Canvas 提交' : '查看 Canvas 作业'}　↗</a>` : ''}
</td></tr>`;
    })
    .join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#ffffff;color:#222C3C;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;background:#ffffff"><tr><td align="center" style="padding:28px 22px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;table-layout:fixed;text-align:left">
<tr><td style="padding-bottom:22px">
<div style="font-size:16px;color:#606D80"><b style="font-size:21px;letter-spacing:-1px;color:#222C3C">Uni</b>　作业提醒</div>
<h1 style="font-size:30px;font-weight:650;letter-spacing:-0.8px;line-height:1.3;margin:22px 0 5px;color:#1C283C">${items.length ? `${items.length} 项作业待提交` : emptyDigestTitle(incomplete)}</h1>
<div style="font-size:14px;color:#606D80">未来 48 小时截止 · 北京时间</div></td></tr>
${cards}
<tr><td style="border-top:1px solid #E3E8EF;padding-top:16px;font-size:12px;line-height:1.8;color:#687487">
${incomplete ? '部分课程或提交状态暂未核实，请在 Uni 中查看。<br>' : ''}
${today.slice(5, 16).replace('T', ' ')} 更新　·　提交状态以 Canvas 为准</td></tr></table></td></tr></table></body></html>`;
}
