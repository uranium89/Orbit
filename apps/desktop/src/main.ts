import { app, BrowserWindow, dialog, ipcMain, Menu, session } from 'electron';
import { fileURLToPath } from 'node:url';

import { DesktopBackend } from './backend.ts';
import { IPC_CHANNELS, type DesktopStatusPayload } from './ipc.ts';

/**
 * Electron main process.
 *
 * Process boundary: this process owns all Node privileges (filesystem,
 * child processes, secrets). The renderer is the unmodified Orbit web UI and
 * runs with contextIsolation, sandbox and no Node integration. The only
 * renderer-to-main surface is the preload bridge in `ipc.ts` (status + retry).
 */

const devServerUrl = process.env.ORBIT_DESKTOP_DEV_SERVER_URL;
let backend: DesktopBackend | undefined;
let window: BrowserWindow | undefined;
let quitting = false;

function broadcast(status: DesktopStatusPayload): void {
  for (const current of BrowserWindow.getAllWindows()) current.webContents.send(IPC_CHANNELS.status, status);
}

function emptyStatus(): DesktopStatusPayload {
  return { phase: 'starting', message: 'Starting Orbit…', services: [] };
}

async function openWindow(uiUrl: string): Promise<void> {
  const target = devServerUrl ?? uiUrl;
  const allowedOrigin = new URL(target).origin;
  window = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#0b0d10',
    title: 'Orbit',
    webPreferences: {
      // The main bundle is ESM; the sandboxed preload must stay CommonJS.
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  window.once('ready-to-show', () => window?.show());
  window.on('closed', () => {
    window = undefined;
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, navigationUrl) => {
    if (new URL(navigationUrl).origin !== allowedOrigin) event.preventDefault();
  });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  await window.loadURL(target);
}

async function bootstrap(): Promise<void> {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));

  backend = new DesktopBackend({
    userData: app.getPath('userData'),
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    isPackaged: app.isPackaged,
    onStatus: broadcast,
    onLog: (entry) => {
      const line = `[${entry.stream}] ${entry.message}`;
      if (entry.stream === 'stderr') console.error(line);
      else console.log(line);
    },
  });

  ipcMain.handle(IPC_CHANNELS.status, () => backend?.currentStatus() ?? emptyStatus());
  ipcMain.handle(IPC_CHANNELS.retry, async () => {
    await backend?.retry();
  });

  const status = await backend.start();
  if (!status.uiUrl) throw new Error('The local Orbit UI did not start.');
  await openWindow(status.uiUrl);
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  // A second instance would fight over the database and ports; focus the first.
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  app.whenReady().then(
    () =>
      bootstrap().catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'Orbit could not start.';
        console.error(`Orbit could not start: ${message}`);
        dialog.showErrorBox('Orbit could not start', message);
        app.quit();
      }),
    (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Orbit could not start: ${message}`);
      dialog.showErrorBox('Orbit could not start', message);
      app.quit();
    },
  );

  app.on('window-all-closed', () => app.quit());

  app.on('before-quit', (event) => {
    if (quitting || !backend) return;
    event.preventDefault();
    quitting = true;
    void backend.stop().finally(() => app.quit());
  });
}
