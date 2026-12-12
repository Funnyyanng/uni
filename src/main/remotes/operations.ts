/**
 * 远程工具：把 Pi 七个内置工具的执行端换到远端 helper。read/write/edit/bash/find 复用 Pi 的定义、
 * 只注入 operations；ls 复用单次目录请求的结果，grep 在 Pi 内固定 spawn 本地 rg，故保留其 schema 与描述、自写 execute。
 * 全部调用只走 helper：helper 不可用时工具直接报错（带原因），不退回一次性 ssh。
 * 关键约束：参数已被宿主 node:path 解析成 Windows 形态（`src/a.ts` → `E:\root\proj\src\a.ts`），
 * 每个路径都必须先过 remotePath 还原。
 */
import { posix } from 'node:path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { loadPi } from '../agent/pi';
import { helperSession, type HelperLocation, type HelperSession } from './helper';
import { notifyRemoteChange } from './events';
import { syncRemoteWatch } from './watch';
import { shellQuote, type RemoteDirEntry, type RemoteTarget } from './transport';

/** 会话入口：顺带让这个目标的 watch 流起来（每个连接各一条，互不影响）。 */
function session(target: RemoteTarget): HelperSession {
  syncRemoteWatch(target);
  return helperSession(target);
}

/** 目录清单：远端目录树每展开一层都走这里（一次 HTTP，约 30ms）。 */
export function listRemoteDirectory(target: RemoteTarget, path: string): Promise<RemoteDirEntry[]> {
  return session(target).list(path);
}

/** 远端文件的一条 stat：预览每取一块都要问一次 size/mtime。 */
export async function statRemoteFile(target: RemoteTarget, path: string): Promise<RemoteDirEntry> {
  const [stat] = await session(target).stat([path]);
  if (!stat?.exists) throw new Error(`远端文件不存在：${path}`);
  if (stat.directory) throw new Error(`这是目录，不是文件：${path}`);
  const name = path.slice(path.lastIndexOf('/') + 1);
  return { name, directory: false, size: stat.size, modifiedAt: stat.modifiedAt };
}

/** 片段读取：预览与分块下载用，只把请求的那一段拉回本地。 */
export function readRemoteRange(
  target: RemoteTarget,
  path: string,
  offset: number,
  length: number,
): Promise<Buffer> {
  return session(target).readFileRange(path, offset, length);
}

/** 整文件写入：helper 侧同目录临时文件 + rename，缺失的父目录一并建好。 */
export function writeRemoteFile(
  target: RemoteTarget,
  path: string,
  content: Buffer,
): Promise<void> {
  return session(target).writeFile(path, content);
}

/** 建一层目录：helper 没有单独的 mkdir 接口，走 exec；不加 -p，同名已存在时直接报错。 */
export async function makeRemoteDirectory(target: RemoteTarget, path: string): Promise<void> {
  const chunks: Buffer[] = [];
  const result = await session(target).exec(`mkdir -- ${shellQuote(path)}`, {
    cwd: '/',
    timeoutMs: 15_000,
    onData: (chunk) => chunks.push(chunk),
  });
  if (result.code !== 0)
    throw new Error(Buffer.concat(chunks).toString('utf8').trim() || `无法创建目录 ${path}`);
  notifyRemoteChange(parentOf(path));
}

/** 一次请求回答「存在吗、是目录吗、里面有什么」：向导的目录选择器与导入项目用。 */
export function locateRemote(target: RemoteTarget, path: string): Promise<HelperLocation> {
  return session(target).locate(path);
}

/** 远端仓库文件清单（@ 候选）：等价于 `rg --files`，limit 下推到 helper。 */
export async function remoteFileIndex(
  target: RemoteTarget,
  path: string,
  limit: number,
): Promise<string[]> {
  return (await session(target).glob(path, '**', limit)).files;
}

/** 还原 Pi 在 Windows 宿主上改写的路径，同时保留 POSIX 文件名中的反斜杠。 */
const windowsPath = (value: string) => /^(?:[a-z]:[\\/]|\\)/i.test(value);
export function remotePath(value: string): string {
  const path = windowsPath(value) ? value.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '') : value;
  return posix.resolve('/', path);
}

function toolPath(value: string | undefined, cwd: string): string {
  const path = (value || '.').replace(/^@/, '');
  return posix.resolve(remotePath(cwd), windowsPath(path) ? remotePath(path) : path);
}

const imageMime: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
};

