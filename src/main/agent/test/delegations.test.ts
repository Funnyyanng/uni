import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { MockOpenAiServer, mockFrames } from './mock-openai-server';

const state = vi.hoisted(() => ({ db: null as DatabaseSync | null, root: '' }));
vi.mock('../../database', () => ({ getDatabase: () => state.db }));
vi.mock('electron', () => ({
  app: { getPath: () => state.root },
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock('../../notifications/system', () => ({ isWorkspaceWindow: () => true }));
vi.mock('../../ipc', () => ({ checkWorkspaceSender: () => {} }));
import {
  delegationGroup,
  delegationLimit,
  initializeDelegations,
  listDelegations,
  stopDelegation,
} from '../delegations';
import { openPiSession, type OpenSessionInput } from '../pi';

beforeEach(() => {
  state.db = new DatabaseSync(':memory:');
  state.db.exec(
    "CREATE TABLE sessions(id TEXT PRIMARY KEY);INSERT INTO sessions VALUES ('one'),('two');CREATE TABLE workspace_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);",
  );
  initializeDelegations();
});
afterEach(() => state.db!.close());

const input = { description: '核验', prompt: '只核对结果' };
function fixture(parentId = 'one', wait = false, targetHash = 'machine-a') {
  let finish!: () => void;
  const promise = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const child = {
    messages: [
      { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: '核验结果' }] },
    ],
    prompt: vi.fn(async () => {
      if (wait) await promise;
    }),
    abort: vi.fn(async () => {
      finish();
    }),
    getSessionStats: () => ({ tokens: { total: 50 } }),
    subscribe: () => () => {},
    extensionRunner: { hasHandlers: () => false },
    dispose: vi.fn(),
  };
  const recordUsage = vi.fn();
  const group = delegationGroup({
    parentId,
    projectId: 'project',
    remote: true,
    targetHash,
    open: async () => child as unknown as AgentSession,
    recordUsage,
  });
  const run = (extra: object = {}) =>
    group.tool.execute('test', { ...input, ...extra }, undefined, undefined, {} as never);
  return { child, group, recordUsage, run };
}
it('后台结果只投递一次，实际用量和任务记录随父会话保留', async () => {
  const { group, run, recordUsage, child } = fixture();
  await run({ background: true });
  const parent = { sendCustomMessage: vi.fn() } as unknown as AgentSession;
  await group.collect(parent, () => false);
  await group.collect(parent, () => false);
  expect(parent.sendCustomMessage).toHaveBeenCalledTimes(1);
  expect(parent.sendCustomMessage).toHaveBeenCalledWith(
    expect.objectContaining({ content: expect.stringContaining('核验结果') }),
    { triggerTurn: true },
  );
  expect(recordUsage).toHaveBeenCalledTimes(1);
  expect(child.dispose).toHaveBeenCalledTimes(1);
  expect(listDelegations('one')).toMatchObject([{ status: 'completed', remote: true, tokens: 50 }]);
  const taskId = listDelegations()[0]!.id;
  await expect(fixture('two').run({ taskId })).rejects.toThrow('本会话');
  await expect(fixture('one', false, 'machine-b').run({ taskId })).rejects.toThrow('原项目已改变');
  await run({ taskId });
  expect(child.prompt.mock.calls[1]).toEqual([
    expect.stringContaining('核验结果'),
    { expandPromptTemplates: false },
  ]);
  expect(listDelegations()).toHaveLength(1);
  state.db!.exec("DELETE FROM sessions WHERE id='one'");
  expect(listDelegations()).toHaveLength(0);
});
it('并发上限覆盖全部会话，停止单项或停止主任务都会结束子任务', async () => {
  expect(delegationLimit()).toBe(4);
  state.db!.exec("INSERT INTO workspace_settings VALUES ('subagent-limit','1')");
  const { group, run, child } = fixture('one', true);
  await run({ background: true });
  await expect(fixture('two').run()).rejects.toThrow('并行上限');
  stopDelegation(listDelegations()[0]!.id);
  await group.settle();
  expect(child.abort).toHaveBeenCalled();
  expect(listDelegations()[0]?.status).toBe('stopped');
  const next = fixture('two', true);
  await next.run({ background: true });
  next.group.cancel();
  await next.group.settle();
  expect(listDelegations('two')[0]?.status).toBe('stopped');
  state.db!.exec("UPDATE workspace_settings SET value='0'");
  await expect(run()).rejects.toThrow('已关闭');
});
it('重启时只把仍在运行的子任务标为中断，不自动重新执行', async () => {
  await fixture().run();
  state.db!.exec("UPDATE agent_delegations SET data=json_set(data,'$.status','running')");
  initializeDelegations();
  expect(listDelegations()[0]?.status).toBe('interrupted');
});
it('真实 Pi 会话调用 task，子任务不继承父历史且不会递归分派，后台汇总触发下一轮', async () => {
  const server = await MockOpenAiServer.start();
  state.root = await mkdtemp(join(tmpdir(), 'uni-delegation-'));
  const base: OpenSessionInput = {
    cwd: state.root,
    provider: {
      id: 'test',
      name: 'mock',
      baseUrl: server.baseUrl,
      apiKey: 'local-only',
      models: ['mock'],
      model: 'mock',
      presetId: null,
    },
    appendSystemPrompt: [],
    customTools: [],
    shellPath: process.env.SHELL ?? 'bash',
    skillPaths: [],
    globalSkillDirs: [],
    disabledSkills: new Set(),
    disabledTools: [],
    isolatedSteps: false,
  };
  const group = delegationGroup({
    parentId: 'one',
    projectId: null,
    remote: false,
    open: async () => openPiSession({ ...base, transient: true }),
    recordUsage: vi.fn(),
  });
  const parent = await openPiSession({ ...base, customTools: [group.tool] });
  try {
    server.enqueue({
      kind: 'sse',
      frames: [
        mockFrames.toolCallDelta({
          index: 0,
          id: 'call-1',
          name: 'task',
          arguments: JSON.stringify({ ...input, background: true }),
        }),
        mockFrames.finishFrame('tool_calls'),
      ],
    });
    for (const text of ['材料已检查', '材料已检查', '已汇总'])
      server.enqueue({
        kind: 'sse',
        frames: [
          mockFrames.textDelta(text),
          mockFrames.usageFrame(100, 10),
          mockFrames.finishFrame('stop'),
        ],
      });
    await parent.prompt('PARENT_ONLY 分派给子任务');
    await group.collect(parent, () => false);
    expect(listDelegations()).toMatchObject([{ status: 'completed', result: '材料已检查' }]);
    const requests = server.requests.map(
      (r) => r.body as { tools?: { function: { name: string } }[]; messages: unknown[] },
    );
    expect(requests).toHaveLength(4);
    const child = requests.find((r) => !r.tools?.some((t) => t.function.name === 'task'));
    expect(child).toBeDefined();
    expect(JSON.stringify(child?.messages)).not.toContain('PARENT_ONLY');
    expect(JSON.stringify(requests.at(-1)!.messages)).toContain('本轮后台子任务已结束');
  } finally {
    group.cancel();
    await group.settle();
    parent.dispose();
    await server.close();
    await rm(state.root, { recursive: true, force: true, maxRetries: 10 });
  }
}, 30000);
