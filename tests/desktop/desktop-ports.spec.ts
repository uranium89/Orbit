import { describe, expect, it } from 'vitest';

import { findFreePort, isPortFree, PortUnavailableError, requireFreePort } from '../../apps/desktop/src/ports';

function checker(...free: number[]) {
  const allowed = new Set(free);
  const checked: number[] = [];
  return {
    checked,
    isFree: async (port: number) => {
      checked.push(port);
      return allowed.has(port);
    },
  };
}

describe('desktop port selection', () => {
  it('returns the first free port in the preferred range', async () => {
    const probe = checker(3002);
    await expect(findFreePort({ start: 3000, isFree: probe.isFree })).resolves.toBe(3002);
    expect(probe.checked).toEqual([3000, 3001, 3002]);
  });

  it('skips to the next candidate when the preferred port is taken', async () => {
    const probe = checker(3101);
    await expect(findFreePort({ start: 3100, isFree: probe.isFree })).resolves.toBe(3101);
  });

  it('fails with an actionable error when no candidate is free', async () => {
    const probe = checker();
    const error = await findFreePort({ start: 4000, attempts: 3, isFree: probe.isFree }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PortUnavailableError);
    expect((error as Error).message).toContain('4000-4002');
    expect((error as Error).message).toContain('ORBIT_DESKTOP');
    expect((error as Error).message).not.toContain('ORBIT_DESKTOP_UI_PORT');
    expect(probe.checked).toEqual([4000, 4001, 4002]);
  });

  it('rejects an out-of-range start port', async () => {
    await expect(findFreePort({ start: 0, isFree: async () => true })).rejects.toThrow(/between 1 and 65535/);
  });

  it('requires an explicit port to be free and names the service and its override variable', async () => {
    const error = await requireFreePort(3000, { label: 'Orbit API', envName: 'ORBIT_DESKTOP_API_PORT', isFree: async () => false }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(PortUnavailableError);
    expect((error as Error).message).toMatch(/Orbit API/);
    expect((error as Error).message).toMatch(/3000/);
    expect((error as Error).message).toMatch(/ORBIT_DESKTOP_API_PORT/);
    expect((error as PortUnavailableError).port).toBe(3000);
    await expect(requireFreePort(3000, { label: 'Orbit API', isFree: async () => true })).resolves.toBe(3000);
  });

  it('treats a port held only on IPv6 loopback as taken', async () => {
    const { createServer } = await import('node:net');
    const server = createServer();
    const bound = await new Promise<{ ok: true } | { ok: false; error: NodeJS.ErrnoException }>((resolve) => {
      server.once('error', (error: NodeJS.ErrnoException) => resolve({ ok: false, error }));
      server.listen(0, '::1', () => resolve({ ok: true }));
    });
    if (!bound.ok) {
      if (bound.error.code === 'EADDRNOTAVAIL' || bound.error.code === 'EAFNOSUPPORT') return;
      throw bound.error;
    }
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('expected a TCP address');
    try {
      await expect(isPortFree(address.port)).resolves.toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('detects a port held by a real listening socket', async () => {
    const { createServer } = await import('node:net');
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('expected a TCP address');
    try {
      await expect(isPortFree(address.port)).resolves.toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
