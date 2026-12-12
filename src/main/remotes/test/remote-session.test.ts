// 远程会话的接线验证（不需要真实主机，也不发任何模型请求）：
// 以远端 POSIX 路径作 cwd 创建 Pi 会话要能成功，并且七个工具名下的生效定义必须是
// Dela 注入的远程版本——若同名覆盖失效，模型会拿远端路径调用 Pi 内置工具，
// 在 Windows 上就会写到 E:\root\... 这类本地盘上，后果是静默改错文件。
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as resolveLocal } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.root, isPackaged: false } }));

import { openPiSession, refreshRemoteResources } from '../../agent/pi';
import { remoteTools } from '../operations';
import type { StoredLlmProvider } from '../../credentials';

const remotePath = '/root/proj';
const provider: StoredLlmProvider = {
  id: '11111111-1111-4111-8111-111111111111',
  name: '测试',
  baseUrl: 'https://example.invalid/v1',
  apiKey: 'test',
  model: 'test-model',
  models: ['test-model'],
  presetId: null,
};

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'dela-remote-session-'));
});
afterEach(() => rmSync(state.root, { force: true, recursive: true }));

describe('远程会话接线', () => {
  it('cwd 用远端路径建会话，七个工具是 Dela 的远程版本且不在本地建目录', async () => {
    const session = await openPiSession({
      cwd: remotePath,
      remoteContext: async () => ({ skills: [], agentsFiles: [] }),
      provider,
      appendSystemPrompt: ['远端项目 /root/proj'],
      customTools: await remoteTools(remotePath, { host: 'root@127.0.0.1', keyPath: null }),
      shellPath: 'C:\\Program Files\\Git\\bin\\bash.exe',
      skillPaths: [],
      globalSkillDirs: [],
      disabledSkills: new Set(),
      disabledTools: [],
    });
    const tools = session.getAllTools();
    for (const name of ['read', 'write', 'edit', 'bash', 'ls', 'find', 'grep']) {
      expect(tools.find((tool) => tool.name === name)?.sourceInfo.source, name).toBe('sdk');
    }
    expect(session.getActiveToolNames()).toEqual(
      expect.arrayContaining(['read', 'write', 'edit', 'bash', 'ls', 'find', 'grep']),
    );
    expect(existsSync(resolveLocal(remotePath))).toBe(false);
    await session.dispose();
  }, 60_000);

  it('同路径两台主机上下文隔离，每轮更新与移除技能，/skill 不在本机展开', async () => {
    const cwd = state.root;
    writeFileSync(join(cwd, 'AGENTS.md'), '不相关的本地项目说明');
    const open = async (host: string, version: () => number) =>
      openPiSession({
        cwd,
        provider,
        transient: true,
        remoteContext: async () => {
          const current = version();
          const skill = (name: string) => {
            const filePath = `${cwd}/.agents/skills/${name}/SKILL.md`;
            return {
              name,
              description: `${host} 技能说明 ${current}`,
              filePath,
              baseDir: `${cwd}/.agents/skills/${name}`,
              disableModelInvocation: false,
              sourceInfo: {
                path: filePath,
                source: 'remote',
                scope: 'project',
                origin: 'top-level',
                baseDir: cwd,
              } as const,
            };
          };
          return {
            agentsFiles: [{ path: `${cwd}/AGENTS.md`, content: `${host} 版本 ${current}` }],
            skills: current === 1 ? [skill('alpha'), skill('disabled')] : [],
          };
        },
        appendSystemPrompt: [],
        customTools: await remoteTools(cwd, { host, keyPath: null }),
        shellPath: '/bin/bash',
        skillPaths: [],
        globalSkillDirs: [],
        disabledSkills: new Set(['disabled']),
        disabledTools: ['grep'],
      });
    let version = 1;
    const a = await open('server-A', () => version);
    const b = await open('server-B', () => 1);
    try {
      await Promise.all([refreshRemoteResources(a), refreshRemoteResources(b)]);
      expect(a.getActiveToolNames()).not.toContain('grep');
      expect(a.systemPrompt).not.toContain('不相关的本地项目说明');
      expect(a.systemPrompt).toContain('server-A 版本 1');
      expect(a.systemPrompt).toContain('server-A 技能说明 1');
      expect(a.resourceLoader.getSkills().skills.map((s) => s.name)).toEqual(['alpha']);
      await a.steer('/skill:alpha 修正格式');
      expect(a.getSteeringMessages()[0]).toContain('请用 read 读取远端技能');
      version = 2;
      await refreshRemoteResources(a);
      expect(a.systemPrompt).toContain('server-A 版本 2');
      expect(a.systemPrompt).not.toContain('server-A 技能说明');
      expect(a.resourceLoader.getSkills().skills).toEqual([]);
      expect(b.systemPrompt).toContain('server-B 技能说明 1');
      expect(b.systemPrompt).not.toContain('server-A');
    } finally {
      await a.dispose();
      await b.dispose();
    }
  }, 60_000);
});
