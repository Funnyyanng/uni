import { mkdtemp, mkdir, readFile, writeFile, rm, lstat, utimes, symlink } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { PanResult } from '../../shared/pan';
import type { Pan, PanFile } from './api';

const workspace = vi.hoisted(() => ({
  projects: [] as { id: string; name: string; path: string }[],
  root: '',
  settings: new Map<string, string>(),
}));
vi.mock('electron', () => ({
  app: {
    getPath: (kind: string) =>
      kind === 'userData' ? join(workspace.root, 'appdata') : join(workspace.root, 'home'),
  },
}));
vi.mock('../database', () => ({
  getDatabase: () => ({
    prepare: () => ({ all: () => workspace.projects }),
    transaction: (fn: () => void) => fn,
  }),
}));
vi.mock('../storage', () => ({ storageDirectory: () => workspace.root }));
vi.mock('../workspace/api', () => ({
  prepareStorage: () => {},
  projectLocation: (id: string) => ({
    kind: 'local',
    path: workspace.projects.find((item) => item.id === id)!.path,
  }),
  createWorkspaceEntry: (input: { name: string }) => {
    const project = {
      id: crypto.randomUUID(),
      name: input.name,
      path: `${workspace.root}/${crypto.randomUUID()}`,
    };
    require('node:fs').mkdirSync(project.path);
    workspace.projects.push(project);
    return project;
  },
}));
vi.mock('../settings/prefs', () => ({
  readSetting: (key: string) => workspace.settings.get(key),
  writeSetting: (key: string, value: string) => workspace.settings.set(key, value),
}));
import {
  excluded,
  safeLocalPath,
  syncProjectFiles,
  synchronize,
  validPath,
  setAutoPull,
  syncProjects,
} from './sync';

let root: string;
let local: string;
let cloud: Map<string, Buffer>;
let directories: Set<string>;
let modified: Map<string, string>;
let client: Pan;
const directory = 'Golang Learning';
const digest = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const signal = () => new AbortController().signal;
const result = (): PanResult => ({
  uploaded: 0,
  downloaded: 0,
  imported: 0,
  skipped: 0,
  issues: [],
  cancelled: false,
  automatic: false,
  finishedAt: '',
});
const remotePath = (path: string) => `Dela/projects/${directory}/files/${path}`;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dela-pan-test-'));
  local = join(root, 'project');
  await mkdir(local);
  await mkdir(join(root, 'appdata'));
  workspace.root = root;
  workspace.projects = [];
  workspace.settings.clear();
  cloud = new Map();
  modified = new Map();
  directories = new Set();
  client = {
    spaceKey: 'test-space',
    info: async (path) => {
      const value = cloud.get(path);
      if (value)
        return {
          name: posix.basename(path),
          type: 'file',
          localModificationTime: modified.get(path) ?? time(100).toISOString(),
        };
      return directories.has(path) ? { name: posix.basename(path), type: 'dir' } : null;
    },
    list: async (path) => {
      const entries: PanFile[] = [];
      for (const directory of directories)
        if (posix.dirname(directory) === path)
          entries.push({ name: posix.basename(directory), type: 'dir' });
      for (const key of cloud.keys())
        if (posix.dirname(key) === path)
          entries.push({
            name: posix.basename(key),
            type: 'file',
            localModificationTime: modified.get(key) ?? time(100).toISOString(),
          });
      return entries;
    },
    mkdir: async (path) => {
      directories.add(path);
    },
    readJson: async (path) => JSON.parse(cloud.get(path)!.toString()) as unknown,
    download: async (path, target) => {
      const bytes = cloud.get(path)!;
      await writeFile(target, bytes, { flag: 'wx' });
      return digest(bytes);
    },
    upload: async (path, source, hash, overwrite) => {
      const bytes = typeof source === 'string' ? await readFile(source) : source;
      expect(digest(bytes)).toBe(hash);
      if (cloud.has(path) && !overwrite) throw new Error('云盘同名文件');
      cloud.set(path, bytes);
      modified.set(
        path,
        typeof source === 'string'
          ? (await lstat(source)).mtime.toISOString()
          : new Date().toISOString(),
      );
    },
  };
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const time = (age: number) => new Date(1_700_000_000_000 + age * 1000);
async function localFile(path: string, text: string, age: number) {
  const target = join(local, path);
  await writeFile(target, text);
  await utimes(target, time(age), time(age));
}
function remoteFile(path: string, text: string, age: number) {
  cloud.set(remotePath(path), Buffer.from(text));
  modified.set(remotePath(path), time(age).toISOString());
}

