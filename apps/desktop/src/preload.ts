import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

import { IPC_CHANNELS, type DesktopBridge, type DesktopStatusPayload } from './ipc.ts';

/**
 * Sandboxed preload. It exposes exactly three operations to the renderer and
 * never forwards Node, filesystem, child-process or secret access.
 */
const bridge: DesktopBridge = {
  getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.status) as Promise<DesktopStatusPayload>,
  onStatus: (listener) => {
    const handler = (_event: IpcRendererEvent, status: DesktopStatusPayload) => listener(status);
    ipcRenderer.on(IPC_CHANNELS.status, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.status, handler);
  },
  retry: () => ipcRenderer.invoke(IPC_CHANNELS.retry) as Promise<void>,
};

contextBridge.exposeInMainWorld('orbitDesktop', bridge);
