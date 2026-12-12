import { BrowserWindow, dialog, ipcMain, type WebContents } from 'electron';
import { z } from 'zod';
import type { PanResult, PanState, PanProject } from '../../shared/pan';
import { checkWorkspaceSender } from '../ipc';
import { isWorkspaceWindow } from '../notifications/system';
import { storageDirectory } from '../storage';
import { readSetting, writeSetting } from '../settings/prefs';
import { connectPan } from './api';
import { synchronize, syncProjects, setAutoPull } from './sync';

const lastResultKey = 'pan-last-result';
const periodicKey = 'pan-periodic-pull';
const halfHour = 30 * 60 * 1000;
let timer: NodeJS.Timeout | undefined;
const periodicEnabled = () => readSetting(periodicKey) === '1';
const resultSchema = z.object({
  uploaded: z.number(),
  downloaded: z.number(),
  imported: z.number(),
  skipped: z.number(),
  cancelled: z.boolean(),
  automatic: z.boolean(),
  periodic: z.boolean().optional(),
  finishedAt: z.iso.datetime(),
  issues: z.array(z.string()),
  direction: z.enum(['pull', 'upload', 'initialize']).optional(),
  registration: z.enum(['created', 'existing']).optional(),
  projectId: z.uuid().optional(),
});
function savedResult(): PanResult | null {
  const saved = readSetting(lastResultKey);
  if (!saved) return null;
  try {
    return resultSchema.parse(JSON.parse(saved));
  } catch {
    return null;
  }
}
let controller: AbortController | null = null;
let message = '';
let started = false;
let exiting = false;
let result: PanResult | null = null;

function currentState(projects = syncProjects()): PanState {
  return { projects, busy: controller !== null, periodicPull: periodicEnabled(), message, result };
}
function publish(projects?: PanProject[], paths?: string[]) {
  if (exiting) return;
  const state = currentState(projects);
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed() || !isWorkspaceWindow(window.webContents.getURL())) continue;
    window.webContents.send('pan:state', state);
    if (paths?.length) window.webContents.send('workspace:changed', paths);
  }
}

async function run(
  sender: WebContents,
  direction: NonNullable<PanResult['direction']>,
  id?: string,
  automatic = false,
  periodic = false,
) {
  if (exiting) throw new Error('应用正在退出');
  if (controller) throw new Error('已有云盘任务正在进行');
  const projects = syncProjects();
  const targets = projects.filter((item) => (automatic ? item.autoPull : item.id === id));
  const project = targets[0];
  if ((id || direction === 'upload' || automatic) && !project)
    throw new Error('没有可同步的本地项目');
  const abort = new AbortController();
  controller = abort;
  const completed: PanResult = {
    uploaded: 0,
    downloaded: 0,
    skipped: 0,
    imported: 0,
    cancelled: false,
    issues: [],
    automatic,
    periodic,
    finishedAt: '',
    direction,
    projectId: id ?? (automatic && targets.length === 1 ? project?.id : undefined),
  };
  let nextUpdate = 0;
  const progress = (next: string) => {
    message = periodic ? '定时拉取 · ' + next : next;
    if (Date.now() >= nextUpdate) {
      nextUpdate = Date.now() + 150;
      publish(projects);
    }
  };
  try {
    if (!automatic && (direction === 'upload' || !id)) {
      progress('等待确认同步范围');
      const parent = BrowserWindow.fromWebContents(sender);
      if (!parent) throw new Error('请在 Uni 窗口中操作');
      const uploading = direction === 'upload';
      const answer = await dialog.showMessageBox(parent, {
        type: 'question',
        message: uploading
          ? `将「${project!.name}」上传到交大云盘？`
          : '拉取云盘中所有已登记项目？',
        detail: uploading
          ? `本机目录  ${project!.path}\n云盘目录  Dela/projects/${project!.name}\n\n同步项目内文件，跳过隐藏项、私钥、依赖目录和符号链接。文件正文中可能包含个人信息，请先检查内容。`
          : '同名本地项目将按上次同步记录更新，未登记项目会导入 Uni 工作区。双方均有修改时将保留原件，不同步删除。',
        buttons: ['取消', uploading ? '确认上传' : '拉取全部'],
        defaultId: 0,
        cancelId: 0,
      });
      if (answer.response !== 1) {
        completed.cancelled = true;
        return completed;
      }
    }
    abort.signal.throwIfAborted();
    progress('连接交大云盘');
    const client = await connectPan(sender, abort.signal, !automatic);
    abort.signal.throwIfAborted();
    if (id) {
      const current = syncProjects().find((item) => item.id === id);
      if (!current || current.name !== project!.name || current.path !== project!.path)
        throw new Error('项目位置已改变，请重新确认同步范围');
    }
    if (automatic) {
      for (const target of targets) {
        abort.signal.throwIfAborted();
        if (!syncProjects().some((item) => item.id === target.id && item.autoPull)) continue;
        try {
          await synchronize(client, 'pull', target.id, abort.signal, completed, progress);
        } catch (cause) {
          if (abort.signal.aborted) throw cause;
          completed.issues.push(
            `${target.name}：${cause instanceof Error ? cause.message : '拉取失败'}`,
          );
        }
      }
    } else await synchronize(client, direction, id, abort.signal, completed, progress);
  } catch (cause) {
    if (abort.signal.aborted) completed.cancelled = true;
    else completed.issues.push(cause instanceof Error ? cause.message : '无法完成云盘操作');
  } finally {
    controller = null;
    message = '';
    completed.finishedAt = new Date().toISOString();
    if (!exiting) {
      // 只持久化处理结果，网络错误中可能出现的签名地址和临时凭据不进入设置与界面。
      completed.issues = completed.issues.map((issue) =>
        issue
          .replace(/https?:\/\/[^\s]+/gi, '[云盘地址]')
          .replace(
            /((?:user_token|access_token|credential|signature|confirmKey|code)=)[^&\s]+/gi,
            '$1[已隐藏]',
          ),
      );
      result = completed;
      writeSetting(lastResultKey, JSON.stringify(completed));
      const paths =
        completed.downloaded || completed.imported
          ? [storageDirectory(), ...(targets.length ? targets : projects).map((item) => item.path)]
          : [];
      publish(undefined, paths);
    }
  }
  return completed;
}