it.each(['upload', 'pull'] as const)(
  'keeps untracked collisions intact and only copies missing files on %s',
  async (direction) => {
    await localFile('课程.txt', 'local edit', 100);
    await localFile('local-only.txt', 'local only', 100);
    await localFile('.env', 'SECRET', 100);
    remoteFile('课程.txt', 'cloud edit', 200);
    remoteFile('cloud-only.txt', 'cloud only', 100);
    const completed = result();
    await syncProjectFiles(client, local, directory, direction, signal(), completed, () => {});
    expect(completed.issues).toHaveLength(1);
    expect(cloud.get(remotePath('课程.txt'))!.toString()).toBe('cloud edit');
    expect(await readFile(join(local, '课程.txt'), 'utf8')).toBe('local edit');
    if (direction === 'upload') {
      expect(cloud.get(remotePath('local-only.txt'))!.toString()).toBe('local only');
      expect(cloud.has(remotePath('.env'))).toBe(false);
    } else {
      expect(await readFile(join(local, 'cloud-only.txt'), 'utf8')).toBe('cloud only');
    }
    expect(await readFile(join(local, 'local-only.txt'), 'utf8')).toBe('local only');
    expect(cloud.get(remotePath('cloud-only.txt'))!.toString()).toBe('cloud only');
  },
);
it('uses project names and imports all registered projects only once', async () => {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  await localFile('main.go', 'source', 100);
  const uploaded = result();
  await synchronize(client, 'upload', project.id, signal(), uploaded, () => {});
  expect(uploaded.issues).toEqual([]);
  expect(JSON.parse(cloud.get(`Dela/projects/${directory}/project.json`)!.toString())).toEqual({
    format: 'dela-project',
    version: 2,
    uploadedAt: expect.any(String),
  });
  expect(cloud.get(remotePath('main.go'))!.toString()).toBe('source');
  remoteFile('main.go', 'cloud replacement', 200);
  await synchronize(client, 'pull', undefined, signal(), result(), () => {});
  expect(await readFile(join(local, 'main.go'), 'utf8')).toBe('cloud replacement');
  workspace.projects = [];
  const imported = result();
  await synchronize(client, 'pull', undefined, signal(), imported, () => {});
  expect(imported.issues).toEqual([]);
  expect(imported.imported).toBe(1);
  expect(workspace.projects[0]!.name).toBe(directory);
  expect(await readFile(join(workspace.projects[0]!.path, 'main.go'), 'utf8')).toBe(
    'cloud replacement',
  );
  const repeated = result();
  await synchronize(client, 'pull', undefined, signal(), repeated, () => {});
  expect(repeated.imported).toBe(0);
  expect(repeated.downloaded).toBe(0);
  expect(repeated.issues).toEqual([]);
});

it('blocks an unseen version and preserves both edits until an explicit resolution', async () => {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  await localFile('main.go', 'first upload', 100);
  await synchronize(client, 'upload', project.id, signal(), result(), () => {});
  const markerPath = `Dela/projects/${directory}/project.json`;
  const nextUpload = new Date(Date.now() + 1000).toISOString();
  cloud.set(
    markerPath,
    Buffer.from(JSON.stringify({ format: 'dela-project', version: 2, uploadedAt: nextUpload })),
  );
  remoteFile('main.go', 'another device', 200);
  await localFile('main.go', 'newest local', 300);
  await expect(
    synchronize(client, 'upload', project.id, signal(), result(), () => {}),
  ).rejects.toThrow('先拉取');
  expect(cloud.get(remotePath('main.go'))!.toString()).toBe('another device');
  const pulled = result();
  await synchronize(client, 'pull', project.id, signal(), pulled, () => {});
  expect(pulled.issues[0]).toContain('版本冲突');
  expect(await readFile(join(local, 'main.go'), 'utf8')).toBe('newest local');
  expect(cloud.get(remotePath('main.go'))!.toString()).toBe('another device');
  await localFile('main.go', 'another device', 200);
  await synchronize(client, 'pull', project.id, signal(), result(), () => {});
  await localFile('main.go', 'newest local', 300);
  const uploaded = result();
  await synchronize(client, 'upload', project.id, signal(), uploaded, () => {});
  expect(uploaded.issues).toEqual([]);
  expect(cloud.get(remotePath('main.go'))!.toString()).toBe('newest local');
  expect(JSON.parse([...workspace.settings.values()][0]!).version).not.toBe(nextUpload);
  workspace.settings.clear();
  await expect(
    synchronize(client, 'upload', project.id, signal(), result(), () => {}),
  ).rejects.toThrow('先拉取');
});

