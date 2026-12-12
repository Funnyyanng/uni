// 远端上下文的真机验证。
// 需要 DELA_REMOTE_HOST（如 root@1.2.3.4），由 pnpm test:remote 运行，不在默认 pnpm test 与 CI 里。
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => state.root, isPackaged: false, getAppPath: () => process.cwd() },
}));

import { remoteResourceContext, uploadSkillToRemote } from '../context';
import { remoteOperations } from '../operations';
import { shellQuote, type RemoteTarget } from '../transport';

const skill = (name: string, description: string, body: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'dela-context-'));
});
afterEach(() => rmSync(state.root, { force: true, recursive: true }));

const target: RemoteTarget = {
  host: process.env.DELA_REMOTE_HOST!,
  keyPath: process.env.DELA_REMOTE_KEY ?? null,
};

describe('远端上下文（真机）', () => {
  const ops = remoteOperations(target);
  const root = `/tmp/dela-context-${Date.now()}`;
  const remoteDir = `${root}/nested/proj`;
  const home = `${root}/home`;
  // 仓库内两处技能 + 服务器主目录一处技能，加上祖先目录的上下文文件。
  const repoSkillFiles: [string, string][] = [
    ['.agents/skills/alpha/SKILL.md', skill('alpha', '仓库原生技能', 'ALPHA 正文')],
    ['.agents/skills/alpha/ref/note.txt', '附属文件\n'],
    ['.dela/skills/beta/SKILL.md', skill('beta', 'Dela 仓库技能', 'BETA 正文')],
  ];
  const serverSkillFile: [string, string] = [
    '.dela/skills/gamma/SKILL.md',
    skill('gamma', '服务器共享技能', 'GAMMA 正文'),
  ];

  beforeAll(async () => {
    await ops.bash.exec(`mkdir -p ${shellQuote(root)} && rm -rf ${shellQuote(root)}`, '/', {
      onData: () => {},
    });
    for (const [path, content] of repoSkillFiles) {
      await ops.write.writeFile(`${remoteDir}/${path}`, content);
    }
    await ops.write.writeFile(`${home}/${serverSkillFile[0]}`, serverSkillFile[1]);
    await ops.write.writeFile(`${remoteDir}/AGENTS.md`, '暗号：菠萝\n');
    await ops.write.writeFile(`${root}/nested/CLAUDE.md`, '祖先暗号：椰子\n');
  }, 240_000);

  afterAll(async () => {
    await ops.bash.exec(`rm -rf ${shellQuote(root)}`, '/', { onData: () => {} });
  }, 240_000);

  it('返回技能元数据及远端路径，技能正文由远端 read 按需读取', async () => {
    const context = await remoteResourceContext({ target, remoteDir, home })();
    expect(context.skills.map((item) => item.name)).toEqual(['alpha', 'beta', 'gamma']);
    expect(context.skills[0]?.filePath).toBe(`${remoteDir}/.agents/skills/alpha/SKILL.md`);
    expect((await ops.read.readFile(context.skills[0]!.filePath)).toString('utf8')).toContain(
      'ALPHA 正文',
    );
    expect(context.agentsFiles.slice(-2)).toEqual([
      { path: `${root}/nested/CLAUDE.md`, content: '祖先暗号：椰子\n' },
      { path: `${remoteDir}/AGENTS.md`, content: '暗号：菠萝\n' },
    ]);
  }, 240_000);

  it('未指定 home 时使用远端 $HOME，缺少技能目录不报错', async () => {
    const context = await remoteResourceContext({ target, remoteDir: `${root}/nested` })();
    expect(context.agentsFiles.at(-1)?.content).toBe('祖先暗号：椰子\n');
  }, 240_000);

  it('上传本地技能：逐字节一致、进 git status、同名要确认', async () => {
    const read = async (path: string) => {
      const chunks: Buffer[] = [];
      const result = await ops.bash.exec(`cat ${shellQuote(path)}`, '/', {
        onData: (chunk) => chunks.push(chunk),
      });
      expect(result.exitCode, path).toBe(0);
      return Buffer.concat(chunks);
    };
    const local = join(state.root, 'lint');
    mkdirSync(join(local, 'scripts'), { recursive: true });
    writeFileSync(join(local, 'SKILL.md'), skill('lint', '本地技能', 'LINT 正文'));
    writeFileSync(join(local, 'scripts/run.sh'), '#!/bin/sh\necho 远端执行\n');
    await ops.bash.exec(
      `rm -rf ${shellQuote(remoteDir)}/.dela/skills/lint && git -C ${shellQuote(remoteDir)} init -q`,
      '/',
      { onData: () => {} },
    );

    const uploaded = await uploadSkillToRemote({
      target,
      skillDir: local,
      name: 'lint',
      remoteDir,
      overwrite: false,
    });
    expect(uploaded).toEqual({ path: `${remoteDir}/.dela/skills/lint`, files: 2 });
    for (const file of ['SKILL.md', 'scripts/run.sh']) {
      expect(
        (await read(`${remoteDir}/.dela/skills/lint/${file}`)).equals(
          readFileSync(join(local, file)),
        ),
        file,
      ).toBe(true);
    }

    const status: Buffer[] = [];
    await ops.bash.exec(`git -C ${shellQuote(remoteDir)} status --porcelain -uall`, '/', {
      onData: (chunk) => status.push(chunk),
    });
    expect(Buffer.concat(status).toString('utf8')).toContain('.dela/skills/lint/SKILL.md');

    // 同名先拦下来（渲染端据此弹二次确认），覆盖后再传就换掉正文。
    await expect(
      uploadSkillToRemote({ target, skillDir: local, name: 'lint', remoteDir, overwrite: false }),
    ).rejects.toThrow(/^远端已存在：/);
    writeFileSync(join(local, 'SKILL.md'), skill('lint', '本地技能', '改过的正文'));
    await uploadSkillToRemote({
      target,
      skillDir: local,
      name: 'lint',
      remoteDir,
      overwrite: true,
    });
    expect((await read(`${remoteDir}/.dela/skills/lint/SKILL.md`)).toString('utf8')).toContain(
      '改过的正文',
    );
  }, 240_000);
});
