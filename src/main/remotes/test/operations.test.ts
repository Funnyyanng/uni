import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => process.cwd() },
}));

const backend = vi.hoisted(() => ({ search: vi.fn(), list: vi.fn(), stat: vi.fn() }));
vi.mock('../helper', () => ({ helperSession: () => backend }));
vi.mock('../watch', () => ({ syncRemoteWatch: () => {} }));

import { remotePath, remoteGrepTool, remoteLsTool, remoteTools } from '../operations';

describe('remotePath', () => {
  it('还原被 node:path 改写过的远端路径', () => {
    // 本机实测：cwd=/root/proj 时相对路径 src/a.ts 会被解析成 E:\root\proj\src\a.ts
    expect(remotePath('E:\\root\\proj\\src\\a.ts')).toBe('/root/proj/src/a.ts');
    // 绝对路径 /tmp/x 会变成 \tmp\x
    expect(remotePath('\\tmp\\x')).toBe('/tmp/x');
    expect(remotePath('/root/proj/')).toBe('/root/proj');
    expect(remotePath('/')).toBe('/');
    expect(remotePath('//root//a')).toBe('/root/a');
  });

  it('保留 POSIX 文件名中的反斜杠', () => {
    expect(remotePath('/root/读\\我.md')).toBe('/root/读\\我.md');
  });
});

const target = { host: 'unused', keyPath: null };
const ctx = { cwd: '/srv/course/revision' } as never;

describe('远端工具', () => {
  it('远端文件工具不会把 ~ 展开为本机用户目录', async () => {
    const tools = await remoteTools('/srv/course', target);
    for (const tool of tools.filter((tool) => tool.name !== 'bash'))
      await expect(
        tool.execute('test', { path: '~/file.md' }, undefined, undefined, ctx),
      ).rejects.toThrow('远端绝对路径');
  });
  it('grep 的相对路径以工具当前工作目录为准，保持文件名中的反斜杠', async () => {
    const grep = await remoteGrepTool('/srv/course', target);
    backend.search.mockResolvedValue({ matches: [] });
    for (const [path, expected] of [
      ['@src/../课件', '/srv/course/revision/课件'],
      ['.', '/srv/course/revision'],
      ['../data', '/srv/course/data'],
      ['/tmp/a\\b', '/tmp/a\\b'],
      ['C:\\srv\\docs', '/srv/docs'],
    ]) {
      await grep.execute('g', { pattern: 'lecture', path }, undefined, undefined, ctx);
      expect(backend.search).toHaveBeenLastCalledWith(
        expect.objectContaining({ path: expected }),
        undefined,
      );
    }
  }, 60_000);

  it('ls 一次请求列出目录，不按条目请求 stat，不缓存上次状态', async () => {
    const list = await remoteLsTool('/srv/course', target);
    backend.list
      .mockResolvedValueOnce([
        { name: '实验', directory: true },
        { name: '第 1 章.md', directory: false },
      ])
      .mockResolvedValueOnce([{ name: '实验', directory: false }]);
    const run = () => list.execute('l', { path: '../资料' }, undefined, undefined, ctx);
    expect((await run()).content[0]).toEqual({
      type: 'text',
      text: expect.stringContaining('实验/'),
    });
    expect(backend.list).toHaveBeenCalledExactlyOnceWith('/srv/course/资料', undefined);
    expect((await run()).content[0]).toEqual({ type: 'text', text: '实验' });
    expect(backend.stat).not.toHaveBeenCalled();
  }, 60_000);

  it('取消后不向服务器发送请求', async () => {
    backend.search.mockClear();
    const grep = await remoteGrepTool('/srv/course', target);
    await expect(
      grep.execute('g', { pattern: 'abc' }, AbortSignal.abort(), undefined, ctx),
    ).rejects.toThrow();
    expect(backend.search).not.toHaveBeenCalled();
  });
});
