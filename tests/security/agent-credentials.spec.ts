import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { boundedAgentPayload } from '../../apps/worker/src/worker';
import { buildAgentEnvironment } from '../../apps/worker/src/isolation';

describe('agent provider credential boundary', () => {
  it('forwards named credentials to fa only, never to gate children or event payloads', () => {
    const workspace = resolve('/tmp', 'orbit-credential-boundary');
    const base = {
      PATH: '/usr/local/bin:/usr/bin',
      FPT_API_KEY: 'provider-secret-value',
      DATABASE_URL: 'postgresql://orbit:database-secret@127.0.0.1:5432/orbit',
    };

    const faEnvironment = buildAgentEnvironment({ base, workspace, extraAllowlist: ['FPT_API_KEY'] });
    // runGate calls buildAgentEnvironment without an extra allowlist.
    const gateEnvironment = buildAgentEnvironment({ base, workspace });

    expect(faEnvironment.FPT_API_KEY).toBe('provider-secret-value');
    expect(gateEnvironment.FPT_API_KEY).toBeUndefined();
    expect(faEnvironment.DATABASE_URL).toBeUndefined();
    expect(gateEnvironment.DATABASE_URL).toBeUndefined();

    const payload = boundedAgentPayload({ type: 'message', message: 'authentication failed for provider-secret-value', apiKey: 'provider-secret-value' }, [
      'provider-secret-value',
    ]);
    expect(JSON.stringify(payload)).not.toContain('provider-secret-value');
    expect(payload.apiKey).toBe('[REDACTED]');

    // Host checkout paths are scrubbed from agent events as well as secrets.
    const pathPayload = boundedAgentPayload({ type: 'tool_execution_end', output: `read ${workspace}/agent.js` }, [], [workspace]);
    expect(JSON.stringify(pathPayload)).not.toContain(workspace);
    expect(JSON.stringify(pathPayload)).toContain('[WORKSPACE]/agent.js');
  });
});
