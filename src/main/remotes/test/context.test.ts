import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '', exec: vi.fn(), output: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => state.root, isPackaged: false, getAppPath: () => process.cwd() },
}));
vi.mock('../helper', () => ({
  helperSession: () => ({
    exec: state.exec,
    stat: async (paths: string[]) =>
      paths.map((path) => ({ path, exists: true, readable: true, directory: false })),
  }),
}));
vi.mock('../api', () => ({ remoteById: () => ({}), targetOf: () => ({ host: 'unused' }) }));

import { remoteResourceContext } from '../context';
import { checkedRemoteFiles } from '../job-files';

const target = { host: 'unused', keyPath: null };
const put = (path: string, content: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};
const skill = (description: string) =>
  `\uFEFF---\r\nname: alpha\r\ndescription: ${description}\r\n---\r\n\r\n留在服务器的技能正文\r\n`;

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'uni-context-'));
  state.exec
    .mockReset()
    .mockImplementation((script: string, opts: { cwd: string; onData?: (b: Buffer) => void }) => {
      const res = spawnSync('/bin/bash', ['-c', script], {
        cwd: opts.cwd,
        env: { PATH: '/usr/bin:/bin', HOME: join(state.root, 'home') },
      });
      expect(res.stderr.toString()).toBe('');
      state.output = res.stdout.toString();
      opts.onData?.(Buffer.from('welcome\n'));
      opts.onData?.(res.stdout.subarray(0, 17));
      opts.onData?.(res.stdout.subarray(17));
      return { code: res.status, lost: 0 };
    });
});
afterEach(() => rmSync(state.root, { force: true, recursive: true }));

describe('远端项目上下文', () => {
  it.skipIf(process.platform === 'win32')(
    '实际执行成果检查脚本，支持带空格和引号的文件，拒绝经过链接的路径',
    async () => {
      const root = join(state.root, "课题 A's");
      const path = "成果目录/作业 '1'.md";
      put(join(root, path), '课程报告');
      const check = (file: string) =>
        checkedRemoteFiles('test', root, [{ path: file, title: '成果' }]);
      expect((await check(path))[0]?.path).toBe(join(root, path));
      symlinkSync(join(root, path), join(root, 'linked.md'));
      symlinkSync(join(root, '成果目录'), join(root, 'linked'));
      await expect(check('linked.md')).rejects.toThrow('符号链接');
      await expect(check("linked/作业 '1'.md")).rejects.toThrow('符号链接');
    },
  );
  it.skipIf(process.platform === 'win32')(
    '执行实际探测脚本，逐次更新目录说明与技能声明，不搬运技能正文与附件',
    async () => {
      const remoteDir = join(state.root, "课程 A's");
      const primary = join(remoteDir, '.agents/skills/alpha/SKILL.md');
      put(primary, skill('项目优先'));
      put(join(remoteDir, '.agents/skills/alpha/ref/private.md'), '附件内容');
      put(join(remoteDir, '.dela/skills/legacy/SKILL.md'), skill('旧项目'));
      put(join(state.root, 'home/.dela/skills/alpha/SKILL.md'), skill('同名全局'));
      put(
        join(state.root, 'home/.agents/skills/beta/SKILL.md'),
        '---\ndescription: 用户共享\ndisable-model-invocation: true\n---\n',
      );
      put(join(remoteDir, '.agents/skills/broken/SKILL.md'), '不含声明');
      symlinkSync(join(remoteDir, '.agents/skills'), join(remoteDir, '.agents/skills/loop'));
      put(join(state.root, 'CLAUDE.md'), '父目录说明');
      put(join(remoteDir, 'AGENTS.md'), '正常说明');
      const override = join(remoteDir, 'AGENTS.override.md');
      put(override, '临时说明');
      const refresh = remoteResourceContext({ target, remoteDir });
      const initial = await refresh();
      expect(state.exec).toHaveBeenCalledTimes(1);
      expect(initial.skills).toMatchObject([
        {
          name: 'alpha',
          description: '项目优先',
          filePath: primary,
          sourceInfo: { scope: 'project' },
        },
        {
          name: 'beta',
          description: '用户共享',
          disableModelInvocation: true,
          sourceInfo: { scope: 'user' },
        },
      ]);
      expect(initial.agentsFiles.slice(-2).map((f) => f.content)).toEqual([
        '父目录说明',
        '临时说明',
      ]);
      expect(state.output).not.toContain('private.md');
      expect(
        state.output
          .split('\0')
          .map((part) => Buffer.from(part, 'base64').toString())
          .join(''),
      ).not.toContain('留在服务器的技能正文');
      rmSync(override);
      put(primary, skill('新声明'));
      const next = await refresh();
      expect(next.agentsFiles.at(-1)?.content).toBe('正常说明');
      expect(next.skills[0]?.description).toBe('新声明');
      rmSync(primary);
      expect((await refresh()).skills[0]?.description).toBe('旧项目');
    },
    60_000,
  );

  it('丢失输出或执行失败时不静默使用不完整的项目提示', async () => {
    const refresh = remoteResourceContext({ target, remoteDir: '/srv/work' });
    for (const outcome of [
      { code: 1, lost: 0 },
      { code: 0, lost: 100 },
      { code: 0, lost: 0 },
    ]) {
      state.exec.mockResolvedValueOnce(outcome);
      await expect(refresh()).rejects.toThrow('无法更新远端');
    }
  });
});
