import { createServer } from 'node:net';

/**
 * Raised when a port the desktop backend needs is taken. The message always
 * names the port and the environment variable that overrides it, so a user can
 * act on it without reading logs.
 */
export class PortUnavailableError extends Error {
  readonly port: number | undefined;

  constructor(message: string, port?: number) {
    super(message);
    this.name = 'PortUnavailableError';
    this.port = port;
  }
}

export type PortChecker = (port: number) => Promise<boolean>;

const LOOPBACK = '127.0.0.1';
const LOOPBACK_V6 = '::1';

type BindProbe = 'free' | 'in-use' | 'unavailable';

/** Tries to bind one interface and distinguishes a taken port from a missing address family. */
function probePort(port: number, host: string): Promise<BindProbe> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE' || error.code === 'EACCES') resolve('in-use');
      else if (error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT') resolve('unavailable');
      else reject(error);
    });
    server.once('listening', () => {
      server.close(() => resolve('free'));
    });
    server.listen({ port, host, exclusive: true });
  });
}

/**
 * Resolves true when a TCP listener can bind the port on the loopback
 * interface. For IPv4 loopback the same port must also be free on IPv6
 * loopback when the host has IPv6: PostgreSQL can listen on ::1 or on a
 * dual-stack socket, so an IPv4-only probe could report a port as free that the
 * embedded database then fails to bind.
 */
export async function isPortFree(port: number, host = LOOPBACK): Promise<boolean> {
  if ((await probePort(port, host)) !== 'free') return false;
  if (host !== LOOPBACK) return true;
  // 'unavailable' means this host has no IPv6 loopback, so there is nothing to collide with.
  return (await probePort(port, LOOPBACK_V6)) !== 'in-use';
}

/**
 * Finds the first free port at or after `start`. The desktop app uses this to
 * avoid colliding with a developer's existing API/worker while still binding
 * only to loopback.
 */
export async function findFreePort(options: { start: number; host?: string; isFree?: PortChecker; attempts?: number; label?: string }): Promise<number> {
  const { start, host = LOOPBACK, isFree, attempts = 50, label = 'Orbit desktop service' } = options;
  if (!Number.isInteger(start) || start < 1 || start > 65_535) {
    throw new PortUnavailableError(`Start port must be an integer between 1 and 65535 (received ${start}).`);
  }
  const check = isFree ?? ((port: number) => isPortFree(port, host));
  const last = Math.min(start + attempts - 1, 65_535);
  for (let port = start; port <= last; port += 1) {
    if (await check(port)) return port;
  }
  throw new PortUnavailableError(
    `No free port found for ${label} in range ${start}-${last} on ${host}. ` +
      'Set ORBIT_DESKTOP_API_PORT or ORBIT_DESKTOP_WORKER_PORT to a free port, or close the process using it.',
  );
}

/**
 * Validates an explicitly configured port. Unlike `findFreePort` this fails
 * instead of silently moving, because the user asked for a specific port.
 */
export async function requireFreePort(port: number, options: { label: string; envName?: string; host?: string; isFree?: PortChecker }): Promise<number> {
  const { label, host = LOOPBACK, isFree } = options;
  const override = options.envName ?? 'ORBIT_DESKTOP_*_PORT';
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new PortUnavailableError(`${label} cannot start: port must be an integer between 1 and 65535 (received ${port}).`, port);
  }
  const check = isFree ?? ((candidate: number) => isPortFree(candidate, host));
  if (!(await check(port))) {
    throw new PortUnavailableError(
      `${label} cannot start: port ${port} on ${host} is already in use. Close the process using it, or set ${override} to a free port.`,
      port,
    );
  }
  return port;
}
