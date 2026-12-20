import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const port = process.env.ORBIT_HTTP_PORT ?? '8080';
const baseUrl = (process.env.ORBIT_BASE_URL ?? `http://127.0.0.1:${port}`).replace(/\/$/, '');
const timeoutMs = Number(process.env.ORBIT_SMOKE_TIMEOUT_MS ?? 60_000);
if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 60_000) {
  throw new Error('ORBIT_SMOKE_TIMEOUT_MS must be an integer between 1000 and 60000.');
}

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function composeServices() {
  const { stdout } = await execFileAsync('docker', ['compose', 'ps', '-a', '--format', 'json'], { maxBuffer: 1_048_576 });
  const output = stdout.trim();
  if (!output) return [];
  if (output.startsWith('[')) return JSON.parse(output);
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function assertComposeHealthy(services) {
  for (const name of ['postgres', 'api', 'worker', 'web']) {
    const service = services.find((entry) => entry.Service === name);
    if (!service || service.State !== 'running' || service.Health !== 'healthy') {
      throw new Error(`${name} is not healthy (state=${service?.State ?? 'missing'}, health=${service?.Health ?? 'none'}).`);
    }
  }
  const migration = services.find((entry) => entry.Service === 'migrate');
  if (!migration || migration.State !== 'exited' || Number(migration.ExitCode) !== 0) {
    throw new Error(`migrate has not completed successfully (state=${migration?.State ?? 'missing'}, exit=${migration?.ExitCode ?? 'unknown'}).`);
  }
}

async function getJson(path) {
  const response = await fetch(`${baseUrl}${path}`, { signal: AbortSignal.timeout(5_000) });
  const body = await response.json();
  return { response, body };
}

const deadline = Date.now() + timeoutMs;
let lastError;
while (Date.now() < deadline) {
  try {
    assertComposeHealthy(await composeServices());

    const live = await getJson('/health/live');
    if (live.response.status !== 200 || live.body.status !== 'ok' || live.body.service !== 'orbit-api') {
      throw new Error(`Unexpected liveness response: HTTP ${live.response.status} ${JSON.stringify(live.body)}`);
    }

    const ready = await getJson('/health/ready');
    if (ready.response.status !== 200 || ready.body.status !== 'ready' || ready.body.database !== 'connected') {
      throw new Error(`Unexpected readiness response: HTTP ${ready.response.status} ${JSON.stringify(ready.body)}`);
    }

    const webResponse = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(5_000) });
    const webBody = await webResponse.text();
    if (!webResponse.ok || !webBody.includes('<title>Orbit</title>')) {
      throw new Error(`Unexpected web response: HTTP ${webResponse.status}`);
    }

    // The packaged worker must be able to run the supported fa CLI. This is a
    // version/config preflight only: no model call and no provider credential.
    const { stdout: faPreflight } = await execFileAsync('docker', ['compose', 'exec', '-T', 'worker', 'node', 'scripts/fa-preflight.mjs'], {
      maxBuffer: 1_048_576,
    });
    const faSummary = faPreflight.trim().split('\n').at(-1) ?? '';
    if (!/^passed \d+\/\d+ checks$/.test(faSummary)) throw new Error(`Worker fa preflight did not pass: ${faSummary}`);

    console.log('Compose services healthy: postgres, api, worker, web; migrate exited 0.');
    console.log(`Worker fa preflight: ${faSummary}`);
    console.log(`GET ${baseUrl}/health/ready`);
    console.log(`HTTP ${ready.response.status}`);
    console.log(JSON.stringify(ready.body));
    console.log(`GET ${baseUrl}/ -> HTTP ${webResponse.status}`);
    process.exitCode = 0;
    break;
  } catch (error) {
    lastError = error;
    await delay(1_000);
  }
}

if (process.exitCode !== 0) {
  const message = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Compose smoke test failed within ${timeoutMs}ms: ${message}\nInspect docker compose ps and docker compose logs.`);
}
