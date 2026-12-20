import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import autocannon from 'autocannon';

import { adminCredentials, orbitBaseUrl } from './env.mjs';

/**
 * Documented read-only performance scenario: 30 concurrent users issue
 * authenticated GET requests against the deployed stack for a fixed duration.
 * Gate: p95 latency < 300 ms and error rate < 1%. autocannon exposes the
 * p97.5 percentile, not p95, and p97.5 >= p95, so gating on p97.5 is a
 * conservative proof that p95 stays under the limit.
 *
 * Authenticated reads are not count-limited per user (see the cost classes in
 * apps/api/src/app.ts); mutations, run dispatch and login are. A 429 here means
 * the read path regressed into a count-limited bucket, not that the load is abusive.
 */
const baseUrl = orbitBaseUrl();
const connections = Number(process.env.ORBIT_PERF_CONNECTIONS ?? 30);
const durationSeconds = Number(process.env.ORBIT_PERF_DURATION_SECONDS ?? 10);
const warmupSeconds = Number(process.env.ORBIT_PERF_WARMUP_SECONDS ?? 3);
const p95LimitMs = Number(process.env.ORBIT_PERF_P95_MS ?? 300);
const errorRateLimit = Number(process.env.ORBIT_PERF_ERROR_RATE ?? 0.01);
if (!Number.isInteger(connections) || connections < 1) throw new Error('ORBIT_PERF_CONNECTIONS must be a positive integer.');
if (!Number.isFinite(durationSeconds) || durationSeconds < 1) throw new Error('ORBIT_PERF_DURATION_SECONDS must be at least 1.');
const reportPath = resolve(process.cwd(), 'reports/performance.json');

async function loginCookie() {
  const { email, password } = adminCredentials();
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Login failed with HTTP ${response.status}.`);
  const setCookie = response.headers.get('set-cookie');
  if (!setCookie) throw new Error('Login returned no session cookie.');
  return setCookie.split(';')[0];
}

function runOne(name, path, cookie, duration = durationSeconds) {
  return new Promise((resolveRun, reject) => {
    const headers = cookie ? { cookie } : {};
    const instance = autocannon({ url: `${baseUrl}${path}`, connections, duration, headers, method: 'GET' }, (error, result) =>
      error ? reject(error) : resolveRun({ name, path, ...result }),
    );
    autocannon.track(instance, { renderProgressBar: false, renderResultsTable: false });
    instance.on('error', reject);
  });
}

function summarize(results) {
  const totals = { requests: 0, non2xx: 0, errors: 0, timeouts: 0 };
  for (const result of results) {
    totals.requests += result.requests.total;
    totals.non2xx += result.non2xx;
    totals.errors += result.errors;
    totals.timeouts += result.timeouts;
  }
  const failed = totals.non2xx + totals.errors + totals.timeouts;
  return {
    requests: totals.requests,
    failed,
    errorRate: totals.requests === 0 ? 1 : failed / totals.requests,
    // The worst endpoint p97.5 is a conservative upper bound for p95.
    p95UpperBoundMs: Math.round(Math.max(...results.map((result) => result.latency.p97_5)) * 100) / 100,
    requestsPerSecond: Math.round(results.reduce((sum, result) => sum + result.requests.average, 0) * 100) / 100,
  };
}

async function main() {
  const cookie = await loginCookie();
  const scenarios = [
    ['health.readiness', '/health/ready', null],
    ['session.read', '/api/auth/me', cookie],
    ['projects.list', '/api/projects', cookie],
  ];
  const results = [];
  for (const [name, path, requestCookie] of scenarios) {
    // Warm up the process, database pool and HTTP keep-alive connections so the
    // measured percentiles describe steady state instead of first-request cost.
    if (warmupSeconds > 0) await runOne(`${name}.warmup`, path, requestCookie, warmupSeconds);
    console.log(`Running ${name}: GET ${path} with ${connections} connections for ${durationSeconds}s`);
    results.push(await runOne(name, path, requestCookie));
  }
  const summary = summarize(results);
  const passed = summary.p95UpperBoundMs < p95LimitMs && summary.errorRate < errorRateLimit;
  const report = {
    scenario: '30-user read-only',
    baseUrl,
    connections,
    durationSeconds,
    p95LimitMs,
    p95Proxy: 'p97_5',
    errorRateLimit,
    ...summary,
    endpoints: results.map((result) => ({
      name: result.name,
      path: result.path,
      p97_5Ms: result.latency.p97_5,
      requests: result.requests.total,
      non2xx: result.non2xx,
      errors: result.errors,
      timeouts: result.timeouts,
    })),
    passed,
    recordedAt: new Date().toISOString(),
  };
  await mkdir(resolve(process.cwd(), 'reports'), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.table(report.endpoints);
  console.log(
    `p95 upper bound ${summary.p95UpperBoundMs}ms (p97.5, limit ${p95LimitMs}ms), error rate ${(summary.errorRate * 100).toFixed(2)}% (limit ${errorRateLimit * 100}%), ${summary.requestsPerSecond} req/s`,
  );
  if (!passed) throw new Error('Performance gate failed: p95 or error rate exceeded the documented limits.');
  console.log('Performance gate passed. Report: reports/performance.json');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
