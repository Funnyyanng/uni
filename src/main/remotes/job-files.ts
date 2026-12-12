import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { ExecutionJob } from '../../shared/jobs';
import { withinRemotePath } from '../../shared/remotes';
import { remoteById, targetOf } from './api';
import { helperSession } from './helper';
import { shellQuote, targetKey } from './transport';

/** 同一连接可以原地改主机或端口。已排队任务绑定原目标，避免重试时改错服务器。 */
export function remoteJobIdentity(remoteId: string) {
  const remote = remoteById(remoteId);
  return {
    remoteId,
    remoteLabel: remote.label,
    remoteDigest: createHash('sha256')
      .update(targetKey(targetOf(remote)))
      .digest('hex'),
  };
}

export function remoteProjectFile(directory: string, path: string) {
  const root = posix.resolve('/', directory);
  const absolute = posix.resolve(root, path);
  if (
    !path.trim() ||
    /[\0\r\n]/.test(path) ||
    absolute === root ||
    !withinRemotePath(root, absolute)
  )
    throw new Error('只能登记远程项目目录内的文件');
  return absolute;
}

export async function checkedRemoteFiles(
  remoteId: string,
  directory: string,
  files: ExecutionJob['files'],
  signal?: AbortSignal,
) {
  if (!files.length) return [];
  const normalized = files.map((file) => ({
    ...file,
    path: remoteProjectFile(directory, file.path),
  }));
  const remote = helperSession(targetOf(remoteById(remoteId)));
  const entries = await remote.stat(
    normalized.map((file) => file.path),
    signal,
  );
  for (const [index, file] of normalized.entries()) {
    const entry = entries[index];
    if (!entry?.exists || entry.directory || !entry.readable || entry.path !== file.path)
      throw new Error(`远程成果不存在或不可读取：${file.path}`);
  }
  // helper 的 stat 不暴露符号链接类型。一起检查文件类型及每级父目录，
  // 拒绝经符号链接指向项目外的文件，整个过程不下载正文。
  const paths = normalized
    .map((file) => shellQuote(posix.relative(directory, file.path)))
    .join(' ');
  const result = await remote.exec(
    `# Uni · 核验远程成果文件
set -e
cd -- ${shellQuote(directory)}
for item in ${paths}; do
  [[ -f "$item" && -r "$item" ]] || exit 1
  while :; do
    [[ ! -L "$item" ]] || exit 1
    [[ "$item" == */* ]] || break
    item="\${item%/*}"
  done
done`,
    { cwd: directory, signal, timeoutMs: 15_000 },
  );
  if (result.code !== 0)
    throw new Error('远程成果必须是项目内可读取的普通文件，路径不能经过符号链接。');
  return normalized;
}