it('keeps the seen project version unchanged when pulling fails', async () => {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  await localFile('main.go', 'saved', 100);
  await synchronize(client, 'upload', project.id, signal(), result(), () => {});
  const seen = [...workspace.settings.values()][0];
  const markerPath = `Dela/projects/${directory}/project.json`;
  cloud.set(
    markerPath,
    Buffer.from(
      JSON.stringify({
        format: 'dela-project',
        version: 2,
        uploadedAt: new Date(Date.now() + 1000).toISOString(),
      }),
    ),
  );
  remoteFile('main.go', 'remote', 200);
  client.download = async (_path, target) => {
    await writeFile(target, 'partial');
    throw new Error('connection lost');
  };
  const pulled = result();
  await synchronize(client, 'pull', project.id, signal(), pulled, () => {});
  expect(pulled.issues).toHaveLength(1);
  expect([...workspace.settings.values()][0]).toBe(seen);
  expect(await readFile(join(local, 'main.go'), 'utf8')).toBe('saved');
  expect(pulled.downloaded).toBe(0);
  await expect(
    synchronize(client, 'upload', project.id, signal(), result(), () => {}),
  ).rejects.toThrow('先拉取');
});

it('preserves edits made while a download is in progress', async () => {
  await localFile('main.go', 'before', 50);
  cloud.set(remotePath('main.go'), Buffer.from('remote'));
  const download = client.download;
  client.download = async (path, target) => {
    await writeFile(join(local, 'main.go'), 'edited during transfer');
    return download(path, target);
  };
  const pulled = result();
  await syncProjectFiles(client, local, directory, 'pull', signal(), pulled, () => {});
  expect(await readFile(join(local, 'main.go'), 'utf8')).toBe('edited during transfer');
  expect(pulled.issues).toHaveLength(1);
});

it('rejects escaping paths, excludes credentials and refuses private app directories', async () => {
  for (const path of ['../outside', '/absolute', 'C:/secret', 'a\\b', 'a/../b', 'CON.txt', 'file.'])
    expect(validPath(path)).toBe(false);
  for (const path of [
    '.env',
    'src/.env.local',
    '.git/config',
    'node_modules/a.js',
    'cert.pem',
    '.ssh/config',
    '.npmrc',
  ])
    expect(excluded(path)).toBe(true);
  expect(excluded('Moments/课程笔记.md')).toBe(false);
  await expect(safeLocalPath(local, '../outside', true)).rejects.toThrow();
  await expect(
    syncProjectFiles(
      client,
      join(root, 'appdata'),
      directory,
      'upload',
      signal(),
      result(),
      () => {},
    ),
  ).rejects.toThrow('应用数据');
});

