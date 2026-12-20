import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Static deployment-profile check. It renders the Compose model (no containers
 * started) and asserts the production ingress invariants:
 *
 * - the TLS port is published on loopback unless the operator explicitly chose
 *   another interface;
 * - the API, worker and database publish nothing;
 * - the API is in the fail-closed production profile with Secure cookies, one
 *   trusted proxy hop and an https public origin; and
 * - the TLS certificate/key are read-only mounts, never image content.
 */
const environment = {
  ...process.env,
  POSTGRES_PASSWORD: process.env.POSTGRES_PASSWORD ?? 'profile-check-placeholder',
  ORBIT_ADMIN_PASSWORD: process.env.ORBIT_ADMIN_PASSWORD ?? 'profile-check-placeholder',
  ORBIT_SESSION_SECRET: process.env.ORBIT_SESSION_SECRET ?? 'profile-check-session-secret-32-characters',
  ORBIT_PUBLIC_ORIGIN: process.env.ORBIT_PUBLIC_ORIGIN ?? 'https://orbit.example.com',
  ORBIT_TLS_CERT_FILE: process.env.ORBIT_TLS_CERT_FILE ?? '/tmp/orbit-profile-check-cert.pem',
  ORBIT_TLS_KEY_FILE: process.env.ORBIT_TLS_KEY_FILE ?? '/tmp/orbit-profile-check-key.pem',
};

async function composeConfig(files) {
  const args = files.flatMap((file) => ['-f', file]).concat(['config', '--format', 'json']);
  const { stdout } = await execFileAsync('docker', ['compose', ...args], {
    env: environment,
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

function assert(condition, message) {
  if (!condition) throw new Error(`production profile check failed: ${message}`);
}

const base = await composeConfig(['compose.yaml']);
const production = await composeConfig(['compose.yaml', 'compose.https.yaml']);

function publishedPorts(model) {
  return Object.entries(model.services)
    .filter(([, service]) => Array.isArray(service.ports) && service.ports.length > 0)
    .flatMap(([name, service]) => service.ports.map((port) => ({ service: name, ...port })));
}

const basePorts = publishedPorts(base);
assert(basePorts.length === 1, `the base profile must publish only the web port, found ${JSON.stringify(basePorts.map((port) => port.service))}`);
assert(basePorts[0].service === 'web', 'the base profile must publish only web');
assert(basePorts[0].host_ip === '127.0.0.1', `the base web port must default to loopback, found ${basePorts[0].host_ip}`);

const productionPorts = publishedPorts(production);
assert(productionPorts.length === 1, `the production profile must publish exactly one port, found ${productionPorts.length}`);
const ingress = productionPorts[0];
assert(ingress.service === 'web', 'the production profile must publish only the web TLS ingress');
assert(ingress.target === 8443, `the production ingress must target 8443, found ${ingress.target}`);
const expectedBind = process.env.ORBIT_HTTPS_BIND ?? '127.0.0.1';
assert(ingress.host_ip === expectedBind, `the production ingress bind is ${ingress.host_ip}, expected ${expectedBind}`);

const apiEnvironment = production.services.api.environment;
assert(apiEnvironment.ORBIT_DEPLOYMENT_PROFILE === 'production', 'the API must run the production profile');
assert(apiEnvironment.COOKIE_SECURE === 'true', 'the API must use Secure cookies in production');
assert(apiEnvironment.ORBIT_TRUST_PROXY === 'true', 'the API must trust the single HTTPS proxy hop');
assert(/^https:\/\//.test(apiEnvironment.ORBIT_PUBLIC_ORIGIN ?? ''), 'the API must have an https public origin');

const webVolumes = production.services.web.volumes ?? [];
const mount = (target) => webVolumes.find((volume) => volume.target === target);
assert(mount('/etc/nginx/tls/tls.crt')?.read_only === true, 'the TLS certificate must be a read-only mount');
assert(mount('/etc/nginx/tls/tls.key')?.read_only === true, 'the TLS private key must be a read-only mount');
assert(mount('/etc/nginx/conf.d/default.conf')?.read_only === true, 'the HTTPS nginx configuration must be a read-only mount');

console.log('Production profile check passed:');
console.log(`- ingress ${ingress.host_ip}:${ingress.published} -> web:${ingress.target} (TLS), all other services unpublished`);
console.log('- API profile=production, Secure cookie, one trusted proxy hop, https public origin');
console.log('- TLS certificate, key and nginx configuration are read-only mounts');
