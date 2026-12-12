import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  utimes,
} from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { app } from 'electron';
import { getDatabase } from '../database';
import { createWorkspaceEntry, projectLocation, prepareStorage } from '../workspace/api';
import { storageDirectory } from '../storage';
import { readSetting, writeSetting } from '../settings/prefs';
import type { PanResult, PanProject } from '../../shared/pan';
import type { Pan, PanFile } from './api';

const cloudRoot = 'Dela/projects';
const markerSchema = z.object({
  format: z.literal('dela-project'),
  version: z.literal(2),
  uploadedAt: z.iso.datetime(),
});
const nameKey = (name: string) => name.normalize('NFC').toLowerCase();
const bindingKey = (id: string) => 'pan-project:' + id;
const snapshotKey = (id: string) => 'pan-files:' + id;
const bindingSchema = z.object({
  space: z.string(),
  name: z.string(),
  path: z.string(),
  version: z.string(),
  lastSyncedAt: z.string(),
  autoPull: z.boolean(),
});
type LocalProject = Pick<PanProject, 'name' | 'path' | 'id'>;
type Baseline = { hash: string; stamp: string };
type Snapshot = Map<string, Baseline>;
function localProjects(): LocalProject[] {
  return getDatabase()
    .prepare(
      "SELECT id, name, local_path AS path FROM workspace_entries WHERE kind='project' AND remote_id IS NULL AND local_path IS NOT NULL ORDER BY name",
    )
    .all() as LocalProject[];
}
function bindingFor(project: LocalProject) {
  const saved = readSetting(bindingKey(project.id));
  if (!saved) return null;
  try {
    const parsed = bindingSchema.parse(JSON.parse(saved));
    return parsed.name === project.name && parsed.path === project.path ? parsed : null;
  } catch {
    // 无法验证绑定时按未关联处理，不能基于损坏的记录自动覆盖文件。
    return null;
  }
}
export function syncProjects(): PanProject[] {
  return localProjects().map((project) => {
    const binding = bindingFor(project);
    return {
      ...project,
      lastSyncedAt: binding?.lastSyncedAt || null,
      autoPull: binding?.autoPull ?? false,
    };
  });
}
export function setAutoPull(id: string, enabled: boolean) {
  const project = localProjects().find((item) => item.id === id);
  const binding = project && bindingFor(project);
  if (!binding?.lastSyncedAt) throw new Error('请先手动上传或拉取一次，再设置自动拉取');
  writeSetting(bindingKey(id), JSON.stringify({ ...binding, autoPull: enabled }));
}
function readSnapshot(project: LocalProject, space: string) {
  const binding = bindingFor(project);
  if (binding && binding.space !== space)
    throw new Error('当前登录的云盘账号与原项目不一致，请切回原账号');
  const saved = binding && readSetting(snapshotKey(project.id));
  let files: Snapshot = new Map();
  if (saved) {
    try {
      files = new Map(
        z
          .array(z.tuple([z.string(), z.object({ hash: z.string(), stamp: z.string() })]))
          .parse(JSON.parse(saved)),
      );
    } catch {
      // 缺少快照时首次比较内容，同名差异保留双方原件。
    }
  }
  return { binding, files };
}
const ignoredDirectories = new Set([
  '.git',
  '.svn',
  '.hg',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  '.vite',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  '.ssh',
]);

export function excluded(path: string): boolean {
  return path.split('/').some((name) => {
    const lower = name.toLowerCase();
    return (
      ignoredDirectories.has(lower) ||
      lower.startsWith('.') ||
      lower.startsWith('~$') ||
      /\.(?:pem|key|p12|pfx)$/.test(lower) ||
      /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$/.test(lower) ||
      ['thumbs.db', 'credentials.json', 'secrets.json', 'auth.json'].includes(lower)
    );
  });
}