/** 单行匹配文本上限（与 Pi 的 grep 一致）。 */
const GREP_MAX_LINE_LENGTH = 500;

/** Pi 的工具定义在参数类型上是不变的，customTools 收的却是 ToolDefinition[]：
 *  这里是纯类型收窄，运行时对象原样传递。 */
const asTool = (definition: unknown): ToolDefinition => definition as ToolDefinition;

const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';

export function remoteOperations(target: RemoteTarget) {
  const remote = () => session(target);
  const statOne = async (path: string) => (await remote().stat([path]))[0];

  const read = {
    readFile: (absolutePath: string) => remote().readFile(remotePath(absolutePath)),
    access: async (absolutePath: string) => {
      const path = remotePath(absolutePath);
      const stat = await statOne(path);
      if (!stat?.exists || !stat.readable) throw new Error(`文件不存在或不可读：${path}`);
    },
    detectImageMimeType: (absolutePath: string) => {
      const match = /\.[A-Za-z0-9]+$/.exec(remotePath(absolutePath));
      return Promise.resolve(match ? (imageMime[match[0].toLowerCase()] ?? null) : null);
    },
  };

  const write = {
    writeFile: async (absolutePath: string, content: string) => {
      const path = remotePath(absolutePath);
      await remote().writeFile(path, content);
      // 写完就通知目录树：watch 只盯展开的目录，新建的子目录要靠这一下才出现。
      notifyRemoteChange(parentOf(path));
    },
    // Pi 在 writeFile 之前会单独调一次 mkdir；helper 的写入自己就建父目录。
    mkdir: async (dir: string) => {
      void dir;
    },
  };

  const bash = {
    exec: async (
      command: string,
      cwd: string,
      options: {
        onData: (data: Buffer) => void;
        signal?: AbortSignal;
        timeout?: number;
        env?: NodeJS.ProcessEnv;
      },
    ) => {
      // 只转发 Pi 的 PI_* 会话变量：把宿主整个环境变量搬到远端既无必要，也会外泄本地信息。
      const forwarded = Object.fromEntries(
        Object.entries(options.env ?? {})
          .filter(([key]) => key.startsWith('PI_'))
          .map(([key, value]) => [key, String(value)]),
      );
      const remoteCwd = remotePath(cwd);
      const result = await remote().exec(command, {
        cwd: remoteCwd,
        signal: options.signal,
        // Pi 传进来的是秒，helper 收毫秒。
        timeoutMs: options.timeout ? options.timeout * 1000 : undefined,
        env: forwarded,
        onData: options.onData,
      });
      if (result.lost > 0)
        options.onData(Buffer.from(`\n[连接中断期间有 ${result.lost} 字节输出未能接回]\n`, 'utf8'));
      // 命令可能建了目录或改了文件（mkdir / git clone / npm install 都走 bash）：
      // 以 cwd 为界让目录树重读，命令是只读的也只是多一次很便宜的清单请求。
      notifyRemoteChange(remoteCwd);
      if (options.signal?.aborted) throw new Error('aborted');
      if (result.state === 'timeout') throw new Error(`timeout:${options.timeout ?? 120}`);
      return { exitCode: result.code };
    },
  };

  const find = {
    exists: async (absolutePath: string) =>
      Boolean((await statOne(remotePath(absolutePath)))?.exists),
    glob: async (
      pattern: string,
      searchPath: string,
      options: { ignore: string[]; limit: number },
    ) => (await remote().glob(remotePath(searchPath), pattern, options.limit)).files,
  };

  return { read, write, edit: { ...read, writeFile: write.writeFile }, bash, find };
}

/** 远端 grep：helper 的结构化搜索（有 rg 用 rg，没有用 Go 遍历），输出格式照 Pi 的 grep。
 *  Pi 的 grep 工具没有 operations 注入点，所以这里保留它的 schema 与描述、只换 execute。 */
