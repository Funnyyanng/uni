import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import { progressSchema } from '../jobs/schema';

/** SSH 会话不安装本地命令桥，进度登记直接绑定主会话身份。 */
export function remoteProgressTool(sessionId: string): ToolDefinition {
  return {
    name: 'report_job_progress',
    label: '更新远程项目任务',
    description:
      '仅在任务中心指定 jobId 时更新当前远程项目任务的 stage 和 summary。缺少信息时传 question 并停止等待补充。files 只登记已确认写入当前远端项目目录的文件，使用相对路径或远程绝对路径。',
    parameters: z.toJSONSchema(progressSchema, { io: 'input' }) as ToolDefinition['parameters'],
    async execute(_id, raw, signal) {
      signal?.throwIfAborted();
      const { reportRemoteJobProgress } = await import('../jobs');
      const saved = await reportRemoteJobProgress(sessionId, raw, signal);
      return { content: [{ type: 'text', text: JSON.stringify(saved) }], details: saved };
    },
  };
}