export function registerPanIpc() {
  const handle = (name: string, callback: (sender: WebContents, value: unknown) => unknown) => {
    ipcMain.handle('pan:' + name, (event, value: unknown) => {
      checkWorkspaceSender(event);
      return callback(event.sender, value);
    });
  };
  handle('get-state', () => currentState());
  handle('initialize-auto-pull', (sender, id) => run(sender, 'initialize', z.uuid().parse(id)));
  handle('upload', (sender, id) => run(sender, 'upload', z.uuid().parse(id)));
  handle('pull', (sender, id) => run(sender, 'pull', z.uuid().optional().parse(id)));
  handle('set-auto-pull', (_, input) => {
    if (controller) throw new Error('请等待同步结束后修改设置');
    const value = z.strictObject({ id: z.uuid(), enabled: z.boolean() }).parse(input);
    setAutoPull(value.id, value.enabled);
    const state = currentState();
    publish(state.projects);
    return state;
  });
  handle('set-periodic-pull', (sender, input) => {
    if (exiting) throw new Error('应用正在退出');
    const enabled = z.boolean().parse(input);
    if (enabled && !syncProjects().some((item) => item.autoPull))
      throw new Error('请先为至少一个项目开启自动拉取');
    writeSetting(periodicKey, enabled ? '1' : '0');
    schedule(sender);
    const state = currentState();
    publish(state.projects);
    return state;
  });
  handle('cancel', () => controller?.abort());
}

function automaticPull(sender: WebContents, periodic: boolean) {
  if (exiting || controller) return;
  try {
    if ((periodic && !periodicEnabled()) || !syncProjects().some((project) => project.autoPull))
      return;
    void run(sender, 'pull', undefined, true, periodic).catch(() =>
      console.warn('无法启动云盘同步'),
    );
  } catch {
    console.warn('无法读取云盘同步设置');
  }
}
function schedule(sender: WebContents) {
  clearInterval(timer);
  timer = undefined;
  if (exiting || !periodicEnabled()) return;
  // 不补跑休眠或长任务期间错过的周期，避免唤醒后连续同步。
  timer = setInterval(() => automaticPull(sender, true), halfHour);
  timer.unref();
}
export function startPanAutoPull(sender: WebContents) {
  if (started || exiting) return;
  started = true;
  try {
    result = savedResult();
    if (result) publish();
    schedule(sender);
    automaticPull(sender, false);
  } catch {
    console.warn('无法读取云盘同步状态');
  }
}
export function stopPanSync() {
  exiting = true;
  clearInterval(timer);
  timer = undefined;
  controller?.abort();
}