export function validPath(path: string): boolean {
  return (
    path.length > 0 &&
    path
      .split('/')
      .every(
        (part) =>
          part.length > 0 &&
          part !== '.' &&
          part !== '..' &&
          !/[\\<>:"|?*]/.test(part) &&
          [...part].every((character) => character.charCodeAt(0) >= 32) &&
          !/[. ]$/.test(part) &&
          !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
      )
  );
}

async function fileHash(path: string, signal: AbortSignal): Promise<string | null> {
  try {
    const stats = await lstat(path);
    if (!stats.isFile() || stats.isSymbolicLink()) throw new Error('文件路径已变为目录或符号链接');
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
    return hash.digest('hex');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function safeLocalPath(root: string, path: string, createParents = false) {
  if (!validPath(path)) throw new Error('文件名无法安全保存到本机');
  const target = resolve(root, ...path.split('/'));
  const rel = relative(resolve(root), target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('文件路径超出项目目录');
  let current = root;
  const parts = path.split('/');
  for (let index = 0; index <= parts.length; index++) {
    if (index > 0) current = join(current, parts[index - 1]!);
    let stats;
    try {
      stats = await lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (index === 0) throw new Error('本地项目目录不存在');
      if (createParents && index < parts.length) await mkdir(current);
      continue;
    }
    if (stats.isSymbolicLink() || (index < parts.length && !stats.isDirectory()))
      throw new Error('路径包含符号链接或非目录，已跳过');
  }
  return target;
}

async function validateRoot(root: string) {
  const stats = await lstat(root);
  if (stats.isSymbolicLink() || !stats.isDirectory())
    throw new Error('请选择本地项目目录，符号链接目录不参与同步');
  const resolvedRoot = await realpath(root);
  for (const privateDirectory of [
    app.getPath('userData'),
    ...['.dela', '.ssh', '.codex', '.aws', '.gnupg'].map((name) => join(app.getPath('home'), name)),
  ]) {
    const resolvedPrivate = await realpath(privateDirectory).catch(() => resolve(privateDirectory));
    for (const [parent, child] of [
      [resolvedRoot, resolvedPrivate],
      [resolvedPrivate, resolvedRoot],
    ]) {
      const suffix = relative(resolve(parent!), resolve(child!));
      if (
        !suffix ||
        (!isAbsolute(suffix) &&
          suffix !== '..' &&
          !suffix.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`))
      )
        throw new Error('项目目录包含 Uni 应用数据或配置，请选择独立的项目文件夹');
    }
  }
}
async function scanLocal(root: string, signal: AbortSignal, result: PanResult, uploading: boolean) {
  const files = new Map<string, string>();
  const names = new Set<string>();
  const walk = async (path: string) => {
    signal.throwIfAborted();
    for (const item of await readdir(join(root, path), { withFileTypes: true })) {
      const key = path ? `${path}/${item.name}` : item.name;
      if (excluded(key) || item.isSymbolicLink()) {
        result.skipped++;
        continue;
      }
      if (!validPath(key)) {
        if (uploading) result.issues.push(`${key}：文件名不适合跨设备同步`);
        result.skipped++;
        continue;
      }
      const folded = nameKey(key);
      if (names.has(folded)) throw new Error('本机项目包含大小写或 Unicode 重名文件，请先整理');
      names.add(folded);
      if (item.isDirectory()) await walk(key);
      else if (item.isFile()) files.set(folded, key);
    }
  };
  await walk('');
  return files;
}

async function scanRemote(client: Pan, root: string, result: PanResult) {
  const files = new Map<string, { path: string; metadata: PanFile }>();
  const names = new Set<string>();
  const walk = async (path: string) => {
    for (const item of await client.list(path ? `${root}/${path}` : root)) {
      if (!item.name || item.name.includes('/') || !validPath(item.name))
        throw new Error('云盘项目包含不支持的文件名');
      const key = path ? `${path}/${item.name}` : item.name;
      if (excluded(key)) {
        result.skipped++;
        continue;
      }
      const folded = key.normalize('NFC').toLowerCase();
      if (names.has(folded))
        throw new Error('云盘项目包含大小写或 Unicode 重名文件，请先在云盘整理');
      names.add(folded);
      if (item.type === 'dir') await walk(key);
      else files.set(folded, { path: key, metadata: item });
    }
  };
  await walk('');
  return files;
}

function remoteStamp(item: PanFile) {
  if (!item.crc64 && !item.modificationTime && !item.localModificationTime) return '';
  return JSON.stringify([
    item.localModificationTime,
    item.modificationTime,
    item.creationTime,
    item.crc64,
    item.size,
  ]);
}

// 目录列表与单文件详情的可选字段可能不同，只比较双方都返回的元数据。
function sameStamp(a: string, b: string | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  const previous = JSON.parse(a) as (string | null)[];
  const current = JSON.parse(b) as (string | null)[];
  let comparable = false;
  for (let i = 0; i < previous.length; i++) {
    if (previous[i] == null || current[i] == null) continue;
    if (previous[i] !== current[i]) return false;
    if (i === 0 || i === 1 || i === 3) comparable = true;
  }
  return comparable;
}

export async function syncProjectFiles(
  client: Pan,
  root: string,
  cloudDirectory: string,
  direction: 'upload' | 'pull',
  signal: AbortSignal,
  result: PanResult,
  progress: (message: string) => void,
  baseline: Snapshot = new Map(),
) {
  await validateRoot(root);
  const remoteRoot = `${cloudRoot}/${cloudDirectory}/files`;
  progress(`扫描 ${basename(root)}`);
  const remote = await scanRemote(client, remoteRoot, result);
  if (direction === 'pull' && remote.size === 0) return;
  const local = await scanLocal(root, signal, result, direction === 'upload');
  const prepared = new Set<string>();
  for (const key of direction === 'upload' ? local.keys() : remote.keys()) {
    signal.throwIfAborted();
    const localPath = local.get(key);
    const cloudFile = remote.get(key);
    const path = localPath ?? cloudFile!.path;
    const remotePath = `${remoteRoot}/${cloudFile?.path ?? path}`;
    const prior = baseline.get(key);
    try {
      const stamp = cloudFile ? remoteStamp(cloudFile.metadata) : null;
      if (direction === 'pull' && localPath && stamp && prior && sameStamp(prior.stamp, stamp)) {
        result.skipped++;
        continue;
      }
      progress(`${direction === 'upload' ? '上传' : '拉取'} ${basename(root)} / ${path}`);
      const target = await safeLocalPath(root, path, direction === 'pull');
      const before = await fileHash(target, signal);
      if (direction === 'upload') {
        if (!before) throw new Error('本机文件已移动，请重试');
        if (cloudFile) {
          if (!prior || !stamp || !sameStamp(prior.stamp, stamp)) {
            // 首次上传中断可能遗留文件，只有逐字节一致才允许补登记。
            const staged = join(dirname(target), `.dela-cloud-${randomUUID()}.tmp`);
            try {
              const remoteHash = await client.download(remotePath, staged);
              if (remoteHash !== before)
                throw new Error('云端已有不同版本，请先拉取。若项目未登记，请先在云盘检查同名文件');
              baseline.set(key, { hash: before, stamp: stamp! });
              result.skipped++;
              continue;
            } finally {
              await rm(staged, { force: true });
            }
          }
          if (before === prior.hash) {
            result.skipped++;
            continue;
          }
          // 老版本接口可能只有秒级修改时间。覆盖前核对旧正文，避免时间戳碰撞。
          if (!cloudFile.metadata.crc64) {
            const staged = join(dirname(target), `.dela-cloud-${randomUUID()}.tmp`);
            try {
              const remoteHash = await client.download(remotePath, staged);
              if (remoteHash !== prior.hash) {
                // 下次拉取必须重新比较，不能再信任这个时间戳。
                baseline.set(key, { ...prior, stamp: '' });
                throw new Error('版本冲突，云端正文已改变，请先拉取');
              }
            } finally {
              await rm(staged, { force: true });
            }
          }
        }
        let directory = remoteRoot;
        for (const part of path.split('/').slice(0, -1)) {
          directory += '/' + part;
          if (!prepared.has(directory)) {
            await client.mkdir(directory);
            prepared.add(directory);
          }
        }
        const verifyRemote = cloudFile
          ? async () => {
              const latest = await client.info(remotePath);
              if (!latest || !sameStamp(remoteStamp(latest), stamp))
                throw new Error('云端文件已变化，请重新拉取');
            }
          : undefined;
        await verifyRemote?.();
        await safeLocalPath(root, path);
        await client.upload(remotePath, target, before, !!cloudFile, verifyRemote);
        result.uploaded++;
        const stored = await client.info(remotePath);
        if (!stored || stored.type !== 'file')
          throw new Error('文件已上传，未能核对远端版本，请拉取');
        baseline.set(key, { hash: before, stamp: remoteStamp(stored) });
        continue;
      }
      const staged = join(dirname(target), `.dela-cloud-${randomUUID()}.tmp`);
      try {
        const hash = await client.download(remotePath, staged);
        const latest = await client.info(remotePath);
        if (!latest || !sameStamp(remoteStamp(latest), stamp))
          throw new Error('下载期间云端文件已更新，请重新拉取');
        if (latest.size && Number(latest.size) !== (await lstat(staged)).size)
          throw new Error('下载不完整，已保留本机文件，请重新拉取');
        await safeLocalPath(root, path);
        if ((await fileHash(target, signal)) !== before)
          throw new Error('下载期间本机有修改，已保留本机文件');
        signal.throwIfAborted();
        if (before === hash || (before && prior?.hash === hash)) {
          result.skipped++;
        } else {
          if (before && before !== prior?.hash)
            throw new Error('版本冲突，已保留两端原件。请先将本机文件改名备份，再拉取并合并');
          const metadata = cloudFile!.metadata;
          const modifiedAt = Date.parse(
            metadata.localModificationTime ??
              metadata.modificationTime ??
              metadata.creationTime ??
              '',
          );
          if (Number.isFinite(modifiedAt)) await utimes(staged, new Date(), new Date(modifiedAt));
          signal.throwIfAborted();
          await rename(staged, target);
          result.downloaded++;
        }
        baseline.set(key, { hash, stamp: stamp! });
      } finally {
        await rm(staged, { force: true });
      }
    } catch (error) {
      if (signal.aborted || (error instanceof Error && [401, 403].includes(Number(error.cause))))
        throw error;
      result.issues.push(
        `${basename(root)}/${path}：${error instanceof Error ? error.message : '同步失败'}`,
      );
    }
  }
}

async function initializeMarker(
  client: Pan,
  root: string,
  signal: AbortSignal,
  result: PanResult,
  progress: (message: string) => void,
) {
  const path = root + '/project.json';
  const existing = await client.info(path);
  let expected: string | undefined;
  if (!existing) {
    progress('创建空云端项目');
    const previous = await client.info(root);
    if (previous) {
      if (previous.type !== 'dir') throw new Error('云盘中存在同名文件，请先改名');
      const entries = await client.list(root);
      if (
        entries.some((entry) => entry.name !== 'files' || entry.type !== 'dir') ||
        (entries.length > 0 && (await client.list(root + '/files')).length > 0)
      )
        throw new Error('云盘同名目录已有内容但未登记，已保留原件。请先检查云端目录。');
    }
    for (const dir of ['Dela', cloudRoot, root, root + '/files']) {
      signal.throwIfAborted();
      if (!(await client.info(dir))) await client.mkdir(dir);
    }
    const bytes = Buffer.from(
      JSON.stringify({ format: 'dela-project', version: 2, uploadedAt: new Date().toISOString() }),
    );
    expected = createHash('sha256').update(bytes).digest('hex');
    signal.throwIfAborted();
    await client.upload(path, bytes, expected, false);
  } else if (existing.type !== 'file') throw new Error('云端项目登记文件无效，请检查 project.json');
  signal.throwIfAborted();
  progress('下载并核对云端登记文件');
  const scratch = await mkdtemp(join(tmpdir(), 'uni-pan-'));
  try {
    const file = join(scratch, 'project.json');
    const digest = await client.download(path, file);
    signal.throwIfAborted();
    if ((await lstat(file)).size > 64 * 1024)
      throw new Error('云端项目登记文件过大，未开启自动拉取');
    const bytes = await readFile(file);
    if (
      (expected && digest !== expected) ||
      createHash('sha256').update(bytes).digest('hex') !== digest
    )
      throw new Error('云端登记文件哈希校验未通过，请重试');
    let marker: z.infer<typeof markerSchema>;
    try {
      marker = markerSchema.parse(JSON.parse(bytes.toString('utf8')));
    } catch {
      throw new Error('云端项目登记文件无效，已保留原件，请检查 project.json');
    }
    result.registration = existing ? 'existing' : 'created';
    return marker;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
async function syncOne(
  client: Pan,
  project: LocalProject,
  cloudName: string,
  action: NonNullable<PanResult['direction']>,
  signal: AbortSignal,
  result: PanResult,
  progress: (message: string) => void,
) {
  const { binding, files } = readSnapshot(project, client.spaceKey);
  const root = `${cloudRoot}/${cloudName}`;
  const markerPath = `${root}/project.json`;
  const direction = action === 'initialize' ? 'pull' : action;
  if (action === 'initialize') await validateRoot(project.path);
  const marker =
    action === 'initialize'
      ? await initializeMarker(client, root, signal, result, progress)
      : (await client.info(markerPath))
        ? markerSchema.parse(await client.readJson(markerPath))
        : null;
  if (direction === 'upload') {
    if (marker && binding?.version !== marker.uploadedAt)
      throw new Error('云端项目有尚未拉取的上传记录，请先拉取到本地，再上传');
    await validateRoot(project.path);
    for (const path of ['Dela', cloudRoot, root, root + '/files']) await client.mkdir(path);
  } else if (!marker)
    throw new Error('云盘中没有同名的已登记项目，可选择「仅开启自动拉取」创建空云端项目');
  const issuesBefore = result.issues.length;
  const uploadedBefore = result.uploaded;
  await syncProjectFiles(
    client,
    project.path,
    cloudName,
    direction,
    signal,
    result,
    progress,
    files,
  );
  signal.throwIfAborted();
  let version = marker?.uploadedAt ?? '';
  if (
    direction === 'upload' &&
    issuesBefore === result.issues.length &&
    (!marker || result.uploaded > uploadedBefore)
  ) {
    const verifyMarker = marker
      ? async () => {
          if (
            markerSchema.parse(await client.readJson(markerPath)).uploadedAt !== marker.uploadedAt
          )
            throw new Error('上传期间云端项目已更新，请先拉取');
        }
      : undefined;
    await verifyMarker?.();
    version = new Date(
      Math.max(Date.now(), marker ? Date.parse(marker.uploadedAt) + 1 : 0),
    ).toISOString();
    const bytes = Buffer.from(
      JSON.stringify({ format: 'dela-project', version: 2, uploadedAt: version }),
    );
    await client.upload(
      markerPath,
      bytes,
      createHash('sha256').update(bytes).digest('hex'),
      !!marker,
      verifyMarker,
    );
  }
  signal.throwIfAborted();
  const complete = issuesBefore === result.issues.length;
  const updated = {
    name: project.name,
    path: project.path,
    space: client.spaceKey,
    version: complete ? version : (binding?.version ?? ''),
    lastSyncedAt: complete ? new Date().toISOString() : (binding?.lastSyncedAt ?? ''),
    autoPull: (action === 'initialize' && complete) || (binding?.autoPull ?? false),
  };
  getDatabase().transaction(() => {
    writeSetting(bindingKey(project.id), JSON.stringify(updated));
    writeSetting(snapshotKey(project.id), JSON.stringify([...files]));
  })();
}

export async function synchronize(
  client: Pan,
  direction: NonNullable<PanResult['direction']>,
  projectId: string | undefined,
  signal: AbortSignal,
  result: PanResult,
  progress: (message: string) => void,
) {
  prepareStorage();
  const projects = localProjects();
  if (projectId) {
    const project = projects.find((p) => p.id === projectId);
    if (!project) throw new Error('只支持已登记的本地项目');
    if (project.name.includes('/') || !validPath(project.name) || excluded(project.name))
      throw new Error('项目名称不适合跨设备同步');
    if (
      direction !== 'pull' &&
      projects.some(
        (other) => other.id !== project.id && nameKey(other.name) === nameKey(project.name),
      )
    )
      throw new Error('本机有多个同名项目，请先改名再同步');
    await syncOne(client, project, project.name, direction, signal, result, progress);
    return;
  }
  if (direction !== 'pull') throw new Error('请选择要同步的项目');
  if (!(await client.info(cloudRoot))) throw new Error('云盘中没有已登记项目，请先上传');
  const dirs = (await client.list(cloudRoot)).filter(
    (item) =>
      item.type === 'dir' &&
      !item.name.includes('/') &&
      validPath(item.name) &&
      !excluded(item.name),
  );
  const names = new Set(dirs.map((item) => nameKey(item.name)));
  if (names.size !== dirs.length) throw new Error('云盘包含大小写或 Unicode 重名项目，请先整理');
  for (const { name } of dirs) {
    signal.throwIfAborted();
    try {
      const matches = projects.filter((item) => nameKey(item.name) === nameKey(name));
      if (matches.length > 1) throw new Error('本机有多个同名项目，请单独拉取');
      let project = matches[0];
      if (!project) {
        const markerPath = `${cloudRoot}/${name}/project.json`;
        if (!(await client.info(markerPath))) continue;
        markerSchema.parse(await client.readJson(markerPath));
        const destination = join(storageDirectory(), 'workspace');
        await mkdir(destination, { recursive: true });
        const target = await safeLocalPath(destination, name);
        const existing = await lstat(target).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (existing) throw new Error('本机已有同名目录，请先登记为项目');
        const created = createWorkspaceEntry({ name, parentId: null, kind: 'project' });
        const location = projectLocation(created.id);
        if (location.kind !== 'local') throw new Error('只支持拉取到本地项目');
        project = { id: created.id, name: created.name, path: location.path };
        result.imported++;
      }
      await syncOne(client, project, name, direction, signal, result, progress);
    } catch (error) {
      if (signal.aborted) throw error;
      result.issues.push(`${name}：${error instanceof Error ? error.message : '拉取失败'}`);
    }
  }
}
