import { spawn } from 'node:child_process';

import type { SpawnService, SupervisedChild } from './supervisor.ts';

export interface SpawnerOptions {
  onLog?: (entry: { stream: 'stdout' | 'stderr'; message: string }) => void;
}

/**
 * The real child-process adapter for the supervisor. On POSIX the child gets
 * its own process group so a quit can signal the whole tree (the API and
 * worker may themselves spawn `fa`), preventing orphans.
 */
export function createProcessSpawner(options: SpawnerOptions = {}): SpawnService {
  return (request): SupervisedChild => {
    const child = spawn(request.command, request.args, {
      cwd: request.cwd,
      env: request.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });

    const forward = (stream: 'stdout' | 'stderr') => (chunk: Buffer) => {
      const message = chunk.toString('utf8').trimEnd();
      if (message) options.onLog?.({ stream, message });
    };
    child.stdout?.on('data', forward('stdout'));
    child.stderr?.on('data', forward('stderr'));

    const exitListeners = new Set<(code: number | null, signal: NodeJS.Signals | null) => void>();
    const errorListeners = new Set<(error: Error) => void>();
    child.once('exit', (code, signal) => {
      for (const listener of [...exitListeners]) listener(code, signal);
      exitListeners.clear();
      errorListeners.clear();
    });
    child.once('error', (error) => {
      for (const listener of [...errorListeners]) listener(error);
    });

    return {
      get pid() {
        return child.pid;
      },
      onExit(listener) {
        exitListeners.add(listener);
        return () => exitListeners.delete(listener);
      },
      onError(listener) {
        errorListeners.add(listener);
        return () => errorListeners.delete(listener);
      },
      kill(signal) {
        if (process.platform !== 'win32' && child.pid !== undefined) {
          try {
            process.kill(-child.pid, signal);
            return;
          } catch {
            // Fall back to the direct child when the group is already gone.
          }
        }
        child.kill(signal);
      },
    };
  };
}