it('only enables startup pull after a manual sync and does not cross account or folder boundaries', async () => {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  expect(() => setAutoPull(project.id, true)).toThrow('先手动');
  await synchronize(client, 'upload', project.id, signal(), result(), () => {});
  expect(syncProjects()[0]?.autoPull).toBe(false);
  setAutoPull(project.id, true);
  expect(syncProjects()[0]?.autoPull).toBe(true);
  await expect(
    synchronize({ ...client, spaceKey: 'other' }, 'pull', project.id, signal(), result(), () => {}),
  ).rejects.toThrow('账号');
  project.path += '/other';
  expect(syncProjects()[0]?.autoPull).toBe(false);
});
it('skips unchanged content, protects pending local edits, and uploads only changed files', async () => {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  await localFile('notes.md', 'first', 100);
  await localFile('second.md', 'second', 100);
  await synchronize(client, 'upload', project.id, signal(), result(), () => {});
  client.upload = vi.fn(client.upload);
  client.download = vi.fn(client.download);
  await synchronize(client, 'upload', project.id, signal(), result(), () => {});
  expect(client.upload).not.toHaveBeenCalled();
  await localFile('notes.md', 'local edit', 200);
  await synchronize(client, 'pull', project.id, signal(), result(), () => {});
  expect(client.download).not.toHaveBeenCalled();
  expect(await readFile(join(local, 'notes.md'), 'utf8')).toBe('local edit');
  const updated = result();
  await synchronize(client, 'upload', project.id, signal(), updated, () => {});
  expect(updated.uploaded).toBe(1);
  expect(client.upload).toHaveBeenCalledTimes(2);
  expect(cloud.get(remotePath('notes.md'))?.toString()).toBe('local edit');
});
it('recovers the first upload interrupted before marker creation without replacing existing files', async () => {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  await localFile('ok.txt', 'uploaded', 100);
  const abort = new AbortController();
  const upload = client.upload;
  client.upload = async (...args) => {
    await upload(...args);
    abort.abort();
  };
  await expect(
    synchronize(client, 'upload', project.id, abort.signal, result(), () => {}),
  ).rejects.toThrow();
  expect(cloud.has(remotePath('ok.txt'))).toBe(true);
  expect(cloud.has(`Dela/projects/${directory}/project.json`)).toBe(false);
  client.upload = vi.fn(upload);
  const done = result();
  await synchronize(client, 'upload', project.id, signal(), done, () => {});
  expect(done.issues).toEqual([]);
  expect(done.uploaded).toBe(0);
  expect(client.upload).toHaveBeenCalledTimes(1);
  expect(cloud.has(`Dela/projects/${directory}/project.json`)).toBe(true);
});
it('does not propagate local or remote deletions and can restore either copy', async () => {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  await localFile('keep.md', 'original', 100);
  await synchronize(client, 'upload', project.id, signal(), result(), () => {});
  await rm(join(local, 'keep.md'));
  await synchronize(client, 'upload', project.id, signal(), result(), () => {});
  expect(cloud.get(remotePath('keep.md'))!.toString()).toBe('original');
  await synchronize(client, 'pull', project.id, signal(), result(), () => {});
  cloud.delete(remotePath('keep.md'));
  await synchronize(client, 'pull', project.id, signal(), result(), () => {});
  expect(await readFile(join(local, 'keep.md'), 'utf8')).toBe('original');
  await synchronize(client, 'upload', project.id, signal(), result(), () => {});
  expect(cloud.get(remotePath('keep.md'))!.toString()).toBe('original');
});
it('rejects remote changes during transfer before replacing a local file', async () => {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  await localFile('test.md', 'original', 100);
  await synchronize(client, 'upload', project.id, signal(), result(), () => {});
  remoteFile('test.md', 'second', 200);
  const download = client.download;
  client.download = async (...args) => {
    const value = await download(...args);
    remoteFile('test.md', 'third', 300);
    return value;
  };
  const done = result();
  await synchronize(client, 'pull', project.id, signal(), done, () => {});
  expect(done.issues[0]).toContain('云端文件已更新');
  expect(await readFile(join(local, 'test.md'), 'utf8')).toBe('original');
});
it('does not overwrite a remote edit that retained the original timestamp', async () => {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  await localFile('test.md', 'initial', 100);
  await synchronize(client, 'upload', project.id, signal(), result(), () => {});
  remoteFile('test.md', 'changed remotely', 100);
  await localFile('test.md', 'changed locally', 200);
  const done = result();
  await synchronize(client, 'upload', project.id, signal(), done, () => {});
  expect(done.issues[0]).toContain('版本冲突');
  expect(cloud.get(remotePath('test.md'))!.toString()).toBe('changed remotely');
  expect(await readFile(join(local, 'test.md'), 'utf8')).toBe('changed locally');
  const pulled = result();
  await synchronize(client, 'pull', project.id, signal(), pulled, () => {});
  expect(pulled.issues[0]).toContain('版本冲突');
});

