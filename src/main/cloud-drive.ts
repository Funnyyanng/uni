import { BrowserWindow, session, shell } from 'electron';

const address = 'https://pan.sjtu.edu.cn';
let drive: BrowserWindow | undefined;

function isCampusPage(target: string) {
  try {
    const url = new URL(target);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      ['pan.sjtu.edu.cn', 'jaccount.sjtu.edu.cn', 'sso.sjtu.edu.cn', 'auth.sjtu.edu.cn'].includes(
        url.hostname,
      )
    );
  } catch {
    return false;
  }
}

export async function openCloudDrive() {
  if (drive && !drive.isDestroyed()) {
    drive.show();
    drive.focus();
    return;
  }
  const partition = 'persist:dela-sjtu-drive';
  const browserSession = session.fromPartition(partition);
  browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  browserSession.setPermissionCheckHandler(() => false);
  const window = new BrowserWindow({
    title: '交大云盘',
    width: 1170,
    height: 800,
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  drive = window;
  window.on('closed', () => {
    drive = undefined;
  });
  const allowNavigation = (event: Electron.Event, target: string) => {
    if (!isCampusPage(target)) event.preventDefault();
  };
  window.webContents.on('will-navigate', allowNavigation);
  window.webContents.on('will-redirect', allowNavigation);
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isCampusPage(url)) {
      void window.loadURL(url).catch(() => {});
    } else {
      try {
        const target = new URL(url);
        if (target.protocol === 'https:' && !target.username && !target.password)
          void shell.openExternal(target.href).catch(() => {});
      } catch {
        /* Invalid URL. */
      }
    }
    return { action: 'deny' };
  });
  try {
    await window.loadURL(address);
  } catch {
    if (!window.isDestroyed()) window.close();
    throw new Error('交大云盘暂时无法打开，请检查网络后重试');
  }
}
