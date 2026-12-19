/**
 * The IPC contract between the Electron main process and the renderer.
 *
 * Keep this surface minimal: it exposes startup status and a retry action.
 * Secrets, database URLs, session secrets and child-process environments are
 * never sent to the renderer.
 */

export const IPC_CHANNELS = {
  status: 'orbit:desktop:status',
  retry: 'orbit:desktop:retry',
} as const;

export type DesktopPhase = 'starting' | 'ready' | 'failed' | 'stopped';

export interface DesktopStatusPayload {
  phase: DesktopPhase;
  message: string;
  uiUrl?: string;
  services: { name: string; state: string; restarts: number }[];
}

export interface DesktopBridge {
  getStatus(): Promise<DesktopStatusPayload>;
  onStatus(listener: (status: DesktopStatusPayload) => void): () => void;
  retry(): Promise<void>;
}