export async function remoteGrepTool(cwd: string, target: RemoteTarget): Promise<ToolDefinition> {
  const pi = await loadPi();
  const base = pi.createGrepToolDefinition(cwd);
  return {
    ...asTool(base),
    execute: async (_toolCallId, rawParams, signal, _update, ctx) => {
      signal?.throwIfAborted();
      const params = rawParams as {
        pattern: string;
        path?: string;
        glob?: string;
        ignoreCase?: boolean;
        literal?: boolean;
        context?: number;
        limit?: number;
      };
      const result = await session(target).search(
        {
          path: toolPath(params.path, ctx?.cwd || cwd),
          pattern: params.pattern,
          glob: params.glob,
          ignoreCase: params.ignoreCase,
          literal: params.literal,
          context: params.context ? Math.max(1, Math.min(params.context, 20)) : 0,
          limit: Math.min(Math.max(params.limit ?? 100, 1), 500),
        },
        signal,
      );
      if (!result.matches.length)
        return {
          content: [{ type: 'text' as const, text: 'No matches found' }],
          details: undefined,
        };
      const output: string[] = [];
      let previous: { path: string; line: number } | null = null;
      for (const match of result.matches) {
        const before = (match.context ?? []).filter((line) => line.line < match.line);
        const after = (match.context ?? []).filter((line) => line.line > match.line);
        const first = before[0]?.line ?? match.line;
        // 与 rg 的分组一致：同一文件里不相邻的两段之间用 -- 隔开。
        if (previous && (previous.path !== match.path || first > previous.line + 1))
          output.push('--');
        for (const line of before) output.push(`${match.path}-${line.line}- ${line.text}`);
        output.push(
          `${match.path}:${match.line}: ${pi.truncateLine(match.text, GREP_MAX_LINE_LENGTH).text}`,
        );
        for (const line of after) output.push(`${match.path}-${line.line}- ${line.text}`);
        previous = { path: match.path, line: after.at(-1)?.line ?? match.line };
      }
      const truncated = pi.truncateHead(output.join('\n'), {
        maxLines: pi.DEFAULT_MAX_LINES,
        maxBytes: pi.DEFAULT_MAX_BYTES,
      });
      const cut = truncated.truncated || result.truncated;
      const text = cut ? `${truncated.content}\n\n[输出已截断]` : truncated.content;
      return { content: [{ type: 'text' as const, text }], details: undefined };
    },
  };
}

/** 七个工具的远程版本：名字与内置完全一致，Pi 按名字覆盖内置定义。 */
export async function remoteTools(cwd: string, target: RemoteTarget): Promise<ToolDefinition[]> {
  // Pi 是纯 ESM：主进程 CJS 产物只能动态 import，不能在文件顶部静态引入。
  const pi = await loadPi();
  const operations = remoteOperations(target);
  return [
    pi.createReadToolDefinition(cwd, { operations: operations.read }),
    pi.createWriteToolDefinition(cwd, { operations: operations.write }),
    pi.createEditToolDefinition(cwd, { operations: operations.edit }),
    pi.createBashToolDefinition(cwd, { operations: operations.bash }),
    await remoteLsTool(cwd, target),
    pi.createFindToolDefinition(cwd, { operations: operations.find }),
    await remoteGrepTool(cwd, target),
  ]
    .map(asTool)
    .map((tool): ToolDefinition => ({
      ...tool,
      async execute(id, params, signal, onUpdate, ctx) {
        // Pi 在调用自定义文件操作前会先用本机的 HOME 展开 ~。
        const path = (params as { path?: string }).path;
        if (path && /^@?~(?:\/|$)/.test(path))
          throw new Error(
            '请使用远端绝对路径或项目相对路径，不要使用 ~。可用远端 bash 查询 $HOME。',
          );
        return tool.execute(id, params, signal, onUpdate, ctx);
      },
    }));
}

export async function remoteLsTool(cwd: string, target: RemoteTarget): Promise<ToolDefinition> {
  const pi = await loadPi();
  const base = asTool(pi.createLsToolDefinition(cwd));
  return {
    ...base,
    execute: async (id, rawParams, signal, onUpdate, ctx) => {
      const params = rawParams as { path?: string; limit?: number };
      const path = toolPath(params.path, ctx?.cwd || cwd);
      signal?.throwIfAborted();
      const entries = await session(target).list(path, signal);
      const directories = new Map(entries.map((entry) => [entry.name, entry.directory]));
      const tool = pi.createLsToolDefinition(cwd, {
        operations: {
          exists: () => true,
          stat: (absolute) => ({
            isDirectory: () => {
              const normalized = remotePath(absolute);
              return (
                normalized === path ||
                directories.get(normalized.slice(normalized.lastIndexOf('/') + 1)) === true
              );
            },
          }),
          readdir: () => entries.map((entry) => entry.name),
        },
      });
      return tool.execute(id, { ...params, path }, signal, onUpdate, ctx);
    },
  };
}