it('never follows a linked folder to read or replace data outside the project', async () => {
  const secret = join(root, 'outside');
  await mkdir(secret);
  await writeFile(join(secret, 'private.md'), 'private');
  await symlink(secret, join(local, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  const push = result();
  await syncProjectFiles(client, local, directory, 'upload', signal(), push, () => {});
  expect(push.uploaded).toBe(0);
  directories.add(remotePath('linked'));
  remoteFile('linked/private.md', 'overwrite', 300);
  const pull = result();
  await syncProjectFiles(client, local, directory, 'pull', signal(), pull, () => {});
  expect(pull.issues[0]).toContain('符号链接');
  expect(await readFile(join(secret, 'private.md'), 'utf8')).toBe('private');
});
const registrationRoot = 'Dela/projects/' + directory;
const markerPath = registrationRoot + '/project.json';
function setupProject() {
  const project = { id: randomUUID(), name: directory, path: local };
  workspace.projects.push(project);
  return project.id;
}
it('registers an empty project without uploading local documents, round-trips the marker, then pulls real files', async () => {
  const id = setupProject();
  await localFile('private.pdf', 'not for upload', 100);
  if (process.platform !== 'win32') await localFile('question?.txt', 'not for upload', 100);
  const download = vi.spyOn(client, 'download');
  const upload = vi.spyOn(client, 'upload');
  const initialized = result();
  await synchronize(client, 'initialize', id, signal(), initialized, () => {});
  expect(initialized).toMatchObject({
    registration: 'created',
    uploaded: 0,
    downloaded: 0,
    issues: [],
  });
  expect([...cloud.keys()]).toEqual([markerPath]);
  expect(JSON.parse(cloud.get(markerPath)!.toString())).toEqual({
    format: 'dela-project',
    version: 2,
    uploadedAt: expect.any(String),
  });
  expect(upload).toHaveBeenCalledWith(
    markerPath,
    expect.any(Buffer),
    digest(cloud.get(markerPath)!),
    false,
  );
  expect(download).toHaveBeenCalledWith(markerPath, expect.any(String));
  await expect(lstat(download.mock.calls[0]![1])).rejects.toMatchObject({ code: 'ENOENT' });
  expect(syncProjects()[0]).toMatchObject({ autoPull: true, lastSyncedAt: expect.any(String) });
  remoteFile('new.pdf', 'incoming', 200);
  const pulled = result();
  await synchronize(client, 'pull', id, signal(), pulled, () => {});
  expect(pulled).toMatchObject({ downloaded: 1, issues: [] });
  expect(await readFile(join(local, 'new.pdf'), 'utf8')).toBe('incoming');
  expect(upload).toHaveBeenCalledOnce();
});
it('reuses a registered project without replacing its marker or clobbering local edits', async () => {
  const id = setupProject();
  await localFile('note.txt', 'my notes', 100);
  const bytes = Buffer.from(
    JSON.stringify({ format: 'dela-project', version: 2, uploadedAt: new Date().toISOString() }),
  );
  cloud.set(markerPath, bytes);
  remoteFile('note.txt', 'their notes', 200);
  const upload = vi.spyOn(client, 'upload');
  const initialized = result();
  await synchronize(client, 'initialize', id, signal(), initialized, () => {});
  expect(initialized.registration).toBe('existing');
  expect(initialized.issues[0]).toContain('版本冲突');
  expect(syncProjects()[0]?.autoPull).toBe(false);
  expect(cloud.get(markerPath)).toEqual(bytes);
  expect(await readFile(join(local, 'note.txt'), 'utf8')).toBe('my notes');
  await rm(join(local, 'note.txt'));
  await synchronize(client, 'initialize', id, signal(), result(), () => {});
  expect(await readFile(join(local, 'note.txt'), 'utf8')).toBe('their notes');
  expect(upload).not.toHaveBeenCalled();
  expect(syncProjects()[0]?.autoPull).toBe(true);
});
it('rejects nonempty unregistered folders and can retry an interrupted empty registration', async () => {
  const id = setupProject();
  directories.add(registrationRoot);
  directories.add(registrationRoot + '/files');
  remoteFile('file.md', 'untouched', 100);
  const start = () => synchronize(client, 'initialize', id, signal(), result(), () => {});
  await expect(start()).rejects.toThrow('未登记');
  expect(cloud.get(remotePath('file.md'))?.toString()).toBe('untouched');
  expect(cloud.has(markerPath)).toBe(false);
  expect(syncProjects()[0]?.autoPull).toBe(false);
  cloud.delete(remotePath('file.md'));
  await start();
  expect(syncProjects()[0]?.autoPull).toBe(true);
});
it('requires a successful marker hash check before enabling automatic pulls', async () => {
  const id = setupProject();
  const download = vi.spyOn(client, 'download').mockImplementationOnce(async (path, target) => {
    await writeFile(target, Buffer.from('truncated'));
    return digest(cloud.get(path)!);
  });
  const start = () => synchronize(client, 'initialize', id, signal(), result(), () => {});
  await expect(start()).rejects.toThrow('哈希校验');
  await expect(lstat(download.mock.calls[0]![1])).rejects.toMatchObject({ code: 'ENOENT' });
  expect(syncProjects()[0]).toMatchObject({ autoPull: false, lastSyncedAt: null });
  await start();
  expect(syncProjects()[0]?.autoPull).toBe(true);
});
